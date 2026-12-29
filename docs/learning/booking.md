# Interview practice from the baseline

Use the [actual flow](../architecture/current.md) and [disposable setup](../testing/baseline.md). Describe which existing tests you reproduced and which gaps you identified with AI assistance. Do not claim fixes or production traffic.

### Why did 100 buyers get exactly 20 seats?

In src/services/booking-service.js, createBooking locks one flight row by primary key. The next writer waits, then checks the current remaining count. A managed transaction commits the decrement and insert together. Throwing during insert rolls both back. A plain read followed by a separate write would let two callers act on the same old count.

**Follow-up.** Does this scale indefinitely? The hot row serializes buyers. A guarded SQL decrement with an affected-row check is an alternative, but the insert still belongs in that transaction. A process-local mutex would miss other API processes.

**Exercise.** Trace tests/hardened-concurrency.test.js. Predict the final inventory if the insert throws. Find the two assertions that distinguish rollback from a lost seat.

### Why could one retry produce two bookings?

src/middlewares/idempotency-middleware.js creates one durable request record. The fingerprint covers URL, user and JSON body. A resolved response can be replayed. A committed booking can be located after response loss. But the five-second age check cannot distinguish a crash from a slow live transaction. The lookup index on the business row permits duplicates.

**Follow-up.** Would a longer timeout fix it? It only postpones the ambiguity. A unique business key plus an atomic stored result can make concurrent retries converge. Decide which failures clients may retry and how to handle a changed payload.

**Exercise.** Draw the two transactions from the supplemental lock test. Mark when the second caller sees no committed booking. Explain why the second flight lock still succeeds.

### Why return an error after committing expiry?

confirmBooking has to release held inventory even though confirmation fails. Throwing inside the managed callback rolls the release back. The current code records expiry and signals the error after commit. expireStaleReservations rechecks each candidate because another transaction may have acted since the scan.

**Follow-up.** What if the worker crashes? Committed rows no longer qualify. Uncommitted work can be retried on the next sweep, but no automatic next sweep exists today. A bounded polling loop would be simpler than a broker for this job.

**Exercise.** In tests/reservation-expiry.test.js, explain why the second sweep returns zero and what a stricter deadline assertion should require.

### Why reload a user after JWT verification?

src/middlewares/auth-middlewares.js reads the current role on each protected request. This costs one lookup and lets role changes take effect without waiting for token expiry. It assumes the stored role was assigned by a trusted path. src/services/user-service.js currently accepts a role from public signup.

**Follow-up.** Is authentication sufficient? A verified identity still needs an ownership or admin check. Checking role alone misses access to another customer's booking.

**Exercise.** Trace GET /bookings/:id and GET /bookings in the v1 router. Identify the difference between rejecting one record and restricting a list query.

### What does the search plan prove?

src/repositories/flight-repository.js issues a count and a page query. The route index groups matching airport-code pairs. The optimizer estimated 50 matching flight rows for each query. A plan estimate cannot predict response time or prove a percentage speedup.

**Follow-up.** Why measure before adding Redis? Repeated queries may benefit, but cached availability goes stale. Only the locked write can allocate inventory.

**Exercise.** Reproduce [the benchmark](../benchmarks/baseline.md). Compare p50 and p95 at each concurrency and explain why readiness is a poor proxy for flight search.
