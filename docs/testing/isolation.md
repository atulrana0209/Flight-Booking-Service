# Phase 1A · Safe MySQL tests

## Run locally or in CI

Use a clean checkout with Bash, OpenSSL, Docker, Node and npm. Leave DB_NAME unset in the shell and .env. Existing development .env files can supply DB_NAME even after a shell unset. Keep those files private and use a clean copy of the source for tests. Never point the suite at existing data.

```bash
npm ci
npm run test:isolated
```

[scripts/test-isolated.sh](../../scripts/test-isolated.sh) starts mysql:8.0 with a random loopback port, fresh passwords, a disposable JWT secret and no mounted data directory. The official image grants the test user rights only on flightstest. DDL rights are needed for migrations. The script waits for a successful TCP query, runs migrations and seeds once, then runs Jest. The exit trap stops the auto-removed container on success or failure. Do not use Docker Compose's persistent development service or the previous cloud test command.

For manual use on a separately provisioned **disposable** server, export these variables before running the commands below.

| Variable | Required value |
|---|---|
| NODE_ENV | test |
| DB_TEST_NAME | Dedicated database, 1–64 ASCII letters, digits or underscores. Development, production defaults and system schemas are denied. |
| DB_TEST_HOST, DB_TEST_PORT | Explicit host and TCP port from 1 to 65535 |
| DB_TEST_USER, DB_TEST_PASSWORD | Dedicated non-root account and its private password. Limit grants to the disposable schema. |
| DB_NAME | Must be absent, even if equal to DB_TEST_NAME |
| JWT_SECRET | Use a fresh local value for tests. The isolated script generates one. |

```bash
npm run db:migrate:test
npm run db:seed:test  # optional, once on a fresh schema
npm test
```

The suite clears all eight domain tables. Seeds are unnecessary for most tests and are not repeatable. Never undo seeds on user data. Use only one Jest process per test schema, including watch mode.

## How C2 happened and what changed

1. Sequelize CLI read DB_TEST_NAME. The ORM then reapplied DB_NAME from the process or dotenv. Jest forced test mode and authenticated, which only proved a server accepted the connection. The direct helper skipped even that check. CI supplied equal names and root credentials, masking the mismatch.
2. [config.js](../../src/config/config.js) now resolves the test configuration lazily. [models/index.js](../../src/models/index.js) and the CLI use that same object shape. No second environment override or fallback to config.json can hide a validation error. The test CLI scripts explicitly select test. The project .sequelizerc also selects test in a test process and rejects conflicting environment, config and URL options.
3. [testDatabaseConfig](../../src/config/test-database.js) rejects missing or conflicting values before opening a connection. It requires separate test settings even when development defaults are present. The CLI can select test explicitly without NODE_ENV. Jest normally supplies test when NODE_ENV is absent and refuses a different value. Direct helpers require test mode.
4. verifyTestConnection checks SELECT DATABASE() on each new mysql2 connection before the CLI or ORM can use it. On failure the connection is discarded. Jest setup calls verifyTestDatabase before tests. assertTestTarget rejects changes to the initialized database, host, port, username or password. Fixture helpers call this guard directly.
5. [cleanDatabase](../../tests/helpers/test-helpers.js) checks the target before starting a managed transaction. It repeats the live schema check inside that transaction and passes the same transaction to every delete in foreign-key order. An unknown identity prevents deletion. A failure during deletion rolls back earlier deletes. Teardown closes the pool.

**Limits.** A matching schema name cannot prove a server is disposable. A manual operator could still supply a shared server, an unlisted schema and an overprivileged account. Prefer the generated server. These checks cover project entry points. Arbitrary SQL, replacing the CLI configuration, non-test seed/benchmark commands and manual administration remain outside them. No new protection applies to normal development seed undo.

## Verification evidence

On Node 20.20.2, npm 10.9.11 and MySQL 8.0.46, the following [regressions](../../tests/test-database.test.js) and existing tests passed.

| Command | Result | Jest time |
|---|---|---:|
| npm test -- --runTestsByPath tests/test-database.test.js | 23/23 new safety checks | 2.265 s |
| npm test -- --json --outputFile=/tmp/flight-1a/verified.json | 44 original + 23 new, 10 suites, none failed or skipped | 19.995 s |
| npm ci followed by npm run test:isolated on a clean source copy | 12 migrations, 3 seeders, 67/67, 10 suites, none failed or skipped | 18.776 s |

The 100-user test passed in 4.399 s in the JSON run. It asserts 20 successful purchases, 80 rejected attempts, 20 persisted confirmations and zero remaining. The separate development smoke used a read-only user on simulateddev, no test settings, node src/index.js, HTTP live and ready probes and SIGTERM. Both probes succeeded and the process exited cleanly.

**Sentinel reproduction.** In an audit-only copy of the runner, immediately after the readiness check, use this function and SQL on its fresh container. Keep the generated root credential inside the container. Repeat the SELECT after npm test, before the exit trap. No existing MySQL instance is needed.

```bash
admin_sql() {
  docker exec -i "$cid" sh -c 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot -N'
}
admin_sql <<'SQL'
CREATE DATABASE simulateddev;
CREATE TABLE simulateddev.Users(id INT PRIMARY KEY, note VARCHAR(30));
INSERT INTO simulateddev.Users VALUES(42, 'unchanged');
SHOW GRANTS FOR 'flighttests'@'%';
SELECT * FROM simulateddev.Users;
SQL
```

Observed 42 / unchanged before and after testing. SHOW GRANTS returned global USAGE and privileges on flightstest only. A migration repeat found no pending work. CLI migration status without --env under NODE_ENV=test selected test. Real commands rejected conflicting and identical DB_NAME, missing DB_TEST_NAME, development-mode Jest, a config override and a conflicting seed environment. Mocked identity mismatch and query failure each produced one read and zero deletes. An injected final-delete failure preserved a city row, then normal cleanup removed it. Remote GitHub Actions and the API image build were not run in this phase.

## Interview practice

1. **Why isolate tests?** A fixture reset must be free to remove all rows without touching someone else's data. A fresh server also prevents cross-run state.
2. **Why is NODE_ENV insufficient?** It chooses a configuration branch. Environment variables can still point a client at the wrong schema. SELECT DATABASE() identifies the active session.
3. **Why share CLI and ORM configuration?** Migrations create tables on one target. If Sequelize initializes elsewhere, tests can fail or successfully delete unrelated rows.
4. **What is the difference between failing fast and failing safe?** Missing settings stop startup immediately. A failed verification later still prevents deletes. The regression tests check both boundaries.
5. **Why check inside the transaction if grants are restricted?** Grants limit damage. The transaction pins the verified session and rolls back partial cleanup. A separate pool query could check a different session.

**Exercise.** In the mock mismatch test, change the mocked row to a null dbName. Run the focused suite on disposable MySQL. Explain why the destroy spy must still have zero calls.
