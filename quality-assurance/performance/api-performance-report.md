# API performance report

Date: 2026-12-15. Production-mode Release build on the 10,000-task synthetic database (`ISTAgilePortal_Perf`), one request at a time (warm = median of 5 repeats after the first). Script: a sign-in followed by six `GET /api/data`.

## Single-request times

| Account (synthetic) | Data received | Baseline first / warm | Opt 1 warm | **Opt 2 warm** | Change |
|---|---|---|---|---|---|
| Manager (sees all) | 10,000 tasks, 16.85 MB | 3,950 / **2,689 ms** | 1,707 ms | **1,663–1,737 ms** | **−37%** |
| Tech Support (user20) | 334 tasks, 0.69 MB | — / 549 ms | 507 ms | **421 ms** | −23% |
| Engineer (user120) | 266 tasks, 0.47 MB | — / 541 ms | 491 ms | **339 ms** | −37% |
| Sign-in (any) | — | 410–425 ms | — | 410–530 ms | unchanged (PBKDF2, 600,000 rounds: deliberate) |

Under load the gain is larger (see `load-test-report.md`): `/api/data` p95 at 50 users went from 23.6 s to 4.9 s, because the database stopped being the bottleneck.

## What was changed (backend only, no change in behaviour or API contract)

### Opt 1: a task's timeline and files by subquery, not by id list

`GET /api/data` loaded the visible tasks and then asked for their timeline entries and attachments with `WHERE TaskId IN (@ids)`. EF Core 10 sends a large list as one JSON parameter (`OPENJSON`), so SQL Server couldn't estimate it.

- **Cost:** for a Manager (10,000 ids), 1,859 ms and 121,323 logical reads per call (Query Store).
- **Change:** now `WHERE TaskId IN (SELECT Id FROM <the visible-task query>)`. The activity query also uses split queries, and attachments are grouped with a lookup instead of a search per task.
- **Result:** 210 ms, about 1,500 reads.
- **Where:** `DataController.cs` (`visibleIds`), `Security/DataScope.cs`.

### Opt 2: the visible tasks as a UNION, not an OR

A non-manager sees the tasks they're on, the tasks they created and their projects' tasks. Written as one `WHERE … OR EXISTS (assignee) OR …`, SQL Server checked `TaskAssignees` once for every task in the database.

- **Cost:** 5,667 seeks, 11,428 reads, ~125 ms, run 2–3 times per portal load.
- **Change:** `DataScope.RelatedTaskIds()` builds the ids as a UNION of three index seeks (`TaskAssignees.UserId`, `Tasks.CreatedById`, `Tasks.ProjectId`).
- **Result:** 1,503 reads in total (8× fewer), the same rows (verified by checksum: 334 rows identical).
- **Where:** `GET /api/data` and the data scope.
- The rule is written in `CLAUDE.md` so it isn't turned back into an OR.

Both are covered by the existing tests (`DataScopeTests`, the visibility tests in `WorkflowTests`/`SharedTaskTests`): **77/77 pass**. They were also checked on the synthetic data: the same task counts before and after for every account tried (10,000 / 334 / 266).

## Where the remaining time goes (Manager, 1.7 s)

- **SQL:** ~0.4 s in total (the largest is the activity query: 30,000 entries, 210 ms).
- **The rest is building and sending 16.8 MB of JSON:** 10,000 tasks with their people, tags, checklists, links and watchers, plus 30,000 timeline entries.
- That is the design of `/api/data`: the whole portal in one call, which the frontend filters in memory. It's fine for the hundreds of tasks the portal has now, and grows linearly with the number of tasks (see the growth test in `database-performance-report.md`).
- The fix is to page or lazy-load the timeline and old Done tasks. That changes the API contract and the frontend's store, so it's proposed, not made (`recommendations/optimization-recommendations.md`).

## Other endpoints (from the load tests, 10 users)

| Endpoint | p50 | p95 |
|---|---|---|
| `GET /api/session` | 4 ms | 19 ms |
| `POST /api/notifications/read` | 4 ms | 27 ms |
| `POST /api/tasks/{id}/comments` | 0.3 s | 0.36 s |
| `POST /api/session` | 0.83–0.95 s | 1.6 s |

A comment takes 0.3 s because it saves the entry and its notifications in one transaction and returns the changed task.

## Response size and compression

Kestrel was tested without compression. Measured on the Manager's payload: 16.90 MB → **0.74 MB with gzip** (level 4, 73 ms of CPU) and **0.40 MB with Brotli** (quality 4, 64 ms). An engineer's 0.47 MB → 0.02 MB. The synthetic texts are more repetitive than real ones, so expect less on real data (JSON keys and ids still repeat heavily; 8–15× is typical), but the gain is large either way. IIS's dynamic compression for `application/json` (or `app.UseResponseCompression()`) would cut transfer time on the office network a lot. It's not enabled automatically: it costs CPU on the server and changes IIS configuration. Recommendation in `optimization-recommendations.md`.
