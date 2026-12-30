const request = require('supertest');
const { randomBytes } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const app = require('../src/app');
const db = require('../src/models');
const { cleanDatabase, createTestUser, createTestFlight } = require('./helpers/test-helpers');
const { BookingService } = require('../src/services');
const { startExpiryScheduler } = require('../src/services/expiry-scheduler');
const { ServerConfig } = require('../src/config');

beforeEach(cleanDatabase);
afterEach(() => jest.restoreAllMocks());

async function hold() {
  const { user, token } = await createTestUser();
  const { flight } = await createTestFlight();
  const { body } = await BookingService.createBooking({
    flightId: flight.id, userId: user.id, status: 'PENDING', noOfSeats: 2
  });
  return { user, token, flight, booking: body.data };
}

it('two schedulers expire a due hold once and respect the batch limit', async () => {
  const { user, booking, flight } = await hold();
  const other = (await BookingService.createBooking({
    flightId: flight.id, userId: user.id, status: 'PENDING'
  })).body.data;
  await db.Booking.update({ expiresAt: new Date(0) }, { where: { flightId: flight.id } });
  jest.replaceProperty(ServerConfig, 'SWEEP_BATCH_SIZE', 1);
  const stop = [startExpiryScheduler(15), startExpiryScheduler(15)];
  try {
    for (let i = 0; i < 100 && await db.Booking.count({ where: { status: 'PENDING' } }); i++) await delay(25);
  } finally {
    await Promise.all(stop.map(close => close()));
  }
  expect((await booking.reload()).status).toBe('EXPIRED');
  expect((await other.reload()).status).toBe('EXPIRED');
  expect((await flight.reload()).totalSeats).toBe(10);
});

it('skips overlapping ticks and drains active work on stop', async () => {
  jest.useFakeTimers();
  try {
    let release;
    const active = new Promise(resolve => { release = resolve; });
    const sweep = jest.spyOn(BookingService, 'expireStaleReservations').mockReturnValue(active);
    const stop = startExpiryScheduler(10);
    jest.advanceTimersByTime(50);
    let done = false;
    const drained = stop().then(() => { done = true; });
    await Promise.resolve();
    expect(done).toBe(false);
    release();
    await drained;
    jest.advanceTimersByTime(50);
    expect(sweep).toHaveBeenCalledTimes(1);
  } finally { jest.useRealTimers(); }
});

it('protects booking history against user, flight and cascading aircraft deletes', async () => {
  const { user, booking, flight } = await hold();
  for (const row of [user, flight, await db.Airplane.findByPk(flight.airplaneId)]) {
    await expect(row.destroy()).rejects.toMatchObject({ name: 'SequelizeForeignKeyConstraintError' });
  }
  expect(await db.Booking.findByPk(booking.id)).toBeTruthy();
});

it('filters customer lists by identity and rejects deleted token owners', async () => {
  const { user } = await hold();
  const other = await createTestUser({ email: 'other@example.com' });
  const auth = { Authorization: 'Bearer ' + other.token };
  const result = await request(app).get('/api/v1/bookings?userId=' + user.id).set(auth).expect(200);
  expect(result.body.data.totalItems).toBe(0);
  await other.user.destroy();
  await request(app).get('/api/v1/auth/me').set(auth).expect(401);
});

it('rejects malformed auth, unbounded holds and unsafe searches', async () => {
  const { flight, token } = await hold();
  await request(app).post('/api/v1/bookings').set('Authorization', 'Bearer ' + token)
    .send({ flightId: flight.id, status: 'PENDING', holdDurationMinutes: ServerConfig.MAX_HOLD_MINUTES + 1 }).expect(400);
  expect((await flight.reload()).totalSeats).toBe(8);
  for (const password of [{}, 'a'.repeat(73), 'short']) {
    await request(app).post('/api/v1/auth/signup').send({ email: 'a@example.com', name: 'A', password }).expect(400);
  }
  for (const query of ['sort=unknown_DESC', 'page=-2', 'limit=101', 'tripDate=2026-02-30', 'trips[]=DEL']) {
    await request(app).get('/api/v1/flights?' + query).expect(400);
  }
});

it('sanitizes parser, readiness and server failures and publishes local API docs', async () => {
  const privateValue = randomBytes(20).toString('hex');
  const bad = await request(app).post('/api/v1/auth/signup').type('json').send('{' + privateValue).expect(400);
  expect(bad.headers['x-request-id']).toBeTruthy();
  expect(bad.headers['x-content-type-options']).toBe('nosniff');
  jest.spyOn(db.sequelize, 'authenticate').mockRejectedValueOnce(new Error(privateValue));
  const ready = await request(app).get('/health/ready').expect(503);
  jest.spyOn(BookingService, 'getAllBookings').mockRejectedValueOnce(new Error(privateValue));
  const { token } = await createTestUser();
  const failure = await request(app).get('/api/v1/bookings').set('Authorization', 'Bearer ' + token).expect(500);
  for (const res of [bad, ready, failure]) {
    expect(res.text).not.toContain(privateValue);
    expect(res.text).not.toContain('stack');
  }
  await request(app).get('/docs/').expect(200);
  const spec = await request(app).get('/openapi.json').set('Origin', 'https://unknown.invalid').expect(200);
  expect(spec.headers['access-control-allow-origin']).toBeUndefined();
  expect(spec.body.paths['/api/v1/bookings/{id}/confirm'].post.security).toEqual([{ bearer: [] }]);
});
