# Isolated baseline at a64e087

**The suite deletes rows from all eight application tables.** Setting NODE_ENV=test alone is unsafe. A local .env can override the ORM target through DB_NAME. The CLI can then migrate a different schema. Use an empty disposable MySQL container, a fresh random credential and a clean source export. Never point these commands at an existing database.

## Reproduce the suite

Requires Bash, Git, Docker, OpenSSL, Node 20.20.2 and npm 10.9.11 for historical parity. Run from the checkout. The subshell stops only the container it created. No volumes are mounted. For the benchmark replace the indicated lines before running.

```bash
(
  set -euo pipefail
  tmp=$(mktemp -d)
  git archive a64e087 | tar -x -C "$tmp"
  cd "$tmp"
  npm ci --no-audit --no-fund
  export NODE_ENV=test DB_HOST=127.0.0.1 DB_USER=audit
  export DB_NAME=phase0_test DB_TEST_NAME=phase0_test
  DB_PASSWORD=$(openssl rand -hex 24)
  JWT_SECRET=$(openssl rand -hex 32)
  export DB_PASSWORD JWT_SECRET MYSQL_PASSWORD="$DB_PASSWORD"
  export MYSQL_ROOT_PASSWORD="$(openssl rand -hex 24)"
  cid=$(docker run --rm -d -p 127.0.0.1::3306 -e MYSQL_ROOT_PASSWORD -e MYSQL_PASSWORD \
    -e MYSQL_USER="$DB_USER" -e MYSQL_DATABASE="$DB_NAME" mysql:8.0)
  trap 'docker stop "$cid" >/dev/null' EXIT
  DB_PORT=$(docker port "$cid" 3306/tcp | cut -d: -f2)
  test -n "$DB_PORT"
  export DB_PORT
  ready() {
    docker exec "$cid" sh -c 'MYSQL_PWD="$MYSQL_PASSWORD" mysql -h127.0.0.1 -u"$MYSQL_USER" "$MYSQL_DATABASE" -e "SELECT VERSION(),@@transaction_isolation"'
  }
  for i in {1..90}; do if ready 2>/dev/null; then break; fi; sleep 1; done
  ready
  npm run db:migrate:test
  npm test
)
```

Use a fresh export of the **candidate commit** instead of a64e087 when verifying later changes. For uncommitted changes copy the intended source separately without .env, installed modules, logs or credentials. The export above always tests the historical baseline.

## What ran

Debian 13, Docker 29.9.2, Compose 2.40.3, MySQL 8.0.46, InnoDB, REPEATABLE-READ. Git, OpenSSL, curl, Node and npm available. No host mysql, redis-server or k6 executable found on PATH. The MySQL client ran inside Docker. Phase 0 used a clean git archive of HEAD, local npm cache, random loopback port and separate phase0_test, phase0_seed and phase0_bench schemas on the disposable server. DB_NAME and DB_TEST_NAME were identical for each migration and run. The existing cloud database was left alone.

- npm ci installed 574 packages. npm ls --depth=0 succeeded. Lockfile v2. npm warned about deprecated glob 10.5.0.
- npm run db:migrate:test applied 12 migrations. Checked SequelizeMeta, table engines, keys and constraints with SQL. A second migration on the benchmark schema found no pending work.
- npm test exited 0. **9 suites, 44 passed, 0 failed, 0 skipped, 0 snapshots, 19.666 s** on the first run. The disposable recipe above passed the same 44 tests in 18.516 s on a second fresh server. Jest runs serially with detectOpenHandles and forceExit. Concurrent requests use Promise.all inside individual tests. No assertion of leak-free shutdown follows from forceExit.
- node src/index.js on a separate local port returned UP, READY/CONNECTED and 10 of 50 DEL–BOM results. SIGTERM closed HTTP and Sequelize with exit 0 while idle. No in-flight shutdown or database outage was simulated.
- docker compose config --quiet passed. docker build -t flight-phase0:a64e087 against a clean export failed twice at Dockerfile line 6. Alpine v3.23 main/community indexes on dl-cdn.alpinelinux.org returned HTTP 403, including the authorized network retry. Build stopped before npm ci. Full Compose startup and remote Actions are unverified.
- npm run db:seed:test on phase0_seed applied three seeders once. A second invocation exited 1 with Validation error in the users/cities/airports/flights seeder. Counts after retry were 4 airplanes, 24 seats and 2 users. Earlier seeders inserted duplicates before failure. Compose runs these seeds on every API start. Avoid seed undo on real data because several down methods delete whole tables.
- npm audit --json exited 1 with 43 findings (4 critical, 13 high, 22 moderate, 4 low). npm audit --omit=dev --json exited 1 with 23 (3 critical, 13 high, 3 moderate, 4 low). Critical runtime packages reported were mysql2, sequelize and proxy-addr. Full audit also listed cross-spawn as critical. Counts include dependency-chain findings and may change with the advisory feed. They do not establish reachability. No audit fix was run.

