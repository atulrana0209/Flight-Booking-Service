# Flight Booking Service

[![Backend checks](https://github.com/atulrana0209/Flight-Booking-Service/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/atulrana0209/Flight-Booking-Service/actions/workflows/ci.yml)
![Node.js](https://img.shields.io/badge/Node.js-24-339933?logo=node.js&logoColor=white)
![MySQL](https://img.shields.io/badge/MySQL-8-4479A1?logo=mysql&logoColor=white)
![Redis](https://img.shields.io/badge/Redis-7-DC382D?logo=redis&logoColor=white)
![Kafka](https://img.shields.io/badge/Kafka-4.1-231F20?logo=apachekafka)
![Docker](https://img.shields.io/badge/Docker-Compose-2496ED?logo=docker&logoColor=white)

A backend REST API for searching flights, reserving seats, processing mock payments and issuing PDF tickets. It focuses on a real engineering problem: **keeping seat inventory and payments consistent when customers book concurrently, retry requests or encounter service failures.**

Built as a modular Node.js/Express application with MySQL as the source of truth, Redis for caching and shared rate limits, and Kafka for asynchronous booking events.

[Quick start](#quick-start) · [Architecture](#architecture) · [Booking workflow](#booking-workflow) · [API](#api) · [Testing](#verify-and-benchmark) · [Benchmarks](#local-measurements)

## Project highlights

| 121 passing tests | 100 concurrent booking attempts | 410–425 requests/s |
| :---: | :---: | :---: |
| 18 test suites | 20 seats, exactly 20 bookings | Cached search, two replicas |

| 18,124 measured requests | 99% fewer rows read |
| :---: | :---: |
| Zero unexpected HTTP failures | Indexed booking history query |

These are local test and benchmark results, not production traffic or service-level guarantees. See the [measurement methodology](#local-measurements).

## Features

| Capability | Implementation |
| --- | --- |
| Flight search | Route, price and pagination filters; Redis cache-aside |
| Safe reservations | MySQL transactions and row locks prevent overselling |
| Retry safety | Persistent, customer-scoped idempotency keys |
| Booking lifecycle | Temporary holds, automatic expiry, cancellation and seat release |
| Payments | Signed mock payment callbacks, integer paise, full mock refunds |
| Ticketing | Unique PNR, booking history and downloadable PDF tickets |
| Event delivery | Transactional outbox, Kafka, durable consumer deduplication |
| Security | JWT authentication, role-based access, shared rate limits |
| Local infrastructure | Two API replicas behind Nginx, Docker Compose, health checks |

## Quick start

### 1. Install the prerequisites

Install [Docker Desktop](https://www.docker.com/products/docker-desktop/) (or Docker Engine with Compose v2) and [Git](https://git-scm.com/downloads). Start Docker before continuing.

Use Bash on Linux/macOS, or Git Bash/WSL on Windows. OpenSSL is required to generate local secrets. You do not need to install Node.js, MySQL, Redis or Kafka separately for the Docker demo.

### 2. Clone the repository

```bash
git clone https://github.com/atulrana0209/Flight-Booking-Service.git
cd Flight-Booking-Service
```

### 3. Generate local credentials (first run only)

```bash
(umask 077; set -C; for key in MYSQL_ROOT_PASSWORD DB_PASSWORD JWT_SECRET MOCK_WEBHOOK_SECRET; do
  printf '%s=%s\n' "$key" "$(openssl rand -hex 32)"
done > .env.compose)
```

Keep this private file for subsequent runs. Do not regenerate it over an existing database or commit it to Git.

### 4. Start the application

```bash
export COMPOSE_ENV_FILES=.env.compose
docker compose build init
docker compose up -d --wait
```

Docker starts the database, cache, message broker, two API instances and reverse proxy. The init service automatically runs migrations and seeds sample data. Start with fresh volumes.

### 5. Explore the API

| URL | Purpose |
| --- | --- |
| [Swagger UI](http://127.0.0.1:3000/docs/) | Interactive API documentation |
| [Readiness check](http://127.0.0.1:3000/health/ready) | Confirm the service is ready |
| [Sample flight search](http://127.0.0.1:3000/api/v1/flights?trips=DEL-BOM) | Search seeded flights |

This is an API project, not a browser-based airline booking frontend. Swagger UI is the easiest way to explore it.

```bash
docker compose ps       # Check running services
docker compose logs -f  # Inspect logs (Ctrl+C to exit)
docker compose down     # Stop services, preserve data
```

On later runs, export `COMPOSE_ENV_FILES=.env.compose` again before running Compose. See [.env.example](.env.example) for configuration. If port 3000 is occupied, set `API_PORT` to another free port and use that port in the URLs.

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

## Booking workflow

```mermaid
flowchart TD
    S[Search flights] --> B[Reserve seats]
    B --> L[Lock inventory in MySQL transaction]
    L --> P[Pending booking and seat hold]
    P --> I[Create mock payment intent]
    I --> W{Payment result}
    W -->|Success before expiry| C[Confirmed booking]
    W -->|Failure or expiry| E[Release seats]
    W -->|Late success| R[Mock refund without reopening booking]
    C --> T[Download PDF ticket]
    C --> X[Cancel booking]
    X --> F[Release seats and mock refund]
```

The database, not the search cache, decides whether seats are available. A reservation and its inventory update commit together.

### Reliable asynchronous events

```mermaid
sequenceDiagram
    participant API
    participant DB as MySQL
    participant P as Outbox publisher
    participant K as Kafka
    participant C as Notification consumer
    API->>DB: Commit booking and outbox event together
    P->>DB: Claim due event
    P->>K: Publish event
    K-->>P: Acknowledge
    P->>DB: Mark published
    K->>C: Deliver event
    C->>DB: Persist notification with unique event ID
    C->>K: Commit offset
```

If Kafka is unavailable, committed booking events remain in MySQL for retry. Duplicate delivery is expected and handled by durable consumer deduplication.

## Technology stack

| Layer | Technologies |
| --- | --- |
| API | JavaScript, Node.js 24, Express, Sequelize |
| Persistence | MySQL 8 / InnoDB, Redis 7 |
| Messaging | Apache Kafka 4.1 (KRaft) |
| Security | JWT, bcrypt, Helmet, HMAC-SHA256 |
| Infrastructure | Docker Compose, Nginx |
| Quality | Jest, Supertest, k6, GitHub Actions |
| Documentation and tickets | Swagger/OpenAPI, PDFKit |

## Repository structure

```text
src/
  config/          Runtime and database configuration
  controllers/     HTTP request handlers
  middlewares/     Authentication, validation and request handling
  models/          Sequelize data models
  repositories/    Database access
  services/        Business logic and background processing
  routes/          API routes
  migrations/      Database schema changes
  seeders/         Sample data
  utils/           Shared utilities
tests/             Automated tests
scripts/           Local verification and benchmarking
.github/workflows/ CI workflow
```

## API

Browse [Swagger UI](http://127.0.0.1:3000/docs/) or download the [OpenAPI specification](http://127.0.0.1:3000/openapi.json). Search is public. Sign in for a bearer token to create reservations or view `GET /api/v1/bookings?status=CONFIRMED&page=1&limit=10`. Only owners and admins can look up a booking by PNR or download its ticket. Payment and refund requests require ownership.

### Try a mock payment

The following end-to-end example requires Bash, OpenSSL, curl 7.82+ and jq. Use synthetic passengers only. No real money, card details, email or SMS are processed.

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
