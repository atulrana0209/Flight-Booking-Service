# Changelog

## Unreleased · Phase 1A

- Test connections now require explicit dedicated settings. Conflicting DB_NAME values, unavailable connections and incorrect active schemas stop test writes.
- Verify and delete in one transaction. Local and CI runs can provision disposable MySQL with npm run test:isolated.
- Added 23 regression tests. See [setup and verification](docs/testing/isolation.md). No business, schema or dependency changes.

## Unreleased · Phase 0

- Recorded the [audit and critical findings](docs/phase-0.md), current architecture, isolated test results, benchmark methodology and learning exercises at a64e087.
- Added safe testing guidance and corrected README claims about automatic expiry, retry guarantees and benchmark interpretation.
- No runtime, schema, test or dependency changes.
