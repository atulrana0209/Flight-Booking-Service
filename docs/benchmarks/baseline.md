# Search and readiness baseline

One local sample per workload at a64e087. No implementation change or speedup is claimed. Debian 13, CPU quota 4 cores, memory limit 32 GiB and about 55 GiB disk free. Node 20.20.2 and Autocannon 8 ran in the same process. MySQL 8.0.46 ran in a separate local container with default isolation. NODE_ENV=test silences request logging. Default Sequelize pool max 25. Other workspace activity was possible.

## Data and method

Use the [disposable recipe](../testing/baseline.md) with both database names set to phase0_bench. Replace npm test with the following block. Use an empty migrated schema without base seeds. The generator uses relative times. Verified counts via SQL were 1,000 flights, 20 airports, 20 cities, 10 planes, 50 synthetic users, 50 flights on DEL–BOM. No bookings or keys in this dataset. First check response shape, then ramp each path with two seconds each at 2 and 10 connections before 50. Sample response times from Autocannon events and compute nearest-rank quantiles. Throughput is Autocannon requests.average, which uses sampling intervals.

```bash
npm run seed:realistic
npm run explain
node <<'MEASURE'
const app = require('./src/app');
const db = require('./src/models');
const autocannon = require('autocannon');
const server = app.listen(0, '127.0.0.1', async () => {
  try {
    const base = 'http://127.0.0.1:' + server.address().port;
    for (const path of ['/api/v1/flights?trips=DEL-BOM&page=1&limit=10', '/health/ready']) {
      const url = base + path;
      const check = await (await fetch(url)).json();
      if (path.startsWith('/api') ? check.data?.totalItems !== 50 || check.data.flights.length !== 10
          : check.database !== 'CONNECTED') throw Error('Unexpected response');
      for (const connections of [2, 10, 50]) {
        const duration = connections === 50 ? (path.startsWith('/api') ? 10 : 5) : 2;
        const times = [];
        const run = autocannon({url, connections, duration});
        run.on('response', (client, code, bytes, ms) => times.push(ms));
        const result = await new Promise((resolve, reject) => run.on('done', resolve).on('error', reject));
        times.sort((a,b) => a-b);
        const percentile = p => times[Math.ceil(times.length * p) - 1];
        console.log(path, connections, result.duration, times.length, result.requests.average,
          percentile(.5), percentile(.95), result.non2xx, result.errors, result.timeouts);
      }
    }
  } finally {
    server.close();
    await db.sequelize.close();
  }
});
MEASURE
```

| Request | Connections | Elapsed s | Responses | req/s | p50 ms | p95 ms |
|---|---:|---:|---:|---:|---:|---:|
| Search | 2 | 2.01 | 402 | 201.0 | 8.14 | 22.03 |
| Search | 10 | 2.02 | 382 | 191.0 | 40.24 | 111.74 |
| Search | 50 | 10.31 | 2,872 | 287.2 | 165.82 | 220.18 |
| Ready | 2 | 2.00 | 2,649 | 1,324.5 | 1.20 | 2.63 |
| Ready | 10 | 2.01 | 4,522 | 2,262.0 | 3.73 | 6.71 |
| Ready | 50 | 5.03 | 11,068 | 2,214.2 | 20.73 | 32.13 |

All six samples reported zero non-2xx, transport errors and timeouts (0% observed). Only the preflight checked bodies. No cache exists. No cache hit ratio applies. A single hot route and short in-process runs cannot predict capacity, mixed traffic or independent client performance.

A separate npm run benchmark on the same synthetic data completed at 282.50 search req/s (2,825 responses, p50 173 ms, zero reported transport errors/timeouts) and 1,936.20 readiness req/s (p50 22 ms). The script labels p97.5 or p90 as search p95 and p90 as readiness p95. It omits HTTP failure counts and logs a selected email. Use only synthetic fixtures. No p95 above comes from that label.

## Plans

npm run explain selected idx_flights_route with ref access and an estimate of 50 rows for the route/price query. Capturing Sequelize logging for FlightService.getAllFlights with trips=DEL-BOM, page=1 and limit=10 and prefixing both emitted SELECTs with EXPLAIN confirmed the same estimate and index on the count and page queries. Airport codes and cities used const lookups, aircraft used eq_ref. The date sample used idx_flights_departure_time with range access. The sample booking lookup used idx_bookings_user_id with filesort, and the key lookup found no matching constant row. Empty booking and key tables and a fixed date range make those plans poor tuning evidence.

The route estimate is not a measured row count or a before/after comparison. Repeat with representative data, multiple runs, the same logging level and an independent client before changing indexes or claiming gains.
