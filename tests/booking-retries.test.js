const request = require('supertest');
const app = require('../src/app');
const db = require('../src/models');
const { cleanDatabase, createTestUser, createTestFlight } = require('./helpers/test-helpers');

describe('Booking retry boundaries on MySQL', () => {
  let owner, flight;

  beforeEach(async () => {
    await cleanDatabase();
    owner = await createTestUser();
    ({ flight } = await createTestFlight({ totalSeats: 10 }));
  });

  afterEach(() => jest.restoreAllMocks());

  function book({ token = owner.token, key = 'purchase', seats = 1 } = {}) {
    return request(app).post('/api/v1/bookings')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', key)
      .send({ flightId: flight.id, noOfSeats: seats });
  }

  async function checkInventory(count, remaining) {
    expect(await db.Booking.count({ where: { flightId: flight.id } })).toBe(count);
    expect((await flight.reload()).totalSeats).toBe(remaining);
  }

  it('rejects a retry while the original is still executing beyond five seconds', async () => {
    let signal, release;
    const entered = new Promise(resolve => { signal = resolve; });
    const gate = new Promise(resolve => { release = resolve; });
    const findFlight = db.Flight.findByPk.bind(db.Flight);
    jest.spyOn(db.Flight, 'findByPk').mockImplementationOnce(async (...args) => {
      signal();
      await gate;
      return findFlight(...args);
    });

    const original = book().then(response => response);
    let retry, first;
    try {
      await Promise.race([entered, original.then(() => { throw new Error('Booking never reached flight lock'); })]);
      // Advance only the application clock while the database transaction remains live.
      jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 10000);
      retry = await book();
    } finally {
      jest.restoreAllMocks();
      release();
      first = await original;
    }

    expect(retry.status).toBe(409);
    expect(retry.body.data).toEqual({});
    expect(first.status).toBe(201);
    const replay = await book().expect(201);
    expect(replay.body).toEqual(first.body);
    const record = await db.IdempotencyKey.findOne();
    expect(record.status).toBe('RESOLVED');
    expect(record.bookingId).toBe(first.body.data.id);
    await checkInventory(1, 9);
  });

  it('allows concurrent callers only a conflict or the same successful result', async () => {
    const results = await Promise.all(Array.from({ length: 6 }, () => book()));
    const successful = results.filter(r => r.status === 201);
    expect(successful.length).toBeGreaterThan(0);
    for (const result of results) {
      expect([201, 409]).toContain(result.status);
      if (result.status === 201) expect(result.body).toEqual(successful[0].body);
    }
    expect(await db.IdempotencyKey.count()).toBe(1);
    await checkInventory(1, 9);
  });

  it('persists the original snapshot before HTTP delivery, even across cancellation', async () => {
    jest.spyOn(app.response, 'json').mockImplementationOnce(() => { throw new Error('delivery failed'); });
    await book().expect(500);
    const record = await db.IdempotencyKey.findOne();
    expect(record.status).toBe('RESOLVED');
    expect(record.responseBody.data.status).toBe('CONFIRMED');
    await checkInventory(1, 9);

    await request(app).post(`/api/v1/bookings/${record.bookingId}/cancel`)
      .set('Authorization', `Bearer ${owner.token}`).expect(200);
    const replay = await book().expect(201);
    expect(replay.headers['x-cache-lookup']).toBe('HIT');
    expect(replay.body).toEqual(record.responseBody);
    expect((await db.Booking.findByPk(record.bookingId)).status).toBe('CANCELLED');
    await checkInventory(1, 10);
  });

  it('rolls back the booking and decrement if response persistence fails, then allows a matching retry', async () => {
    jest.spyOn(db.IdempotencyKey.prototype, 'update').mockRejectedValueOnce(new Error('write failed'));
    await book().expect(500);
    await checkInventory(0, 10);
    const record = await db.IdempotencyKey.findOne();
    expect(record.bookingId).toBeNull();
    expect(record.responseBody).toBeNull();
    await book({ seats: 2 }).expect(422);
    const retry = await book().expect(201);
    expect((await record.reload()).bookingId).toBe(retry.body.data.id);
    await checkInventory(1, 9);
  });

  it('isolates users during recovery and replay, and permits independent keys', async () => {
    const other = await createTestUser({ email: 'second@example.com' });
    const first = await book().expect(201);
    const second = await book({ token: other.token }).expect(201);
    expect(second.body.data.userId).toBe(other.user.id);
    expect(second.body.data.id).not.toBe(first.body.data.id);

    await db.IdempotencyKey.update({ status: 'IN_PROGRESS', bookingId: null, responseBody: null },
      { where: { userId: other.user.id } });
    const recovered = await book({ token: other.token }).expect(201);
    expect(recovered.headers['x-cache-lookup']).toBe('RECOVERED');
    expect(recovered.body.data.id).toBe(second.body.data.id);
    expect((await book().expect(201)).body).toEqual(first.body);
    await request(app).post('/api/v1/bookings').set('Idempotency-Key', 'purchase')
      .send({ flightId: flight.id, noOfSeats: 1 }).expect(401);

    const independent = await book({ key: 'another' }).expect(201);
    expect(independent.body.data.id).not.toBe(first.body.data.id);
    await checkInventory(3, 7);
  });

  it('refuses an unverified historical booking or a cached response belonging to another user', async () => {
    const other = await createTestUser({ email: 'second@example.com' });
    const first = await book().expect(201);
    await book({ token: other.token }).expect(201);
    await db.IdempotencyKey.update({ responseBody: first.body, bookingId: first.body.data.id },
      { where: { userId: other.user.id } });
    const denied = await book({ token: other.token }).expect(409);
    expect(denied.body.data).toEqual({});

    await db.IdempotencyKey.destroy({ where: { userId: owner.user.id } });
    await book({ seats: 2 }).expect(409);
    await checkInventory(2, 8);
  });

  it('rolls back a real duplicate insert and rechecks the committed winner', async () => {
    const original = await book().expect(201);
    await db.IdempotencyKey.update({ status: 'IN_PROGRESS', bookingId: null, responseBody: null },
      { where: { userId: owner.user.id } });
    // Simulate a writer missing the winner on its first read. MySQL enforces the unique index.
    jest.spyOn(db.Booking, 'findOne').mockResolvedValueOnce(null);
    const insert = jest.spyOn(db.Booking, 'create');
    const retry = await book().expect(201);
    expect(insert).toHaveBeenCalledTimes(1);
    await expect(insert.mock.results[0].value).rejects.toMatchObject({
      name: 'SequelizeUniqueConstraintError', fields: { uq_bookings_user_key: expect.any(String) }
    });
    expect(retry.headers['x-cache-lookup']).toBe('RECOVERED');
    expect(retry.body.data.id).toBe(original.body.data.id);
    await checkInventory(1, 9);
  });

  it('propagates unrelated unique violations and rolls back the decrement', async () => {
    const error = new db.Sequelize.UniqueConstraintError({ fields: { PRIMARY: '1' } });
    jest.spyOn(db.Booking, 'create').mockRejectedValueOnce(error);
    await book().expect(500);
    await checkInventory(0, 10);
  });
});
