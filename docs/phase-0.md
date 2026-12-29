# Phase 0 review · Flight Booking Service

## A · Summary

**VERIFIED** for the repository audit and local MySQL baseline. **BLOCKED** for the Docker API image build. **PARTIALLY IMPLEMENTED** for the intended business guarantees. This is a local portfolio project with credible transaction tests and unresolved safety defects. Later phases are **NOT STARTED**.

## B · Repository state

Branch work, commit a64e087. Initial git status showed a clean checkout. Reviewed the 105 tracked entries including the manifest and lock, infrastructure, 79 source files, three scripts and 11 test files. The tracked .DS_Store is metadata. No user changes to merge. Final changes are the documentation listed below, unstaged. No commits, pushes, deployments or changes to application databases.

## C · Findings

The [current design](architecture/current.md) is a layered JavaScript monolith. The clean install resolved Express 4.18.2, Sequelize 6.31.1, mysql2 3.2.4, bcrypt 6.0.0, jsonwebtoken 9.0.3, express-rate-limit 8.7.1 and Winston 3.8.2. It uses Sequelize CLI migrations, Jest 30.5.2, Supertest 7.3.1 and Autocannon 8.0.0. Some services use models directly. There is no reason to split deployments or replace the ORM to fix the observed problems.

Strong portfolio examples already exist. The best are a real InnoDB row contention test, rollback after an injected insert error, single restoration during competing cancellations, owner checks, and revalidation of stale sweep candidates. Request fingerprinting and stored responses demonstrate recovery concepts with important gaps below. No Redis, Kafka, Nginx, payment processing, scheduled worker, OpenAPI, distributed limiter or k6 workflow was found.

## D · Implementation boundary

Documentation and isolated verification only. No source, tests, package declarations, lockfile, migrations, environment settings, Docker or CI edits. Experiments used clean exports and synthetic data on disposable servers. No new application feature. No data cleanup on existing databases.

## E · Files changed

| Path | Purpose |
|---|---|
| README.md | Warn about role assignment, destructive test setup and repeats, qualify benchmark and recovery claims |
| AGENTS.md | Persist safety, scope, verification and reporting rules |
| ROADMAP.md | Order proposed changes by dependency and observable checks |
| PROGRESS.md | Record state, blockers and stop point |
| CHANGELOG.md | Record this documentation-only milestone |
| docs/phase-0.md | Provide the review report and ranked defects |
| docs/architecture/current.md | Map the actual HTTP, transaction and schema boundaries |
| docs/design-decisions/scope.md | Explain simpler alternatives and conditions for adding infrastructure |
| docs/testing/baseline.md | Give a disposable test recipe, results and supplemental consistency checks |
| docs/benchmarks/baseline.md | Record dataset, plans, raw-response percentile method and limitations |
| docs/learning/booking.md | Ground interview questions and exercises in specific code and tests |

## F · Verification

Ran git status, git ls-files, git archive, npm ci --no-audit --no-fund, npm ls --depth=0, npm run db:migrate:test and npm test. **Two independent runs each passed 44/44 in nine suites**, 0 failed, 0 skipped. Jest reported 19.666 s and 18.516 s. No new repository tests. The first run used a fresh isolated server. The second used the [documented recipe](testing/baseline.md) with a second fresh container. No JS compilation step exists.

Also ran node src/index.js, local health and search requests, SIGTERM, SQL schema checks, disposable functional probes, npm run db:seed:test twice, docker compose config --quiet, docker build twice, npm audit --json and npm audit --omit=dev --json. Local startup, smoke, idle shutdown, initial seed and Compose parsing succeeded. Repeated seeding, both audit commands and both Docker builds exited nonzero. See [test results](testing/baseline.md) for the exact limitations. GitHub Actions was inspected only.

## G · Performance

Ran npm run seed:realistic, npm run explain, a staged Autocannon sample and npm run benchmark against an isolated 1,000-flight dataset. At 50 connections search averaged 287.2 req/s, p50 165.82 ms, p95 220.18 ms. Readiness averaged 2,214.2 req/s, p50 20.73 ms, p95 32.13 ms. No HTTP or transport errors in the staged sample. Both ORM search queries selected idx_flights_route with 50 estimated flight rows. [Reproduction and caveats](benchmarks/baseline.md). No before/after improvement, production capacity or cache-hit claim.

## H · Correctness and security

The API is unchanged. With 100 distinct users, 20 available seats produced 20 confirmed rows, 80 HTTP 400s and zero remaining. Failure injection rolled back the debit. Separate requests with a shared logical identity can still commit more than once. SQL row exclusion on inventory protects a different invariant than deduplication. Normal customer access tests passed, but signup determines who can receive admin privileges. Recovery tests create database states without interrupting a live process. No automatic recovery schedule was observed.

## I · Open issues by severity

Severity reflects impact if this version is used beyond disposable local testing. All proposed fixes await approval.

### Critical C1 · Public registration controls privileged role

**Source review.** src/routes/v1/auth-routes.js installs no privileged gate on signup. src/controllers/auth-controller.js line 10 passes the client's role to src/services/user-service.js lines 24–32. The service accepts any recognized role, including admin. Database role reloads then trust the stored privilege. An ordinary signup can obtain access to other users' bookings, cancellation and destructive catalog operations.

**Safe reproduction for review.** Trace the public signup handler with a synthetic registration in a controller/service unit fixture. Give the fixture the privileged enum and inspect the data passed to a stubbed UserRepository.create. It retains the requested role. This is a code-path finding, with no live privilege test. Fix by assigning CUSTOMER in the public service regardless of input, restricting provisioning to a trusted local path, reviewing existing admins and testing persisted role and denied access.

