# What actually runs at a64e087

A single CommonJS Express process serves /api/v1. src/index.js owns the listener, signal handlers and ten-second drain timeout. src/app.js parses bodies, assigns X-Request-Id, logs, exposes health routes and mounts the router. Routes opt into middleware individually. There is no separate worker, cache, event bus, payment provider or proxy.

```mermaid
sequenceDiagram
    participant C as Client
    participant E as Express
    participant B as Booking service
    participant M as MySQL
    C->>E: POST /api/v1/bookings with bearer token
    E->>M: Reload user and role
    opt Idempotency-Key present
        E->>M: Insert or inspect key outside booking transaction
        Note over E,M: Replay, recover, reject or proceed
    end
    E->>B: Validate seats and flight ID, supply authenticated ID
    B->>M: BEGIN and SELECT flight FOR UPDATE
    alt Sufficient inventory and successful insert
        B->>M: Debit remaining seats and insert booking
        B->>M: COMMIT
        B-->>E: Booking
    else Error
        B->>M: ROLLBACK
        B-->>E: Error
    end
    opt Key supplied and handler reached
        E->>M: Start response record update without awaiting it
    end
    E-->>C: HTTP response
```

- **Auth.** Signup/signin share a per-process 100-attempt, 15-minute IP limiter. User model hooks hash passwords with bcrypt cost 10. Signin compares the hash and issues a JWT. authenticate verifies it and fetches the current user. authorize checks the database role. Booking reads and writes enforce owner/admin access and list filtering. Public signup's role handling undermines these checks.
- **Catalog.** Airplane and airport reads are public. Writes and city creation require admin. FlightService.getAllFlights builds filters and caps page size at 100. FlightRepository uses findAndCountAll with required plane, airport and city joins. Flight availability is a remaining-seat count. The separate admin adjustment uses a manually managed transaction.
- **Booking.** BookingService writes models directly inside executeWithRetry. Three total application attempts for deadlock/lock timeout use linear delay plus jitter. Sequelize also has per-query retries. The app inherits database isolation. The audit server used InnoDB REPEATABLE-READ. A locking read serializes contenders for one flight. It cannot decide whether two callers represent one purchase.
- **Holds.** Create normally confirms immediately or reserves PENDING with a default ten-minute deadline. Confirmation locks the booking and keeps the existing debit. Late confirmation locks the flight, restores seats, commits EXPIRED and only then returns an error. Cancellation locks booking then flight and restores once for tested states. The admin sweep enumerates due holds and rechecks each under lock. Nothing schedules it. No payment is verified.
- **Operations.** /health/live checks the process. /health and /health/ready call authenticate on Sequelize. Readiness includes pool counts. Winston emits JSON in production and text locally. Production requires several environment variables. The MySQL and JWT fallbacks in development, fixed seed credentials and full URL logging are unsafe for shared use.

## Migrated data model

```mermaid
erDiagram
    Cities ||--o{ Airports : cityId
    Airports ||--o{ Flights : departureCode
    Airports ||--o{ Flights : arrivalCode
    Airplanes ||--o{ Flights : airplaneId
    Airplanes ||--o{ Seats : layout
    Flights ||--o{ Bookings : flightId
    Users ||--o{ Bookings : userId
    Users o|--o{ IdempotencyKeys : userId
    Bookings o|--o{ IdempotencyKeys : bookingId
```

Twelve migrations create eight domain tables, associations, indexes and the EXPIRED enum change. Flights reference Airports.code via departureAirportId and arrivalAirportId. Explicit join conditions handle the mismatch with default ORM primary-key associations. Seats describe airplane layouts and classes without a passenger or booking allocation. Flights.price and Bookings.totalCost are integers. The booking stores price times quantity without currency or defined minor units.

Flights has route, departure time and price indexes. Bookings has user, flight, status, status/expiry and **non-unique** idempotencyKey indexes. IdempotencyKeys.key is globally unique. Its nullable user and booking links use SET NULL. Several parent deletes cascade through flights to bookings. No SQL CHECK enforces nonnegative remaining seats or a capacity ceiling. See [the audit](../phase-0.md) before relying on these relationships.
