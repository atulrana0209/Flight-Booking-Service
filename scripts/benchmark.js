// Invoked by the same disposable project harness as the replica smoke test.
const { execFileSync } = require('node:child_process');
const { readFileSync } = require('node:fs');
const { randomBytes } = require('node:crypto');
const { setTimeout: sleep } = require('node:timers/promises');
const assert = require('node:assert/strict');
const env = process.env;
const url = env.SMOKE_URL;
assert.match(env.COMPOSE_PROJECT_NAME || '', /^flightcheck[a-f0-9]{16}$/);
assert.match(url || '', /^http:\/\/127\.0\.0\.1:\d+$/);

function compose(...args) {
    return execFileSync('docker', ['compose', ...args], { encoding: 'utf8' }).trim();
}
function sql(input) {
    return execFileSync('docker', ['compose', 'exec', '-T', 'mysql', 'sh', '-c',
        'MYSQL_PWD="$MYSQL_PASSWORD" mysql -u"$MYSQL_USER" "$MYSQL_DATABASE" -N -r'],
    { encoding: 'utf8', input }).trim();
}

async function metrics(count) {
    const instances = new Map();
    for (let i = 0; i < 40 && instances.size < count; i++) {
        const response = await fetch(url + '/health/ready');
        if (response.ok) {
            const { searchCache, redis } = await response.json();
            if (redis === 'ready') instances.set(response.headers.get('x-instance-id'), searchCache);
        }
        if (instances.size < count) await sleep(500);
    }
    assert.equal(instances.size, count);
    const sum = key => [...instances.values()].reduce((n, entry) => n + entry[key], 0);
    return { hits: sum('hits'), misses: sum('misses'), errors: sum('errors') };
}

async function measure(workload, replicas, tokens = []) {
    const cached = env.SEARCH_CACHE_ENABLED === 'true';
    await metrics(replicas);
    const warm = await fetch(url + '/api/v1/flights?trips=DEL-BOM&sort=price_ASC');
    assert.equal((await warm.json()).data.totalItems, 1001);
    for (const trial of [1, 2]) {
        const flight = trial + 2;
        const start = await metrics(replicas);
        const stats = JSON.parse(execFileSync('k6', ['run', '--include-system-env-vars', '--quiet', '--no-usage-report', 'scripts/load.mjs'], {
            encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'],
            env: { PATH: env.PATH, HOME: env.HOME, SMOKE_URL: url, WORKLOAD: workload,
                TOKENS: JSON.stringify(tokens), FLIGHT: String(flight) }
        }));
        const end = await metrics(replicas);
        const hits = end.hits - start.hits;
        const misses = end.misses - start.misses;
        const cacheErrors = end.errors - start.errors;
        // A failed Redis read falls back to MySQL without recording a cache miss.
        // A failed SET follows an already counted miss. Keep both out of HTTP errors.
        const searches = workload === 'booking' ? 0 : stats.accepted;
        const fallbackReads = cached ? searches - hits - misses : 0;
        const hitRatio = cached && searches ? hits / searches : null;
        console.log(JSON.stringify({ workload, cached, replicas, trial, ...stats,
            hits, misses, fallbackReads, cacheErrors, hitRatio }));
        assert.ok(fallbackReads >= 0 && fallbackReads <= cacheErrors);
        if (!cached || !searches) assert.equal(hits + misses, 0);
        else assert.ok(hits > 0, 'No cache hits in cached run');
        assert.ok(replicas === 1 ? stats.api2 === 0 : stats.api2 > 0 && stats.api2 < stats.accepted + stats.soldOut);
        if (workload === 'booking') {
            assert.equal(stats.accepted, 150);
            assert.equal(stats.soldOut, 90);
            assert.equal(sql(`SELECT f.totalSeats,COUNT(*),SUM(b.noOfSeats) FROM Flights f
                JOIN Bookings b ON b.flightId=f.id WHERE f.id=${flight} AND b.status='PENDING'
                GROUP BY f.id`), '0\t150\t150');
            console.log('Verified 150 active holds and zero available seats');
        }
    }
}

async function run() {
    assert.equal(sql('SELECT COUNT(*) FROM Flights'), '2');
    console.log(sql(readFileSync('scripts/fixtures.sql', 'utf8')));
    console.log(sql(readFileSync('scripts/plans.sql', 'utf8')));
    for (const enabled of ['false', 'true']) {
        if (enabled === 'true') {
            env.SEARCH_CACHE_ENABLED = enabled;
            compose('up', '-d', '--wait', '--no-deps', '--no-build', 'api', 'api2');
        }
        const id = compose('ps', '-q', 'api2');
        compose('stop', 'api2');
        await sleep(6000); // Nginx resolver TTL is five seconds.
        await measure('route', 1);
        execFileSync('docker', ['start', id]);
        await measure('route', 2);
        await measure('mixed', 2);
    }
    const tokens = [];
    for (let i = 0; i < 12; i++) {
        const response = await fetch(url + '/api/v1/auth/signup', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name: 'Load Tester', email: 'load' + i + '@example.com',
                password: randomBytes(20).toString('hex') })
        });
        assert.equal(response.status, 201);
        tokens.push((await response.json()).data.token);
    }
    await measure('booking', 2, tokens);
}

run().catch(error => { console.error(error.message); process.exitCode = 1; });
