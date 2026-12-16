# Stress test report

Date: 2026-12-15. Same set-up as `load-test-report.md`.

## Method

The stress point was found by the stepped load test (10 → 50 → 100 → 250 virtual users, 60 s each, 1 s think time) on each build. 500 and 1,000 users were not run: the machine was saturated at 250, and going further would only measure an overloaded laptop's queue (the brief asks to avoid denial-of-service testing). The concurrency test (`performance/load/concurrency-test.mjs`) stresses the data rules instead of the volume.

## Breaking point

| Build | Highest stage with 0 errors | First stage with errors | Errors there |
|---|---|---|---|
| Baseline | 10 users | 50 users | 1.4% (timeouts on `/api/data`), 29% at 100, 58% at 250 |
| Opt 1 (timeline by subquery) | 50 users | 100 users | 10.5%, 71% at 250 |
| **Opt 2 (+ UNION for visible tasks)** | **100 users** | 250 users | 32.3% |

The errors are all client timeouts (30 s), never wrong answers or server errors (no 5xx in any run).

## What gives way first

1. **Baseline: SQL Server CPU** (up to 93% of the machine). The visible-task query checked `TaskAssignees` once per task in the database, and a Manager's timeline query sent 10,000 ids as parameters. Both fixed.
2. **After the fixes: total CPU of the laptop** (100% at 250 users), split between:
   - the API, serialising the Managers' 16.8 MB `/api/data` (10,000 tasks) responses;
   - SQL Server;
   - PBKDF2 sign-ins (~0.4 s CPU each, by design, against password cracking).
3. Memory was never the limit: the API peaked at 1.4 GB and released it afterwards; SQL Server stayed at ~740 MB.

## Concurrency and data integrity under stress

`performance/load/concurrency-test.mjs` (results `results/concurrency-before-fix.json`, `results/concurrency-after-fix.json`):

| Scenario | Before the fix | After the fix |
|---|---|---|
| A. One engineer confirms 5 tasks at the same moment | Database rule held (1 in progress), but **4 answers were 500 server-error** | 1 × 200, 4 × 409 `stale-data`; 1 in progress |
| B. A Manager resumes 4 on-hold tasks of one engineer at once | 1 in progress, **3 × 500** | 1 × 200, 3 × 409; 1 in progress |
| C. 25 comments on one task at once | 25 × 200, 25 stored | same |
| D. 20 edits of one task by two Managers at once | 1 × 200, 19 × 409 `stale-data`; one complete title kept | same (2 × 200: two edits ran one after the other) |
| Deadlocks (SQL Server `system_health`) | 0 | 0 |

**Bug found and fixed:** two requests could pass the "already has a task in progress" check together. The database's unique index `UX_PeopleInProgress` then stopped the second, which is correct, but the API answered 500 instead of the documented `stale-data` (409). `ApiErrorMiddleware` now turns SQL Server duplicate-key errors (2601, 2627) from a save into 409 `stale-data`, the same answer as other conflicting changes. The transaction rolls back as before. Regression test: `SharedTaskTests.Simultaneous_starts_for_one_person_are_refused_cleanly_not_with_a_server_error` (failed before the fix with 500, passes after).

## Conclusion

On this laptop the API serves 100 very active concurrent users (one request a second each) without errors. It breaks gracefully (slow answers, timeouts, then recovery) rather than with wrong data. The database's own constraints kept every rule under concurrent writes.
