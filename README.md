# Flight Booking Service

A Node.js and Express API that handles concurrent reservations, request retries and late payments. MySQL owns the seat inventory. Redis caches searches and shares rate limits across two replicas behind Nginx. Kafka delivers booking events to a local notification consumer.

Use synthetic passengers and mock payments. The demo processes no card details or money and sends no email or SMS.

## Architecture

```mermaid
flowchart LR
    Client --> N[Nginx]
    N --> A[Express api]
    N --> B[Express api2]
    Init[Migration and seed task] --> DB[(MySQL 8)]
    subgraph App[Node.js 24 application]
        A
        B
        P[Outbox publishers]
        C[Notification consumer group]
    end
    A --> DB
    B --> DB
    A --> R[(Redis 7)]
    B --> R
    DB -->|Due outbox rows| P
    P --> K[Kafka 4.1 KRaft]
    K --> C
    C -->|Notifications and rejected events| DB
```

- **Reservations** use Sequelize and InnoDB row locks. A pending booking immediately holds seats. Confirmation keeps that allocation. Failure, expiry or cancellation releases it once. Each replica sweeps due holds and rechecks state under lock.
- **Retries** use a per-customer `Idempotency-Key`. Repeat the same URL and JSON body, including field order, to replay the original response. A concurrent attempt can return 409. A changed request returns 422. Use a fresh key for a new purchase.
- **Payments** use the booking price snapshot in integer paise. A signed HMAC-SHA256 callback settles one intent per reservation. A late success is refunded without reopening the booking. Cancellation of a paid booking issues one full mock refund.
- **Events** are stored with the transaction. Publishers claim up to 25 due rows per batch and retry with capped backoff. Kafka messages use booking IDs as keys. Delivery is at least once. The consumer commits offsets after persisting a notification keyed by event UUID or recording an invalid message's position, reason and fingerprint. Storage failures remain retryable.

## Run locally

Use Docker Compose v2, Bash, OpenSSL, curl 7.82+ and jq. Start with fresh volumes. Generate credentials once, then reuse the private `.env.compose` file.

```bash
# Generate local credentials once in the repository root
(umask 077; set -C; for key in MYSQL_ROOT_PASSWORD DB_PASSWORD JWT_SECRET MOCK_WEBHOOK_SECRET; do
  printf '%s=%s\n' "$key" "$(openssl rand -hex 32)"
done > .env.compose)
# Run these commands on startup
export COMPOSE_ENV_FILES=.env.compose
docker compose build init
docker compose up -d --wait
curl -fsS http://127.0.0.1:3000/health/ready
```

The init task migrates and seeds MySQL before the replicas start. Only Nginx publishes a port. Use `docker compose down` to stop the stack and keep its volumes. See [.env.example](.env.example) for configuration.

## API

