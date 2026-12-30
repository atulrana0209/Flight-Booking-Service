const request = require('supertest');
const app = require('../src/app');
const db = require('../src/models');
const { sign } = require('../src/services/mock-provider');
const { cleanDatabase, createTestFlight, createTestUser } = require('./helpers/test-helpers');

const root = '/api/v1/bookings';
let owner, other, admin, flight;
const create = (fields = {}) => request(app).post(root).set(owner).send({
  flightId: flight.id, passengers: [{ name: 'Sam Lee' }], ...fields
});
const get = (path, auth = owner) => request(app).get(root + path).set(auth);
const post = path => request(app).post(root + path).set(owner);

beforeEach(async () => {
  delete process.env.PAYMENT_MODE;
  await cleanDatabase();
  const identity = async (email, role) => ({
    Authorization: 'Bearer ' + (await createTestUser({ email, role })).token
  });
  owner = await identity('owner@example.com');
  other = await identity('other@example.com');
  admin = await identity('admin@example.com', 'admin');
  ({ flight } = await createTestFlight());
});
afterEach(() => {
  process.env.PAYMENT_MODE = 'legacy';
  jest.restoreAllMocks();
});

it('requires payment by default even with customer overrides and blocks manual confirmation', async () => {
  await create({ paymentRequired: false, status: 'CONFIRMED' }).expect(400);
  const hold = (await create({ paymentRequired: false }).expect(201)).body.data;
  expect(hold).toMatchObject({ paymentRequired: true, status: 'PENDING' });
  await post('/' + hold.id + '/confirm').expect(409);
  await get('/' + hold.id + '/ticket').expect(409);
  expect((await flight.reload()).totalSeats).toBe(9);
});

it('validates passenger quantity and minimal fields before allocating inventory', async () => {
  for (const passengers of [undefined, [], [null], [{ name: ' ' }], [{ name: 'Jo', passport: 'extra' }]]) {
    await create({ passengers }).expect(400);
  }
  await create({ noOfSeats: 2 }).expect(400);
  expect((await flight.reload()).totalSeats).toBe(10);
});

it('retries a real unique PNR collision, scopes lookup and paginates filtered history', async () => {
  const first = (await create().expect(201)).body.data;
  jest.spyOn(db.Booking, 'generatePnr').mockReturnValueOnce(first.pnr);
  const second = (await create().expect(201)).body.data;
  expect(second.pnr).not.toBe(first.pnr);
  expect((await flight.reload()).totalSeats).toBe(8);
  const path = '/pnr/' + first.pnr;
  await request(app).get(root + path).expect(401);
  await get(path, other).expect(403);
  for (const auth of [owner, admin]) {
    expect((await get(path, auth).expect(200)).body.data.passengers).toEqual([{ name: 'Sam Lee' }]);
  }
  await post('/' + second.id + '/payment').expect(200);
  const page = async n => (await get('?status=PENDING&limit=1&page=' + n).expect(200)).body.data;
  expect(await page(1)).toMatchObject({ totalPages: 2, bookings: [{ id: second.id,
    flightDetail: { id: flight.id }, payment: { status: 'PENDING', currency: 'INR' } }] });
  expect((await page(2)).bookings[0].id).toBe(first.id);
  expect((await get('?status=CONFIRMED')).body.data.totalItems).toBe(0);
  expect((await get('', other)).body.data.totalItems).toBe(0);
});

it('issues paid tickets only to owner and admin until cancellation', async () => {
  const booking = (await create().expect(201)).body.data;
  const path = '/' + booking.id + '/ticket';
  const { reference, amountMinor, currency } = (await post('/' + booking.id + '/payment').expect(200)).body.data;
  const body = JSON.stringify({ reference, amountMinor, currency, outcome: 'SUCCESS' });
  await request(app).post('/api/v1/payments/webhook').type('json').set('X-Mock-Signature', sign(body)).send(body).expect(200);
  await get(path, other).expect(403);
  for (const auth of [owner, admin]) {
    const res = await get(path, auth).expect(200).expect('Content-Type', /application\/pdf/);
    expect(res.headers['content-disposition']).toContain(booking.pnr);
    expect(res.body.subarray(0, 5).toString()).toBe('%PDF-');
  }
  await post('/' + booking.id + '/cancel').expect(200);
  await get(path).expect(409);
});

it('refuses new holds without a configured payment provider and leaves inventory intact', async () => {
  const original = process.env.MOCK_WEBHOOK_SECRET;
  try {
    delete process.env.MOCK_WEBHOOK_SECRET;
    const response = await create({ paymentRequired: false }).expect(503);
    expect(response.body.message).toBe('Service unavailable');
    expect(await db.Booking.count()).toBe(0);
    expect((await flight.reload()).totalSeats).toBe(10);
  } finally {
    process.env.MOCK_WEBHOOK_SECRET = original;
  }
});