## Existing tests reviewed

| tests/*.test.js | Passed | What the assertions establish |
|---|---:|---|
| auth | 9 | Default customer, hashing and comparison, missing fields, duplicate email, valid and invalid signin and bearer checks |
| bookings | 9 | Debit and cost, insufficient inventory, missing flight, invalid seats, cancel once, owner versus another customer and admin read/cancel |
| concurrency | 2 | Five buyers for two seats, concurrent cancellation |
| hardened-concurrency | 4 | 100 distinct users for 20 seats produced 20 HTTP 201, 80 HTTP 400, 20 confirmed rows and zero remaining. Also two/five cancels and an injected insert exception that rolls back the debit |
| flights | 5 | Listing and detail, missing flight, customer restriction and same-airport rejection |
| idempotency | 3 | Sequential hit, payload mismatch and immediate duplicate delivery |
| idempotency-recovery | 4 | Constructed committed and aborted states, simultaneous requests and changed payload. The committed fixture inserts a booking directly without debiting inventory |
| reservation-expiry | 4 | Active hold, late confirmation, repeated sweep and concurrent confirm/sweep. The race test permits confirmation even for an already elapsed deadline |
| observability | 4 | Live, ready and generated or echoed request IDs |

No repository tests added or weakened. The recovery tests construct rows rather than killing a process. Simultaneous-key tests check one persisted booking but do not require a particular second response. The stress test measures final state, not internal deadlock counts. No multi-instance test, actual process-crash test, failed-retry race, enforced scheduling or payment integration exists.

## Supplemental checks outside Jest

Only use the disposable setup above. For a safe configuration check, insert the following **instead of npm test**. This inspects the name without connecting or deleting anything.

```bash
DB_NAME=phase0_seed node -e 'const db=require("./src/models"); console.log(process.env.NODE_ENV,process.env.DB_TEST_NAME,db.sequelize.getDatabaseName()); db.sequelize.close()'
```

Observed test / phase0_test / phase0_seed. The real cleanup helper was never run under mismatched names.

For the booking check, insert this after npm test in the disposable subshell. It deliberately holds a synthetic flight row while the service processes a retry. The output documents defects on the baseline. Success of the script means the observations ran, not that the invariants passed.

```bash
node <<'CHECK'
const db = require('./src/models');
const app = require('./src/app');
const request = require('supertest');
const {createTestFlight,createTestUser} = require('./tests/helpers/test-helpers');
const {BookingService,FlightService} = require('./src/services');
const sleep = ms => new Promise(r => setTimeout(r,ms));
async function check() {
  if (db.sequelize.getDatabaseName() !== 'phase0_test') throw Error('wrong database');
  const {user, token} = await createTestUser({email:'probe@example.com'});
  const {flight, airplane} = await createTestFlight({totalSeats:10});
  const key = 'phase0-delay';
  const book = () => request(app).post('/api/v1/bookings').set('Authorization','Bearer '+token)
    .set('Idempotency-Key',key).send({flightId:flight.id,noOfSeats:1}).then(r=>r);
  const lock = await db.sequelize.transaction();
  let first, retry;
  try {
    await db.Flight.findByPk(flight.id,{transaction:lock,lock:lock.LOCK.UPDATE});
    first = book();
    await sleep(6000);
    retry = book();
    await sleep(500);
  } finally { await lock.rollback(); }
  console.log((await Promise.all([first, retry])).map(r=>[r.status,r.body.data.id]));
  console.log('count',await db.Booking.count({where:{idempotencyKey:key}}),'remaining',(await flight.reload()).totalSeats);
  const args={flightId:flight.id,userId:user.id,noOfSeats:1};
  const cancelled = await BookingService.createBooking({...args,status:'CANCELLED'});
  console.log(cancelled.status,(await flight.reload()).totalSeats);
  const failed = await BookingService.createBooking({...args,status:'FAILED'});
  const result = await BookingService.confirmBooking({bookingId:failed.id,userId:user.id,role:user.role});
  console.log(failed.status,result.status,(await flight.reload()).totalSeats);
  const updated = await FlightService.updateSeats({flightId:flight.id,seats:airplane.capacity,dec:false});
  console.log('capacity',airplane.capacity,'remaining',updated.totalSeats);
}
check().catch(e=>{console.error(e.name);process.exitCode=1}).finally(()=>db.sequelize.close());
CHECK
```

Observed two 201s with distinct IDs, two rows and eight remaining from ten. The service accepted CANCELLED and left seven. It accepted FAILED, then confirmed it, leaving six. An increment of 180 moved availability to 186 on a 180-seat airplane. See [findings and proposed fixes](../phase-0.md). Tests for a future fix should use a deterministic synchronization barrier and assert the corrected state.
