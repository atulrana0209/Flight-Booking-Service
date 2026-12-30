import http from 'k6/http';
import { Counter, Rate } from 'k6/metrics';
import exec from 'k6/execution';

const { SMOKE_URL, WORKLOAD, FLIGHT, TOKENS } = __ENV;
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(SMOKE_URL)) throw Error('Use npm run benchmark');
const booking = WORKLOAD === 'booking';
const tokens = JSON.parse(TOKENS || '[]');
const errors = new Rate('unexpected');
const rejected = new Counter('sold_out');
const second = new Counter('api2');
const accepted = new Counter('accepted');
export const options = {
    vus: 12, ...(booking ? { iterations: 240 } : { duration: '8s' }),
    summaryTrendStats: ['med', 'p(95)', 'p(99)'],
    thresholds: { unexpected: ['rate==0'] }
};
const routes = ['DEL-BOM', 'BOM-DEL', 'BLR-DEL', 'DEL-BLR', 'BLR-BOM', 'BOM-BLR'];
const base = SMOKE_URL + '/api/v1/';
const expected = http.expectedStatuses(201, 400);

export default function () {
    const n = exec.scenario.iterationInTest;
    let res;
    if (booking) {
        res = http.post(base + 'bookings', JSON.stringify({
            flightId: Number(FLIGHT), passengers: [{ name: 'Synthetic Traveller' }]
        }), { headers: { Authorization: 'Bearer ' + tokens[__VU - 1],
            'Content-Type': 'application/json', 'Idempotency-Key': 'load-' + FLIGHT + '-' + n },
            responseCallback: expected });
    } else {
        const query = WORKLOAD === 'mixed' ?
            'trips=' + routes[n % 6] + '&price=' + (1800 + 100 * (Math.floor(n / 6) % 10)) +
            '-9000&travellers=2&sort=price_ASC&page=' + (1 + Math.floor(n / 60) % 4) :
            'trips=DEL-BOM&sort=price_ASC';
        res = http.get(base + 'flights?' + query, { tags: { name: WORKLOAD } });
    }
    let body;
    try { body = res.json(); } catch { /* Count invalid responses as failures. */ }
    const sold = booking && res.status === 400 && body?.message === 'Insufficient seats available on this flight';
    const ok = booking ? res.status === 201 && body?.data?.status === 'PENDING' :
        res.status === 200 && body?.data?.flights?.length === 10;
    errors.add(!ok && !sold);
    rejected.add(sold ? 1 : 0);
    accepted.add(ok ? 1 : 0);
    second.add(res.headers['X-Instance-Id'] === 'api2' ? 1 : 0);
}

export function handleSummary({ metrics: m }) {
    const t = m.http_req_duration.values;
    return { stdout: JSON.stringify({ rps: m.http_reqs.values.rate, p50: t.med, p95: t['p(95)'],
        p99: t['p(99)'], errorRate: m.unexpected.values.rate, accepted: m.accepted.values.count,
        soldOut: m.sold_out.values.count, api2: m.api2.values.count }) + '\n' };
}
