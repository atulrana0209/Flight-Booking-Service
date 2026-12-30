const request = require('supertest');
const { randomUUID } = require('node:crypto');
const app = require('../src/app');
const db = require('../src/models');
const provider = require('../src/services/mock-provider');
const { BookingService } = require('../src/services');
const { cleanDatabase, createTestFlight, createTestUser } = require('./helpers/test-helpers');

let flight, booking, auth;
const bookings = '/api/v1/bookings';
const post = (path, identity = auth) => request(app).post(`${bookings}/${booking.id}/${path}`).set(identity);
const read = (identity = auth) => request(app).get(`${bookings}/${booking.id}/payment`).set(identity);
async function initiate() {
  return (await post('payment').expect(200)).body.data;
}
function callback(intent, fields = {}, signature) {
  const body = JSON.stringify({ reference: intent.reference, currency: intent.currency,
    amountMinor: intent.amountMinor, outcome: 'SUCCESS', ...fields });
  return request(app).post('/api/v1/payments/webhook').type('json')
    .set('X-Mock-Signature', signature || provider.sign(body)).send(body);
}
async function check(status, paymentStatus, seats) {
  expect((await booking.reload()).status).toBe(status);
  expect((await read().expect(200)).body.data.status).toBe(paymentStatus);
  expect((await flight.reload()).totalSeats).toBe(seats);
}
beforeEach(async () => {
  await cleanDatabase();
  const { token } = await createTestUser();
  auth = { Authorization: 'Bearer ' + token };
  ({ flight } = await createTestFlight({ totalSeats: 10, price: 1234 }));
  const result = await request(app).post(bookings).set(auth)
    .send({ flightId: flight.id, noOfSeats: 2, paymentRequired: true }).expect(201);
  booking = await db.Booking.findByPk(result.body.data.id);
});
afterEach(() => jest.restoreAllMocks());

it('uses the snapshot, serializes duplicate initiation and signed settlement, and refunds once', async () => {
  await flight.update({ price: 9999 });
  const [first, second] = await Promise.all([initiate(), initiate()]);
  expect(first.reference).toBe(second.reference);
  expect(first).toMatchObject({ currency: 'INR', amountMinor: 246800, status: 'PENDING' });
  expect(await db.Payment.count()).toBe(1);
  await Promise.all([callback(first).expect(200), callback(first).expect(200)]);
  await check('CONFIRMED', 'PAID', 8);
  const results = await Promise.all([post('refund').expect(200), post('refund').expect(200)]);
  expect(results[0].body.data.refundReference).toBeTruthy();
  expect(results[1].body.data.refundReference).toBe(results[0].body.data.refundReference);
  await callback(first).expect(200);
  await check('CANCELLED', 'REFUNDED', 10);
  expect((await db.OutboxEvent.findAll()).map(row => row.type).sort())
    .toEqual(['booking.cancelled', 'booking.confirmed', 'payment.refunded', 'payment.succeeded']);
});

it('blocks payment bypass, non-owners, unsigned or mismatched provider results', async () => {
  const { token } = await createTestUser({ email: 'second@example.com' });
  const other = { Authorization: 'Bearer ' + token };
  await request(app).post(bookings).set(auth)
    .send({ flightId: flight.id, status: 'CONFIRMED', paymentRequired: true }).expect(400);
  await post('confirm').expect(409);
  await post('payment', other).expect(403);
  await post('payment').send({ amountMinor: 1, status: 'PAID' }).expect(400);
  const first = await initiate();
  await read(other).expect(403);
  await post('refund', other).expect(403);
  await callback(first, {}, '0'.repeat(64)).expect(401);
  await callback(first, { amountMinor: 1 }).expect(409);
  await callback(first, { currency: 'USD' }).expect(400);
  await callback(first, { reference: randomUUID() }).expect(404);
  await check('PENDING', 'PENDING', 8);
  expect(await db.OutboxEvent.count()).toBe(0);
});

it('releases on failure once and credits a contradictory late success', async () => {
  const first = await initiate();
  for (let i = 0; i < 2; i++) await callback(first, { outcome: 'FAILURE' }).expect(200);
  await check('FAILED', 'FAILED', 10);
  await callback(first).expect(200);
  await check('FAILED', 'REFUNDED', 10);
});

it('refunds success after the deadline even when racing the expiry worker', async () => {
  const first = await initiate();
  await booking.update({ expiresAt: new Date(0) });
  await Promise.all([callback(first).expect(200), BookingService.expireStaleReservations()]);
  await check('EXPIRED', 'REFUNDED', 10);
  expect(await db.OutboxEvent.count({ where: { type: 'booking.confirmed' } })).toBe(0);
});

it('serializes cancellation with settlement and prevents resurrection', async () => {
  const first = await initiate();
  const [cancel] = await Promise.all([post('cancel'), callback(first).expect(200)]);
  if (cancel.status === 400) await post('cancel').expect(200); // stale PENDING snapshot
  else expect(cancel.status).toBe(200);
  await callback(first).expect(200);
  await check('CANCELLED', 'REFUNDED', 10);
  expect(await db.OutboxEvent.count({ where: { type: 'payment.refunded' } })).toBe(1);
});

it('rolls back payment and event on booking failure then resumes the same intent', async () => {
  const first = await initiate();
  jest.spyOn(db.Booking.prototype, 'save').mockRejectedValueOnce(new Error('interrupted'));
  await callback(first).expect(500);
  await check('PENDING', 'PENDING', 8);
  expect(await db.OutboxEvent.count()).toBe(0);
  expect((await initiate()).reference).toBe(first.reference);
  await callback(first).expect(200);
  await check('CONFIRMED', 'PAID', 8);
});
