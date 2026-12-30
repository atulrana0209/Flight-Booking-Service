const { Op } = require('sequelize');
const { createHash } = require('node:crypto');
const { OutboxEvent, Notification, RejectedEvent } = require('../models');
const { Logger } = require('../config');

const topic = 'booking-events-v1';
const types = new Set(['booking.confirmed', 'booking.cancelled', 'booking.failed', 'booking.expired',
    'payment.succeeded', 'payment.refunded']);

async function rejectEvent(message, reason) {
    // Keep the source coordinate and fingerprint without persisting arbitrary input.
    const position = [message.topic, message.partition, message.offset].join(':');
    const digest = createHash('sha256').update(message.value ?? '').digest('hex');
    await RejectedEvent.findOrCreate({ where: { position }, defaults: { reason, digest } });
    await message.commit();
}

async function notify(message) {
    let event;
    try {
        event = JSON.parse(message.value);
    } catch {
        return rejectEvent(message, 'Malformed JSON');
    }
    if (event?.version !== 1 || !types.has(event.type) || !Number.isSafeInteger(event.bookingId) ||
        event.bookingId <= 0 || String(event.bookingId) !== message.key ||
        typeof event.id !== 'string' || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(event.id)) {
        return rejectEvent(message, 'Invalid or unsupported contract');
    }
    // The unique event ID doubles as the durable inbox and mock notification.
    const [row] = await Notification.findOrCreate({
        where: { eventId: event.id }, defaults: { bookingId: event.bookingId, type: event.type }
    });
    if (row.bookingId !== event.bookingId || row.type !== event.type) return rejectEvent(message, 'Event identity conflict');
    await message.commit();
}

async function publishBatch(producer) {
    const due = () => ({ publishedAt: null, availableAt: { [Op.lte]: new Date() } });
    const rows = await OutboxEvent.findAll({ where: due(), order: [['availableAt', 'ASC'], ['createdAt', 'ASC']], limit: 25 });
    for (const row of rows) {
        // Short conditional claim. No MySQL transaction spans the network call.
        const attempts = row.attempts + 1;
        const [claimed] = await OutboxEvent.update({ attempts, availableAt: new Date(Date.now() + 30000) },
            { where: { id: row.id, attempts: row.attempts, ...due() } });
        if (!claimed) continue;
        const where = { id: row.id, attempts, publishedAt: null };
        const event = { id: row.id, version: 1, type: row.type, bookingId: row.bookingId,
            occurredAt: row.createdAt, data: row.payload };
        try {
            await producer.send({ messages: [{ topic, key: String(row.bookingId), value: JSON.stringify(event) }] });
        } catch {
            const delay = Math.min(60000, 1000 * 2 ** Math.min(6, attempts - 1));
            await OutboxEvent.update({ lastError: 'Kafka delivery failed', availableAt: new Date(Date.now() + delay) }, { where });
            Logger.warn('Kafka delivery deferred', { eventId: row.id, attempts });
            break;
        }
        await OutboxEvent.update({ publishedAt: new Date(), lastError: null }, { where });
    }
}

async function clients(broker, groupId) {
    const { Consumer, Producer, stringSerializers, stringDeserializers } = await import('@platformatic/kafka');
    const options = { clientId: 'flight-booking', bootstrapBrokers: [broker], autocreateTopics: true,
        retries: 1, timeout: 3000, connectTimeout: 1500 };
    return {
        producer: new Producer({ ...options, serializers: stringSerializers, acks: -1 }),
        // A fresh broker can elect the offsets coordinator during the first join.
        consumer: new Consumer({ ...options, groupId, retries: 6, retryDelay: 500, deserializers: stringDeserializers })
    };
}

function subscribe(consumer) {
    return consumer.consume({ topics: [topic], autocommit: false, mode: 'committed',
        fallbackMode: 'earliest', maxWaitTime: 500, sessionTimeout: 10000, heartbeatInterval: 1000 });
}

async function startEvents(broker, groupId = 'flight-notifications-v1') {
    if (!broker) return async () => {};
    let stopped = false;
    let active;
    const { producer, consumer } = await clients(broker, groupId);
    const timer = setInterval(() => {
        if (active) return;
        active = publishBatch(producer).catch(() => Logger.error('Outbox poll failed'))
            .finally(() => { active = null; });
    }, 1000);

    async function consume() {
        while (!stopped) {
            try {
                const stream = await subscribe(consumer);
                for await (const message of stream) {
                    if (stopped) break;
                    await notify(message);
                }
            } catch {
                if (!stopped) Logger.warn('Notification stream interrupted. Retrying from committed offsets');
            }
            if (!stopped) await new Promise(resolve => setTimeout(resolve, 2000));
        }
    }
    const reading = consume();
    return async () => {
        stopped = true;
        clearInterval(timer);
        await consumer.close(true);
        await Promise.all([reading, active]);
        await producer.close(true);
    };
}

module.exports = { startEvents, clients, subscribe, notify, publishBatch };
