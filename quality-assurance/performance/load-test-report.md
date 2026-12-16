# Load test report

Date: 2026-12-15.

## Set-up

| Item | Value |
|---|---|
| API | Release build, `ASPNETCORE_ENVIRONMENT=Production`, Kestrel on http://localhost:5310 (no IIS) |
| Database | `ISTAgilePortal_Perf` (synthetic, disposable): 208 people, 312 projects, **10,000 tasks**, 30,000 timeline entries, 10,000 notifications |
| Machine | One laptop for everything: Intel i5-10300H (4 cores / 8 threads), 15.8 GB RAM, SQL Server 2025 Express, the load generator, plus the developer's IDE and dev servers (16–24% CPU when idle) |
| Load generator | `performance/load/load-test.mjs` (Node 24, no dependencies). The brief named k6/JMeter; neither is installed, and this script does the same staged virtual-user model |
| Monitor | `performance/load/monitor.ps1`: API, SQL Server and generator CPU (share of all 8 threads), API memory and threads |
| Request timeout | 30 s (a request still unanswered after 30 s counts as an error) |

**Virtual user:** signs in once, then loops: `GET /api/data` (the whole portal load, what the browser does on opening and every 60 s), `GET /api/session`, a comment on one of their tasks (20% of loops), marking notifications read (15%), with 1 s think time between requests. 5% of virtual users are Managers (`/api/data` = all 10,000 tasks, 16.8 MB), the rest engineers and Tech Support (~270–330 tasks, 0.5–0.7 MB). Each stage holds its user count for 60 s: 10, 50, 100, 250.

> 1 s think time is far heavier than real use: a person opens the portal and then reloads data every 60 s. 100 virtual users here is roughly the load of several hundred real people. IST's portal has a few dozen users.

## Results

Three runs on the same data and machine:

- **Baseline:** the code as it was.
- **Opt 1:** a task's timeline and files filtered by a subquery instead of a list of every visible task id.
- **Opt 2:** Opt 1, plus the visible tasks computed as a UNION instead of an `OR`.

The changes are described in `api-performance-report.md` and `database-performance-report.md`.

### All requests

| Users | Baseline rps / p95 / errors | Opt 1 rps / p95 / errors | **Opt 2 rps / p95 / errors** |
|---|---|---|---|
| 10 | 4.9 / 2.3 s / 0% | 5.7 / 1.3 s / 0% | **7.0 / 0.51 s / 0%** |
| 50 | 5.8 / 19.9 s / 1.4% | 10.0 / 10.8 s / 0% | **18.4 / 4.1 s / 0%** |
| 100 | 5.4 / 30 s / 29.2% | 5.9 / 30 s / 10.5% | **17.4 / 11.1 s / 0%** |
| 250 | 9.0 / 30 s / 58.5% | 7.6 / 30 s / 70.9% | **12.6 / 30 s / 32.3%** |

### `GET /api/data` (portal load)

| Users | Baseline p50 / p95 / timeouts | Opt 2 p50 / p95 / timeouts |
|---|---|---|
| 10 | 1.5 s / 4.1 s / 0 of 121 | **0.36 s / 0.90 s / 0 of 174** |
| 50 | 12.0 s / 23.6 s / 5 of 149 | **2.8 s / 4.9 s / 0 of 479** |
| 100 | 30 s / 30 s / 95 of 139 | **9.1 s / 12.2 s / 0 of 437** |
| 250 | 30 s / 30 s / 317 of 318 | 30 s / 30 s / 244 of 329 |

### Other endpoints (Opt 2)

| Endpoint | 10 users p50 | 50 users p50 | 100 users p50 |
|---|---|---|---|
| `GET /api/session` | 4 ms | 70 ms | 0.5 s |
| `POST /api/notifications/read` | 4 ms | 45 ms | 0.4 s |
| `POST /api/tasks/{id}/comments` | 0.3 s | 0.3 s | 2.8 s |
| `POST /api/session` (sign in) | 0.93 s | 4.1 s | 5.2 s |

### Resources (average / peak, share of the whole machine)

| Run | API CPU | SQL Server CPU | Generator CPU | Machine CPU | API memory |
|---|---|---|---|---|---|
| Baseline | 17% / 74% | not captured¹ | not captured¹ | 27% / 80% | 892 / 1,476 MB |
| Opt 1 | 16% / 84% | **53% / 93%** | 1% / 9% | 76% / 100% | 604 / 1,370 MB |
| Opt 2 | 25% / 98% | 35% / 76% | 2% / 19% | 71% / 100% | 591 / 1,403 MB |

¹ The first monitor version couldn't read SQL Server's CPU (it runs as a service account) or find the generator; fixed before the Opt 1 run (it now uses performance counters). Raw CSVs in `results/`.

## Analysis

- **Baseline bottleneck: SQL Server.** In Opt 1, SQL Server used up to 93% of the machine while the API waited, and throughput stayed at ~6–10 rps. Query Store showed why. The query building each non-manager's visible tasks checked `TaskAssignees` once per task in the database (11,400 reads, ~125 ms, run 2–3 times per `/api/data`). Before Opt 1, the Manager's timeline query also sent every visible task id as a parameter list (1.9 s, 121,000 reads).
- **After Opt 2**, SQL Server's share fell (35% average) and the API does more work per second: throughput is 3× the baseline at 50–100 users, with no errors up to 100 users.
- **250 users**: the machine is at 100% CPU. Two costs dominate there, neither of them a defect:
  - The Managers' 16.8 MB `/api/data` (10,000 tasks serialised to JSON) is the largest single cost.
  - 250 sign-ins at once are 250 × ~0.4 s of PBKDF2 CPU (600,000 rounds, deliberate). Sign-in p50 is 18 s there. In real use people stay signed in for days, so sign-in storms don't happen.

  The remaining fix is architectural (send Managers a page of tasks rather than all 10,000), proposed in `recommendations/optimization-recommendations.md`, not made.
- **Memory:** the API's working set peaks at ~1.4 GB, mostly the Managers' 16.8 MB responses being built concurrently. It drops back when the load stops (no growth across runs; see the soak test).

## Capacity statement (for this laptop; a server will differ)

| Concurrent active users (1 s think time) | Result |
|---|---|
| up to 50 | All requests answered; portal load p95 under 5 s |
| 100 | All answered; portal load p95 12 s |
| 250 | Saturated: a third of requests time out (30 s) |

The real portal's few dozen users, reloading every 60 s, are well inside the first row. No target response times were given in the brief, so none are claimed as "met".

## Limitations

- The API, SQL Server and the load generator share one laptop, so the numbers are lower than a dedicated server would give, and the generator's own CPU (up to 19%) competes with them.
- No IIS: Kestrel was hit directly, so IIS compression and its request queue aren't included.
- The mix is read-heavy (as the app is). Workflow changes (approve, start, hold) were exercised by the integration tests and the concurrency test, not under this load.
- 500 and 1,000 users weren't run. At 250 the machine was already saturated, and more would only measure the queue length of an overloaded laptop (the brief asks to avoid denial-of-service testing).
