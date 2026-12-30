// Run only from smoke-compose.sh, which creates an isolated Compose project.
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { setTimeout: sleep } = require('node:timers/promises');
const { createHmac } = require('node:crypto');
const env = process.env;
assert.match(env.COMPOSE_PROJECT_NAME || '', /^flightcheck[a-f0-9]{16}$/);
assert.match(env.SMOKE_URL || '', /^http:\/\/127\.0\.0\.1:\d+$/);
const compose = (...args) => execFileSync('docker', ['compose', ...args], { encoding: 'utf8' });
const sql = query => compose('exec', '-T', 'mysql', 'sh', '-c',
  'MYSQL_PWD="$MYSQL_PASSWORD" mysql -u"$MYSQL_USER" "$MYSQL_DATABASE" -N -e "$1"', 'mysql', query).trim();
let token;

async function api(path, body, headers = {}, status = 200) {
  const response = await fetch(env.SMOKE_URL + path, {
    method: body ? 'POST' : 'GET', signal: AbortSignal.timeout(15000),
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token, ...headers },
    body: JSON.stringify(body)
  });
  const instance = response.headers.get('x-instance-id');
  assert.ok(['api', 'api2'].includes(instance), path + ' missing instance, status ' + response.status);
  assert.ok([status].flat().includes(response.status), path + ' returned ' + response.status);
  return { instance, status: response.status, data: (await response.json()).data };
}

async function until(check, description) {
  for (let i = 0; i < 90; i++) {
    if (await check()) return;
    await sleep(1000);
  }
  throw new Error('Timeout waiting for ' + description);
}

