const { randomUUID } = require('node:crypto');
const db = require('../src/models');
const { BookingService } = require('../src/services');
const { clients, subscribe, publishBatch, notify } = require('../src/services/booking-events');
const { cleanDatabase, createTestFlight, createTestUser } = require('./helpers/test-helpers');

beforeEach(cleanDatabase);
afterEach(() => jest.restoreAllMocks());

it('retains a committed booking through outage and deduplicates real Kafka replay after lost publish acknowledgement', async () => {
  const broker = process.env.KAFKA_TEST_BROKER;
  if (!/^127\.0\.0\.1:\d+$/.test(broker)) throw new Error('Use disposable Kafka');
  const { flight } = await createTestFlight();
  const { user } = await createTestUser();
  const booking = (await BookingService.createBooking({ userId: user.id, flightId: flight.id })).body.data;
  const event = await db.OutboxEvent.findOne();
  const offline = await clients('127.0.0.1:1', randomUUID());
  try {
    await publishBatch(offline.producer);
    await event.reload();
    expect(event.lastError).toBeTruthy();
    expect(event.publishedAt).toBeNull();
    expect((await flight.reload()).totalSeats).toBe(9);
  } finally {
    await offline.producer.close(true);
    await offline.consumer.close(true);
  }
  const { producer, consumer } = await clients(broker, randomUUID());
  try {
    await event.update({ availableAt: new Date(0) });
    const update = db.OutboxEvent.update.bind(db.OutboxEvent);
    jest.spyOn(db.OutboxEvent, 'update').mockImplementation(async (values, options) => {
      if (values.publishedAt) throw new Error('publisher interrupted');
      return update(values, options);
    });
    await expect(publishBatch(producer)).rejects.toThrow('publisher interrupted');
    jest.restoreAllMocks();
    await event.update({ availableAt: new Date(1) });
    await Promise.all([publishBatch(producer), publishBatch(producer)]);
    expect((await event.reload()).publishedAt).toBeTruthy();
    const stream = await subscribe(consumer);
    let copies = 0;
    for await (const message of stream) {
      if (JSON.parse(message.value).id === event.id) {
        expect(message.key).toBe(String(booking.id));
        await notify(message);
        if (++copies === 2) break;
      }
    }
    expect(copies).toBe(2);
    expect(await db.Notification.count({ where: { eventId: event.id } })).toBe(1);
  } finally {
    await consumer.close(true);
    await producer.close(true);
  }
});

it('does not commit an offset until the notification is durable', async () => {
  const msg = { key: '5', value: JSON.stringify({ id: randomUUID(), bookingId: 5,
    type: 'booking.confirmed', version: 1 }), commit: jest.fn() };
  jest.spyOn(db.Notification, 'findOrCreate').mockRejectedValueOnce(new Error('database unavailable'));
  await expect(notify(msg)).rejects.toThrow('database unavailable');
  expect(msg.commit).not.toHaveBeenCalled();
  await notify(msg);
  expect(msg.commit).toHaveBeenCalledTimes(1);
});

it('records poison messages durably and continues to a valid record on the same partition', async () => {
  const broker = process.env.KAFKA_TEST_BROKER;
  if (!/^127\.0\.0\.1:\d+$/.test(broker)) throw new Error('Use disposable Kafka');
  const { producer, consumer } = await clients(broker, randomUUID());
  const id = randomUUID();
  const key = '88109';
  const value = JSON.stringify({ id, version: 1, bookingId: Number(key), type: 'booking.confirmed' });
  try {
    await producer.send({ messages: ['{broken', '{"version":2}', value].map(value => ({
      topic: 'booking-events-v1', key, value, partition: 0
    })) });
    const stream = await subscribe(consumer);
    for await (const message of stream) {
      if (message.key !== key) continue;
      await notify(message);
      if (message.value === value) break;
    }
    expect(await db.RejectedEvent.count()).toBe(2);
    expect(await db.Notification.findByPk(id)).toBeTruthy();
    const msg = { topic: 'booking-events-v1', partition: 0, offset: 200n, value: 'bad', commit: jest.fn() };
    jest.spyOn(db.RejectedEvent, 'findOrCreate').mockRejectedValueOnce(new Error('storage unavailable'));
    await expect(notify(msg)).rejects.toThrow('storage unavailable');
    expect(msg.commit).not.toHaveBeenCalled();
  } finally {
    await consumer.close(true);
    await producer.close(true);
  }
});