### Critical C2 · Test setup can delete development data

**Verified configuration mismatch.** src/config/config.js picks DB_TEST_NAME for test migrations. src/models/index.js line 21 gives DB_NAME precedence even in test mode. tests/setup.js sets NODE_ENV but never verifies the database. tests/helpers/test-helpers.js lines 7–16 delete rows in all eight tables before tests. The example environment has different database names.

**Reproduction.** Use the [non-writing name check](testing/baseline.md) with two disposable names. The ORM selected phase0_seed while the CLI configuration selected phase0_test. Do not run cleanup under these conditions. Give the CLI and ORM a single explicit test target, reject mismatches before any writes, verify the connected schema and grant a test account access only to its disposable database. Cover refusal without deleting anything.

### Critical C3 · Slow same-key retry creates duplicate bookings

**Reproduced.** src/middlewares/idempotency-middleware.js lines 68–110 treats age over five seconds with no visible booking as abandonment. A live transaction can still be waiting. src/services/booking-service.js debits under the flight lock without acquiring a unique business identity. Migration 20261028000005 adds a non-unique booking key index. A globally unique request record does not prevent two inserts referencing it.

**Reproduction.** In the [isolated lock check](testing/baseline.md), hold the synthetic flight row, start a one-seat booking, wait six seconds, issue an identical retry, then release the lock after another half second. Both returned 201 with different IDs. Two rows persisted and remaining inventory moved from ten to eight. This breaks deduplication even though the count stayed nonnegative.

**Proposed fix.** Decide scope and require a key for retry guarantees. Check existing duplicates before migration. Enforce the same unique identity on the booking and request records, serialize same-key attempts and commit the result with the booking. On conflict replay the winning result or report a defined in-progress response. Never infer exclusive ownership from elapsed time. Assert one booking and one debit under delayed original, stale retries, failure and restart.

### High

- **Invalid states consume inventory.** Booking middleware validates flight and quantity but forwards status and duration. The supplemental service check created CANCELLED with a debit and confirmed a FAILED booking. Cancellation refuses already cancelled records, stranding seats. Restrict initial states, require explicit transitions and bound hold duration. Align deadline comparisons and reject elapsed departures.
- **No capacity ceiling or protected history.** Flight creation and FlightRepository.updateRemainingSeats allow inventory beyond aircraft capacity. The service check observed 186 available on a 180-seat plane. Deleting an airplane or airport can cascade through flights to bookings. Define sellable capacity and preserve remaining + active allocations through every adjustment. Require positive integers, enforce appropriate database checks and restrict deletes of referenced data.
- **Idempotency completion is independent of commit.** res.json triggers unawaited updates. FAILED can be retried without exclusive ownership. A late failure can overwrite a success. Recovery reconstructs current booking data, which can differ from the original response. Keys are optional and global, with no expiry policy. Address together with C3.
- **Holds can persist.** expireStaleReservations is an admin-triggered function only. No traffic means no automatic release. It scans all due rows, increments a count before commit and logs per-item failures without returning them. Reuse its guarded transition in a bounded restartable job. Test overlapping runs.
- **Dependencies and configuration.** npm reported 23 runtime findings including three critical ratings. Prioritize reviewed upgrades and compatibility tests. Development fallbacks, fixed seed credentials and Compose secrets are unsuitable for shared use. Compose publishes database and API ports. Keep access private and rotate any reused values. Production presence checks alone cannot ensure strong configuration.
- **Restart reliability.** Compose couples startup to a non-repeatable seed sequence. Separate migration and optional fresh-data seeding from normal API start. Check two restarts and unchanged row counts.

### Medium

- Middleware and controllers expose raw errors. Health failures include database details. Winston redacts selected structured keys but logs full URLs. Free text and console errors bypass that protection. Use safe client messages and redact logs. Test malformed bodies, which currently reach the parser before correlation.
- Missing users raise a repository 404 that authentication converts to 500. Login throttling is local to one process. Stronger password byte-length checks, deliberate header and origin policy and permission tests for lists and confirmation are needed.
- Search accepts unchecked filters and sort fields and lacks a stable default order. Flight dates and positive prices need stronger validation. Catalog handlers share mutable response objects. Fix with per-request responses and explicit contracts.
- Sequelize query retries overlap whole-transaction retries. Test real lock timeouts before adjusting retry policy. The helper uses linear jitter despite its exponential comment.
- Dockerfile retains build tools, uses the default root user and copies logs if present. Node 20 is the existing CI/image target. Review a supported LTS upgrade. Actions covers pushes and PRs to main/master, npm ci, test migrations and Jest, without image, lint, advisory or smoke gates. Docker validation is blocked here by Alpine index access.

### Low

- Existing benchmark labels are misleading. The generator announces 25 airports but creates 20. The base and benchmark seeds should stay separate. Random test airport codes can collide. The unused idempotency repository, raw lock helper, misspelled airport repository filename and tracked desktop metadata add noise.

## J · SDE-1 complexity

The most valuable exercise is to explain why the row-lock test passes while a same-key retry fails. Learn locking reads, commit boundaries, uniqueness, authorization versus authentication and estimated versus measured work. A migration, an explicit state policy and targeted tests are easier to defend than distributed coordination. [Exercises](learning/booking.md) and [trade-offs](design-decisions/scope.md) cover these choices.

## K · Manual intervention

None required to review Phase 0. A future full image check needs a builder with approved access to the Alpine package indexes. No external credentials, real payments or deployment are required.

## L · Next task

Recommend [Phase 1A](../ROADMAP.md), test isolation and fail-closed cleanup. Follow immediately with public signup safety and slow-retry correctness before exposing the service or adding infrastructure. Await external review and explicit instructions.