async function check() {
  const root = '/api/v1/bookings';
  const responses = [];
  for (let i = 1; i <= 4; i++) {
    responses.push(await api('/api/v1/info', undefined, {
      'X-Forwarded-For': '192.0.2.' + i, Forwarded: 'for=192.0.2.' + i
    }, i === 4 ? 429 : 200));
  }
  assert.equal(new Set(responses.map(r => r.instance)).size, 2);
  console.log('Shared limit', responses.map(r => [r.instance, r.status]));
  token = (await api('/api/v1/auth/signin', { email: 'admin@flights.com', password: env.SEED_ADMIN_PASSWORD })).data.token;
  const hold = { flightId: 2, passengers: [{ name: 'Alex Green' }] };
  const retry = () => api(root, hold, { 'Idempotency-Key': 'single-order' }, 201);
  const first = await retry();
  const second = await retry();
  assert.notEqual(first.instance, second.instance);
  assert.equal(first.data.id, second.data.id);
  assert.equal(sql('SELECT COUNT(*) FROM Bookings'), '1');
  console.log('One booking across', first.instance, second.instance);
  const path = root + '/' + first.data.id;
  const { reference, currency, amountMinor } = (await api(path + '/payment', {})).data;
  const result = { reference, currency, amountMinor, outcome: 'SUCCESS' };
  const signature = createHmac('sha256', env.MOCK_WEBHOOK_SECRET).update(JSON.stringify(result)).digest('hex');
  const settle = () => api('/api/v1/payments/webhook', result, { 'X-Mock-Signature': signature });
  await settle();
  const pdf = await fetch(env.SMOKE_URL + path + '/ticket', { headers: { Authorization: 'Bearer ' + token } });
  assert.equal(pdf.status, 200);
  const bytes = Buffer.from(await pdf.arrayBuffer());
  assert.equal(bytes.subarray(0, 5).toString(), '%PDF-');
  const text = execFileSync('pdftotext', ['-', '-'], { input: bytes, encoding: 'utf8' });
  for (const field of [first.data.pnr, 'Alex Green', '6E-204', 'PAID', 'CONFIRMED']) assert.ok(text.includes(field));
  console.log('Verified paid ticket contents');
  const batch = { flightId: 1, noOfSeats: 30, holdDurationMinutes: 1,
    passengers: Array.from({ length: 30 }, () => ({ name: 'Demo Traveller' })) };
  const attempts = await Promise.all(Array.from({ length: 10 }, () => api(root, batch, {}, [201, 400])));
  assert.equal(new Set(attempts.map(r => r.instance)).size, 2);
  assert.equal(attempts.filter(r => r.status === 201).length, 5);
  const seats = () => sql('SELECT totalSeats FROM Flights WHERE id=1');
  assert.equal(seats(), '0');
  console.log('10 competing requests for 30 seats each, 5 allocated, 0 seats left');
  compose('stop', 'api');
  assert.match(compose('logs', 'api'), /Shutdown complete/);
  for (let i = 0; i < 4; i++) assert.equal((await api(path)).instance, 'api2');
  await settle();
  console.log('Surviving replica served four reads and callback replay');
  compose('start', 'api');
  await until(async () => (await api('/health/ready')).instance === 'api', 'return of api');
  assert.equal((await api(path)).data.payment.status, 'PAID');
  assert.equal(sql('SELECT totalSeats FROM Flights WHERE id=2'), '179');
  await until(() => sql("SELECT COUNT(*) FROM Bookings WHERE status='EXPIRED'") === '5', 'scheduled expiry');
  assert.equal(seats(), '150');
  assert.equal(sql("SELECT COUNT(*) FROM OutboxEvents WHERE type='booking.expired'"), '5');
  await until(() => sql('SELECT COUNT(*) FROM OutboxEvents e JOIN Notifications n ON n.eventId=e.id WHERE e.publishedAt IS NOT NULL') === '7', 'notifications');
  assert.equal(sql('SELECT COUNT(*) FROM OutboxEvents'), '7');
  assert.equal(sql('SELECT COUNT(*) FROM Notifications'), '7');
  console.log('Both replicas back, 5 expiries, 150 seats restored, 7 published and notified');

  // Exercise a real customer flow with the cache and then broker stopped.
  token = undefined;
  const credentials = { email: 'customer@example.com', password: require('node:crypto').randomBytes(16).toString('hex') };
  await api('/api/v1/auth/signup', { name: 'Sample Customer', ...credentials }, {}, 201);
  token = (await api('/api/v1/auth/signin', credentials)).data.token;
  compose('stop', 'redis');
  const search = (await api('/api/v1/flights?trips=DEL-BOM')).data;
  assert.equal(search.flights[0].totalSeats, 150);
  compose('start', 'redis');
  const reservation = (await api(root, { ...hold, flightId: search.flights[0].id }, {}, 201)).data;
  const customer = root + '/' + reservation.id;
  assert.equal(reservation.status, 'PENDING');
  assert.equal(seats(), '149');
  const intent = (await api(customer + '/payment', {})).data;
  compose('exec', '-T', 'api', 'npm', 'run', 'mock:payment', '--', intent.reference, 'SUCCESS');
  const confirmed = (await api(root + '/pnr/' + reservation.pnr)).data;
  assert.equal(confirmed.id, reservation.id);
  assert.equal(confirmed.status, 'CONFIRMED');
  assert.equal(confirmed.payment.status, 'PAID');
  assert.equal(seats(), '149');
  const ticket = await fetch(env.SMOKE_URL + customer + '/ticket', { headers: { Authorization: 'Bearer ' + token } });
  assert.equal(ticket.status, 200);
  assert.ok(execFileSync('pdftotext', ['-', '-'], { input: Buffer.from(await ticket.arrayBuffer()), encoding: 'utf8' })
    .includes(reservation.pnr));
  await until(() => sql('SELECT COUNT(*) FROM Notifications') === '9', 'payment events');
  compose('stop', 'kafka');
  await api(customer + '/cancel', {});
  const refund = (await api(customer + '/payment')).data;
  assert.equal(refund.status, 'REFUNDED');
  assert.equal((await api(customer + '/refund', {})).data.refundReference, refund.refundReference);
  assert.equal(seats(), '150');
  await until(() => Number(sql('SELECT COUNT(*) FROM OutboxEvents WHERE publishedAt IS NULL AND lastError IS NOT NULL')) > 0,
    'offline publisher retry');
  compose('start', 'kafka');
  await until(() => sql('SELECT COUNT(*) FROM OutboxEvents e JOIN Notifications n ON n.eventId=e.id WHERE e.publishedAt IS NOT NULL') === '11',
    'broker recovery');
  assert.equal(sql('SELECT COUNT(*) FROM OutboxEvents'), '11');
  assert.equal(sql('SELECT COUNT(*) FROM Notifications'), '11');
  const logs = compose('logs', 'api', 'api2');
  for (const value of [token, credentials.password, credentials.email, reservation.pnr, env.MOCK_WEBHOOK_SECRET]) {
    assert.ok(!logs.includes(value), 'Sensitive field in API logs');
  }
  console.log('Customer workflow, Redis fallback, Kafka recovery and log checks passed. 11 notifications.');
}

check().catch(error => { console.error(error.message); process.exitCode = 1; });
