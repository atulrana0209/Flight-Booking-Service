# Current state

**Phase 1A VERIFIED · stopped for external review.** Branch work at a64e087. Phase 0 documentation preserved. All changes remain uncommitted. [Roadmap](ROADMAP.md) · [Phase 0 audit](docs/phase-0.md) · [Phase 1A safety and verification](docs/testing/isolation.md)

- **C2 corrected for project test paths.** Shared explicit configuration, live schema checks, transactional cleanup and a scoped disposable account. Use npm run test:isolated from a clean checkout without DB_NAME. Do not use the old cloud test command.
- **Final local results.** Two runs each passed all 44 existing and 23 new tests with no failures or skips. The simulated development sentinel survived. Local development startup and shutdown passed. The CI workflow ran locally. Remote Actions remains unverified.
- **Open critical issues.** C1 public role assignment and C3 duplicate bookings after a slow retry remain unresolved. Keep the service private. Other Phase 0 findings, including non-repeatable development seeds and dependency advisories, remain open.
- **Pending external check.** The Phase 0 API image build was blocked by HTTP 403 on Alpine indexes. The MySQL test container works independently.
- **NOT STARTED** · Phase 1B and later work. Recommend server-controlled signup roles after review. No manual intervention required for Phase 1A.