Browse [Swagger UI](http://127.0.0.1:3000/docs/) or download the [OpenAPI specification](http://127.0.0.1:3000/openapi.json). Search is public. Sign in for a bearer token to create reservations or view `GET /api/v1/bookings?status=CONFIRMED&page=1&limit=10`. Only owners and admins can look up a booking by PNR or download its ticket. Payment and refund requests require ownership.

### Try a mock payment

In the same shell, register a customer and book a seeded flight. Use a new email for each signup and one passenger name per seat. The PDF font supports Western European names up to 80 characters.

```bash
base=http://127.0.0.1:3000/api/v1
user=$(jq -nc --arg p "$(openssl rand -hex 16)" '{name:"Sam Lee",email:"sam@example.com",password:$p}')
curl -fsS --json "$user" "$base/auth/signup" >/dev/null
token=$(curl -fsS --json "$user" "$base/auth/signin" | jq -er .data.token)
auth="Authorization: Bearer $token"
flight=$(curl -fsS "$base/flights?trips=DEL-BOM" | jq -er '.data.flights[0].id')
body=$(jq -nc --argjson id "$flight" '{flightId:$id,passengers:[{name:"Sam Lee"}]}')
key=$(openssl rand -hex 16)
order=$(curl -fsS -H "$auth" -H "Idempotency-Key: $key" --json "$body" "$base/bookings")
booking="$base/bookings/$(jq -er .data.id <<<"$order")"
pnr=$(jq -er .data.pnr <<<"$order")
ref=$(curl -fsS -H "$auth" -X POST "$booking/payment" | jq -er .data.reference)
docker compose exec -T api npm run mock:payment -- "$ref" SUCCESS
curl -fsS -H "$auth" "$base/bookings/pnr/$pnr"
curl -fsS -H "$auth" "$booking/ticket" -o "/tmp/$pnr.pdf"
curl -fsS -H "$auth" -X POST "$booking/cancel"
curl -fsS -H "$auth" "$booking/payment" | jq .data.status
```

The final response should show `REFUNDED`. Use `FAILURE` on a separate hold to test seat release. If a callback response is lost, repeat the same CLI command.

## Verify and benchmark

Use Node.js 24.6+ (24.x), npm, Docker Compose v2, Bash and OpenSSL. The smoke test needs Poppler's `pdftotext`. Install [k6](https://grafana.com/docs/k6/latest/set-up/install-k6/) for benchmarks. Run from a shell without `DB_NAME` or a local `.env` defining it. Keep demo credentials in `.env.compose`.

```bash
unset COMPOSE_ENV_FILES
npm ci
npm run lint
npm audit --audit-level=high
npm run test:isolated
docker build -t flight-local-check:travel .
npm run smoke:compose
npm run benchmark
```

The test runner creates disposable MySQL, Redis and Kafka containers. **Jest clears application tables.** Use only the isolated runner. It selects legacy mode for compatibility tests and exercises the default payment policy separately. The smoke and benchmark commands each create and remove a random Compose project. The benchmark prints MySQL query plans and k6 trial summaries. The [CI workflow](.github/workflows/ci.yml) runs validation through the smoke test.

## Local measurements

The isolated suite passed 121 tests in 18 suites. In the 100-user race for 20 seats, exactly 20 bookings committed. The two-replica smoke test verified shared limits, failover, PDF contents, a complete customer refund, Redis fallback and Kafka recovery with 11 durable notifications.

k6 1.4.2 ran on the same shared Linux host as the services (4 CPU quota, 32 GiB memory limit). The fixture contained 6,002 flights, 12,000 historical bookings and 6,000 mock refunds. Each cell shows trial 1 / trial 2. Search trials used 12 virtual users for eight seconds through Nginx. Redis throttling stayed enabled with a raised public limit. The route test repeated a warmed, price-sorted DEL–BOM search. The mix cycled through 240 combinations of route, price and page.

| Workload | APIs | Search cache | Requests/s | p50 ms | p95 ms | p99 ms | Hit rate |
|---|---:|---|---:|---:|---:|---:|---:|
| Route | 1 | Off | 39.5 / 61.4 | 150 / 76 | 1744 / 652 | 2074 / 2937 | — |
| Route | 2 | Off | 27.5 / 94.7 | 209 / 90 | 1987 / 353 | 2915 / 608 | — |
| Route | 1 | On | 225.4 / 473.1 | 39 / 17 | 110 / 48 | 322 / 197 | 100% / 100% |
| Route | 2 | On | 425.4 / 410.3 | 19 / 19 | 64 / 69 | 148 / 154 | 99.68% / 99.97% |
| Mixed | 2 | Off | 77.6 / 154.9 | 116 / 64 | 352 / 176 | 824 / 273 | — |
| Mixed | 2 | On | 71.3 / 128.2 | 137 / 72 | 399 / 229 | 579 / 342 | 23.34% / 43.60% |
| Bookings | 2 | — | 81.4 / 53.9 | 104 / 170 | 297 / 448 | 400 / 575 | — |

Across 18,124 measured requests, there were no unexpected HTTP failures. Each booking trial used 12 authenticated customers and 240 attempts for a fresh 150-seat flight. MySQL held 150 seats with zero available. The other 90 requests returned the expected sold-out response. Booking timings include rejections.

Two Redis operation errors occurred, including one read that fell back to MySQL. Hit rate divides cache hits by all successful searches in a cached trial. Repeated searches benefited from caching. Mixed searches were slower with caching. These short, variable trials do not establish a throughput gain from adding a replica.

## Query plans and tradeoffs

- On the synthetic history page, MySQL `EXPLAIN ANALYZE` showed the `(userId, createdAt, id)` index reduced booking rows read from 1,000 to 10 and removed a sort. Page counts omit relationship joins. Page data uses eager joins. Expiry and outbox polling used indexed ranges with no due rows during the plan check.
- Search uses 256 shared cache slots with a 30-second default TTL. A missed invalidation can leave stale results until expiry. Writes recheck inventory in MySQL. Redis outages degrade rate limiting to per-process counters.
- Nginx overwrites forwarded addresses. Keep API ports private because the replicas trust one proxy hop. MySQL, Redis and Kafka each have a single instance. The booking and notification tables have no automatic retention policy.
- Payment is mandatory by default. Only `PAYMENT_MODE=legacy` permits direct confirmation for compatibility. Before reusing older databases, review seeded accounts and replace any credentials that used historical defaults.
