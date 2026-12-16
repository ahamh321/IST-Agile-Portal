# Database performance report

Date: 2026-12-15. SQL Server 2025 Express on the development PC. Database: `ISTAgilePortal_Perf` (synthetic, disposable, recreated by `deploy.ps1 -Database ISTAgilePortal_Perf -Recreate` + `generate-synthetic-data.sql`), with Query Store on.

## Data volumes tested

| Tasks | Timeline entries | Notifications | People / projects | Data + indexes | Generation time |
|---|---|---|---|---|---|
| 10,000 | 30,224 | 11,292 | 211 / 315 | 32 MB | — |
| 50,000 | 150,000 | 10,000 | 208 / 312 | 97 MB | 46 s |
| 100,000 | 300,000 | 10,000 | 208 / 312 | 184 MB | 52 s |

Storage grows ~1.8 KB per task with its timeline. **SQL Server Express's 10 GB database cap is about 5 million tasks away.** Realistic use (a few thousand tasks a year, plus attachments up to 1 MB each) won't reach it for many years. Attachments will dominate size long before tasks do.

## Query analysis (Query Store, execution plans, `STATISTICS IO`)

### Found and fixed

| Query | Before | After | Change |
|---|---|---|---|
| Timeline entries of the visible tasks (Manager, 10k tasks) | 1,859 ms, 121,323 reads: the ids sent as one `OPENJSON` parameter, a poor estimate | 210 ms, ~1,500 reads | Filter by a subquery of the visible tasks |
| A non-manager's visible tasks (`… OR EXISTS (TaskAssignees …) OR …`) | 11,909 reads (5,667 seeks into `TaskAssignees`, one per task in the database), ~125 ms, run 2–3× per portal load | 1,503 reads, ~25–60 ms | UNION of three index seeks (`DataScope.RelatedTaskIds()`); identical rows (checksum) |

An index-only alternative was also tried on the test database: `CreatedById` included in `IX_Tasks_ProjectId`. It didn't help, because the cost was the per-row `TaskAssignees` probe, not `Tasks`, so it was reverted. **No schema change was needed.**

### Remaining cost by size (single request, warm)

| Tasks | Manager: `/api/data` / payload / heaviest query | Engineer: `/api/data` / payload |
|---|---|---|
| 10,000 | 1.7 s / 16.9 MB / timeline 210 ms | 0.34 s / 0.47 MB |
| 50,000 | 8.1 s / 83.5 MB / timeline 848 ms, tasks 638 ms (162,100 reads) | 1.3 s / 2.25 MB |
| 100,000 | 16.2 s / 166.7 MB | 2.5 s / 4.47 MB |

Everything grows **linearly** with the number of visible tasks. Nothing degrades worse than linearly, and there are no plan regressions.

- **Managers:** most of the time is serialising and sending the JSON, not SQL (SQL is ~1.5 s of the 8.1 s at 50,000).
- **Non-managers** scale with their own tasks, not the company's (an engineer with 2,666 visible tasks: 2.5 s).

The remedy is in the API's design: page or lazy-load the timeline and old Done tasks (`recommendations/optimization-recommendations.md`, items 2–3).

### Indexes

- **Missing-index DMVs** after the fixes: only small variations on `Tasks(DeletedAt)`; the largest, at 44% estimated impact, covers a query that no longer runs. None recommended.
- **Index usage:**
  - The clustered keys and the filtered `IX_Tasks_ProjectId`/`IX_Tasks_CreatedById` are used.
  - 26 non-clustered indexes had no reads during the test. They serve rules the synthetic workload doesn't exercise (sprints, requirements, SOPs, follow-ups).
  - Drop none without production usage data.
- **Many small `PK` scans** of `RolePermissions`, `Permissions` and `UserPermissionOverrides` (~10,000 each): every request reads the signed-in person's permissions afresh (by design, so a permission change applies at once). They're tiny tables, cached in memory.

## Waits, locking and concurrency

- **Isolation:** `READ_COMMITTED_SNAPSHOT` is **on**, so the readers (`/api/data`, the heaviest traffic) never block writers or each other.
- **Server-wide wait statistics** since start-up:
  - **`SOS_SCHEDULER_YIELD`** (CPU pressure: the laptop was saturated during the load tests);
  - **`RESOURCE_SEMAPHORE`** and **`RESOURCE_SEMAPHORE_QUERY_COMPILE`** (queries waiting for memory grants, average ~2.5 s during the heavy runs). Express caps the buffer pool at ~1.4 GB, and the Managers' large result sets need big grants;
  - **`ASYNC_NETWORK_IO`** (SQL Server waiting for the API to read large result sets).

  No lock waits (`LCK_M_*`) among the top waits.
- **Deadlocks:** 0 in the `system_health` session during the concurrency test (25 parallel comments, 20 parallel edits, parallel starts of one person's tasks).
- **Concurrency rules held by the database itself** (`UX_PeopleInProgress`, row versions for `stale-data`). One API defect, races answering 500, was fixed (see `stress-test-report.md`).

## Connection pool

- Default ADO.NET pool (max 100 per connection string).
- **Exhaustion:** none observed. At 250 concurrent virtual users the API used 38–54 threads, and no request failed with a pool timeout. Timeouts there were client-side, caused by CPU saturation.
- **Lifetime:** EF Core contexts are scoped per request and release their connection at the end of it.

## Integrity

- 77 foreign keys and 53 CHECK constraints.
- Unique indexes on names and e-mails.
- Indexed view for one task in progress per person; one active sprint; one daily update per person or team and day.
- Every check was kept; none was disabled for the tests.
- `DBCC CHECKDB` wasn't part of the load tests. The checksum page verification is on.

## Recommendations (not done: server or design decisions)

1. Turn on Query Store in production (`ALTER DATABASE ISTAgilePortal SET QUERY_STORE = ON`), so slow queries can be seen with real data.
2. Plan the `/api/data` paging (items 2–3 of the optimisation recommendations) before the task count reaches tens of thousands; until then, the current design is fine.
3. Schedule backups (see `security/database-security-report.md`).
4. Clean up `LoginAttempts` and expired `UserSessions` periodically.
