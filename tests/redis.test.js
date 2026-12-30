const express = require('express');
const request = require('supertest');
const { once } = require('node:events');
const { randomUUID } = require('node:crypto');
const app = require('../src/app');
const { client, connect } = require('../src/config/redis');
const { metrics, invalidate } = require('../src/services/search-cache');
const { FlightService, BookingService } = require('../src/services');
const limiter = require('../src/middlewares/rate-limit');
const { cleanDatabase, createTestFlight, createTestUser } = require('./helpers/test-helpers');

beforeAll(async () => {
  if (!client) throw new Error('Use npm run test:isolated for disposable Redis');
  if (client.status !== 'ready') await once(client, 'ready');

});

it('normalizes search keys and invalidates after booking, cancellation and admin adjustment', async () => {
  await cleanDatabase();
  await invalidate();
  const { flight } = await createTestFlight();
  const { user } = await createTestUser();
  const seats = async (query = 'limit=10&page=1') => {
    const res = await request(app).get('/api/v1/flights?' + query).expect(200);
    return res.body.data.flights[0].totalSeats;
  };
  expect(await seats()).toBe(10);
  expect(await seats('page=1&limit=10')).toBe(10);
  expect(metrics).toMatchObject({ hits: 1, misses: 1, errors: 0 });
  const result = await BookingService.createBooking({ userId: user.id, flightId: flight.id, noOfSeats: 2 });
  expect(await seats()).toBe(8);
  await BookingService.cancelBooking({ bookingId: result.body.data.id, userId: user.id });
  expect(await seats()).toBe(10);
  await FlightService.updateSeats({ flightId: flight.id, seats: 3, dec: true });
  expect(await seats()).toBe(7);
  expect(metrics.misses).toBe(4);
});

it('shares an IP window across separate Express apps and Redis connections', async () => {
  const second = connect();
  const scope = randomUUID();
  try {
    await once(second, 'ready');
    const instances = [client, second].map(redis =>
      express().get('/', limiter(scope, 2, 60000, redis), (req, res) => res.sendStatus(200)));
    await request(instances[0]).get('/').expect(200);
    await request(instances[1]).get('/').expect(200);
    await request(instances[0]).get('/').expect(429);
  } finally { await second.quit(); }
});

it('uses MySQL and local throttling during a Redis disconnect', async () => {
  await cleanDatabase();
  await createTestFlight({ totalSeats: 7 });
  const ended = once(client, 'end');
  client.disconnect();
  await ended;
  const search = await request(app).get('/api/v1/flights').expect(200);
  expect(search.body.data.flights[0].totalSeats).toBe(7);
  expect(metrics.errors).toBeGreaterThan(0);
  const instance = express().get('/', limiter(randomUUID(), 1, 60000), (req, res) => res.sendStatus(200));
  await request(instance).get('/').expect(200);
  await request(instance).get('/').expect(429);
  await client.connect();
});
