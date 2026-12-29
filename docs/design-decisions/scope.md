# Phase 0 review decisions

| Problem | Recommendation and trade-off |
|---|---|
| Two writers can commit the same request | First evaluate a unique booking identity and transactional response record in MySQL. A longer timeout only changes the race window. A second lock service adds another failure mode. |
| Holds stay allocated without traffic | Schedule the existing lock-and-recheck function in small batches. Database polling costs a query but supports restart without a new queue. |
| Search joins run on every request | Compare plans, repeated queries and diverse queries before caching. A short-lived result can be stale. The booking transaction must read current inventory regardless. |
| A committed booking may need a notification | A simple outbox is justified when an external side effect must survive a crash. Start with one event contract and an idempotent consumer. A topic per transition and a fleet of services would increase operational work. |
| A portfolio must be explainable | Prefer a measured concurrency failure and a regression test to a language rewrite, microservice split, orchestration platform or another dashboard. Preserve one stack. Add components only with a failure case and an observable success criterion. |

These decisions guide future review. Phase 0 added no runtime component.
