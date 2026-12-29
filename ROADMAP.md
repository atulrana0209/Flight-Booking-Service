# Dependency-aware roadmap

Phase 0 was approved. Phase 1A is implemented and awaits review. Later phases are proposals only. The critical findings in [the audit](docs/phase-0.md) take priority over infrastructure. Each row is a separate stopping point. Retain the routes, managed transactions, owner checks, readiness probes and real MySQL tests where they work.

| Phase | Depends on | Smallest useful change and evidence required |
|---|---|---|
| 0 · Audit | Baseline a64e087 | [Results](docs/testing/baseline.md), [measurements](docs/benchmarks/baseline.md) and documented defects. Complete. |
| 1A · Test isolation | 0 | [Verified](docs/testing/isolation.md) shared ORM and CLI selection, connection checks, transactional cleanup and tests with disposable MySQL. Stop for review. |
| 1B · Public signup | 1A | Assign customer server-side. Keep admin fixture provisioning separate. Test stored role, profile and denied admin operations. Review existing admin provisioning. |
| 1C · Runtime foundation | 1B | Triage runtime advisories, move CI and image together to a supported Node LTS, test lockfile changes in small batches. Remove embedded defaults, isolate seed credentials, fix repeat startup. Check migrations twice and Compose restart. |
| 1D · API contract | 1C | Validate types, bounded search inputs, sort fields, dates and IDs. Standardize safe errors, request IDs and logging. Document actual routes in OpenAPI. Check malformed requests, readiness failure and shutdown under load. |
| 2A · Booking retries | 1B, before new booking features | Establish scoped uniqueness and atomic result storage with a migration preflight for existing duplicates. Test a slow original, concurrent stale retries, failed retry, replay, mismatch, restart and response loss. |
| 2B · Inventory and lifecycle | 2A | Restrict creation and transitions, bound holds, enforce capacity and protect booking history from cascades. Test conservation through create, adjustment, confirm, cancel, expiry and rollback. |
| 2C · Expiry | 2B | Reuse the locked sweeper in one bounded scheduled job. Test overlap, interruption, already expired holds, deadline equality and accurate committed counts. Review actual plans before changing indexes. |
| 3 · Security review | 1–2 | Exercise object permissions including list and confirmation, deleted identities, login limits, JWT policy, headers and log redaction. Add CORS only for a known browser origin. Verify dependency remediation. |
| 4 · Search | 3, reproducible baseline | Compare the same query and dataset with and without Redis. Cache search only, with TTL, invalidation, fallback and hit metrics. Keep availability checks in MySQL. Share login limits before multi-instance tests. |
| 5 · Mock payments | 2–3 | First specify exact money units and state transitions. Then implement signed local callbacks, unique provider IDs, duplicate handling, reconciliation, late-success refund and interruption tests. No real charges. |
| 6 · Events | stable booking/payment transitions | If notifications justify Kafka, commit a small outbox row with the transition. Test bounded retries, broker downtime, redelivery and deduplicated effects. Commit offsets after processing. Claim at-least-once delivery only with evidence. |
| 7 · Product depth | 2, 5 | Pick one useful feature such as unique PNR. Keep the existing total-cost snapshot. Defer seat maps, pricing engines and connections pending a user need. |
| 8 · Scaling | 1C, 2–4 | Separate one-time setup from API start. Use non-root images and two API instances behind Nginx. Test shared inventory, throttling, failover and restart. Make optional services opt-in. |
| 9 · CI | start alongside each change, finalize after 8 | Preserve the MySQL job. Add targeted lint, dependency, build, migration and smoke checks as their local equivalents work. No deployment. |
| 10 · Measurement | 4–9 as available | Repeat representative reads and mixed writes, report status codes, latency, resource limits and failure recovery. Use k6 if scenarios outgrow Autocannon. |
| 11 · Review | verified work | Reconcile docs, state diagrams, local recovery guide and interview notes with executed evidence. Only claim measured results and describe AI assistance honestly. |

Payments do not depend on Redis. Booking safety can proceed before general API polish. Never require a broker, cache or reverse proxy to run the core transaction tests. See [scope decisions](docs/design-decisions/scope.md).
