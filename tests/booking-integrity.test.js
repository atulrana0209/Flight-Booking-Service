const request = require('supertest');
const app = require('../src/app');
const db = require('../src/models');
const { BookingService, FlightService } = require('../src/services');
const { cleanDatabase, createTestUser, createTestFlight } = require('./helpers/test-helpers');

describe('Booking lifecycle and flight inventory', () => {
  let flight, user, token, data;

  beforeEach(async () => {
    await cleanDatabase();
    ({ flight } = await createTestFlight({ totalSeats: 10 }));
    ({ user, token } = await createTestUser());
    data = { userId: user.id, flightId: flight.id, noOfSeats: 2 };
  });
  afterEach(() => jest.restoreAllMocks());

  async function pending() {
    const result = await BookingService.createBooking({ ...data, status: 'PENDING' });
    return result.body.data;
  }

  it('rejects terminal and unknown initial states without debiting seats', async () => {
    for (const status of ['FAILED', 'CANCELLED', 'EXPIRED', 'OTHER', null]) {
      await request(app).post('/api/v1/bookings').set('Authorization', 'Bearer ' + token)
        .send({ flightId: flight.id, noOfSeats: 2, status }).expect(400);
    }
    expect(await db.Booking.count()).toBe(0);
    expect((await flight.reload()).totalSeats).toBe(10);
  });

  it('rejects invalid quantities and hold durations even inside the service', async () => {
    for (const value of [0, -1, 1.5, true, null]) {
      await expect(BookingService.createBooking({ ...data, noOfSeats: value })).rejects.toMatchObject({ statusCode: 400 });
      await expect(BookingService.createBooking({ ...data, status: 'PENDING', holdDurationMinutes: value }))
        .rejects.toMatchObject({ statusCode: 400 });
    }
    expect((await flight.reload()).totalSeats).toBe(10);
  });

  it.each(['FAILED', 'EXPIRED', 'CANCELLED'])('keeps %s terminal', async status => {
    const booking = await db.Booking.create({ ...data, status, totalCost: 10000 });
    for (const action of ['confirm', 'cancel']) {
      await request(app).post(`/api/v1/bookings/${booking.id}/${action}`)
        .set('Authorization', 'Bearer ' + token).expect(400);
    }
    expect((await booking.reload()).status).toBe(status);
    expect((await flight.reload()).totalSeats).toBe(10);
  });

  it('prevents an admin from overselling aircraft, reopening held seats or going negative', async () => {
    const { token: admin } = await createTestUser({ role: 'admin', email: 'admin@example.com' });
    const patch = (seats, dec) => request(app).patch(`/api/v1/flights/${flight.id}/seats`)
      .set('Authorization', 'Bearer ' + admin).send({ seats, dec });
    await request(app).post('/api/v1/flights').set('Authorization', 'Bearer ' + admin)
      .send({ ...flight.toJSON(), flightNumber: 'TEST2', totalSeats: 181 }).expect(400);
    const created = await request(app).post('/api/v1/flights').set('Authorization', 'Bearer ' + admin)
      .send({ ...flight.toJSON(), flightNumber: 'TEST3', totalSeats: 15, seatCapacity: 180 }).expect(201);
    expect(created.body.data.seatCapacity).toBe(15);
    const booking = await pending();
    await patch(1, false).expect(400);
    await patch(9, true).expect(400);
    await patch(-1, true).expect(400);
    await patch(1.5, false).expect(400);
    await patch(1, 'invalid').expect(400);
    await patch(2, true).expect(200);
    await patch(2, false).expect(200);
    await BookingService.cancelBooking({ bookingId: booking.id, userId: user.id });
    expect((await flight.reload()).totalSeats).toBe(10);
  });

  it('allows only the owner or admin to confirm and preserves a keyed hold on replay', async () => {
    const other = await createTestUser({ email: 'other@example.com' });
    const reserve = () => request(app).post('/api/v1/bookings').set('Authorization', 'Bearer ' + token)
      .set('Idempotency-Key', 'hold').send({ flightId: flight.id, status: 'PENDING', noOfSeats: 2 });
    const first = await reserve().expect(201);
    const id = first.body.data.id;
    const confirm = jwt => request(app).post(`/api/v1/bookings/${id}/confirm`).set('Authorization', 'Bearer ' + jwt);
    await confirm(other.token).expect(403);
    expect((await db.Booking.findByPk(id)).status).toBe('PENDING');
    await confirm(token).expect(200);
    await confirm(token).expect(200);
    expect((await reserve().expect(201)).body).toEqual(first.body);
    expect((await db.Booking.findByPk(id)).status).toBe('CONFIRMED');
    expect((await flight.reload()).totalSeats).toBe(8);
  });

  it('rejects a second transition based on the same pending snapshot', async () => {
    const booking = await pending();
    const args = { bookingId: booking.id, userId: user.id };
    const find = db.Flight.findByPk.bind(db.Flight);
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    let arrivals = 0;
    jest.spyOn(db.Flight, 'findByPk').mockImplementation(async (...params) => {
      if (++arrivals === 2) release();
      await gate;
      return find(...params);
    });
    const results = await Promise.allSettled([BookingService.confirmBooking(args), BookingService.cancelBooking(args)]);
    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.find(r => r.status === 'rejected').reason.statusCode).toBe(400);
    await booking.reload();
    expect(['CONFIRMED', 'CANCELLED']).toContain(booking.status);
    expect((await flight.reload()).totalSeats).toBe(booking.status === 'CONFIRMED' ? 8 : 10);
  });

  it('expires a due hold once across concurrent sweeps and confirmation', async () => {
    const booking = await pending();
    await booking.update({ expiresAt: new Date(Date.now() - 10000) });
    const [one, two] = await Promise.all([
      BookingService.expireStaleReservations(), BookingService.expireStaleReservations(),
      expect(BookingService.confirmBooking({ bookingId: booking.id, userId: user.id }))
        .rejects.toMatchObject({ statusCode: 400 })
    ]);
    expect(one.expiredCount + two.expiredCount).toBeLessThanOrEqual(1);
    expect((await booking.reload()).status).toBe('EXPIRED');
    expect((await flight.reload()).totalSeats).toBe(10);
  });

  it('rolls back a release if the booking write fails', async () => {
    const booking = await pending();
    jest.spyOn(db.Booking.prototype, 'save').mockRejectedValueOnce(new Error('write failed'));
    await expect(BookingService.cancelBooking({ bookingId: booking.id, userId: user.id })).rejects.toThrow('write failed');
    expect((await booking.reload()).status).toBe('PENDING');
    expect((await flight.reload()).totalSeats).toBe(8);
  });

  it('serializes booking and admin deductions on the same flight', async () => {
    const results = await Promise.allSettled([pending(), FlightService.updateSeats({ flightId: flight.id, seats: 9, dec: true })]);
    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.find(r => r.status === 'rejected').reason.statusCode).toBe(400);
    expect((await flight.reload()).totalSeats).toBe(await db.Booking.count() ? 8 : 1);
  });

  it('enforces local inventory and quantity checks even for raw SQL', async () => {
    const booking = await pending();
    for (const seats of [-1, 11]) {
      await expect(db.sequelize.query('UPDATE Flights SET totalSeats = ? WHERE id = ?', {
        replacements: [seats, flight.id]
      })).rejects.toMatchObject({ parent: { errno: 3819 } });
    }
    await expect(db.sequelize.query('UPDATE Bookings SET noOfSeats = 0 WHERE id = ?', {
      replacements: [booking.id]
    })).rejects.toMatchObject({ parent: { errno: 3819 } });
  });
});
