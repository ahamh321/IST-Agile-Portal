# Performance audit report

Date: 2026-12-15.

## Set-up

- **Machine:** one laptop for everything (i5-10300H, 4 cores / 8 threads, 15.8 GB RAM), also running the developer's IDE and dev servers.
- **Database:** SQL Server 2025 Express, synthetic database `ISTAgilePortal_Perf` at 10,000, 50,000 and 100,000 tasks.
- **API:** Production-mode Release build on Kestrel.
- **Frontend:** the production build in headless Chrome.
- **Tools:**
  - load: `performance/load/load-test.mjs` (stands in for k6/JMeter, which aren't installed);
  - resources: `monitor.ps1`;
  - concurrency: `concurrency-test.mjs`;
  - SQL Server: Query Store and DMVs;
  - browser: Lighthouse 12.8.2 and Playwright (playwright-core, driving the installed Chrome).

## Tests run

| Test | Report | Result |
|---|---|---|
| Single-request API timings | `api-performance-report.md` | Manager `/api/data` 2.7 s → **1.7 s**; engineer 0.54 s → **0.34 s** |
| Load 10/50/100/250 users × 3 builds | `load-test-report.md` | 0 errors up to **100** users after the fixes (baseline: errors from 50) |
| Stress / breaking point, concurrency | `stress-test-report.md` | Saturation at 250 (CPU). Concurrency bug found and fixed (500 → 409) |
| Spike 10 → 150 → 10 | `spike-test-report.md` | 0 errors; recovered within ~15 s |
| Soak 50 users × 10 min | `soak-test-report.md` | 11,835 requests, 0 errors, flat memory (~500 MB) |
| Database: plans, waits, growth 10k/50k/100k | `database-performance-report.md` | Two query fixes; linear growth; Express cap ~5 M tasks away |
| Frontend: Lighthouse, rendering, memory | `frontend-performance-report.md` | Typical user: score 99 desktop / 83 mobile, LCP 0.9 s. Task list doesn't scale past a few thousand visible tasks |

## Before / after (10,000 tasks)

| Metric | Before | After | Change |
|---|---|---|---|
| Manager `/api/data`, warm | 2,689 ms | 1,663–1,737 ms | −37% |
| Engineer `/api/data`, warm | 541 ms | 339 ms | −37% |
| Timeline query (Manager) | 1,859 ms, 121,323 reads | 210 ms, ~1,500 reads | −89% time |
| Visible-task query (non-manager) | 11,909 reads | 1,503 reads | −87% reads |
| Throughput at 50 users | 5.8 rps | 18.4 rps | 3.2× |
| `/api/data` p95 at 50 users | 23.6 s | 4.9 s | −79% |
| Error rate at 100 users | 29.2% | **0%** | |
| Error rate at 250 users | 58.5% | 32.3% | |
| 5xx under concurrent starts | 7 of 9 racing requests | 0 | |

## Main conclusions

1. **The database was the first bottleneck**, from two query shapes. Both were fixed in the code without schema changes, and verified to return the same data.
2. **The next limit is `/api/data` sending everything** a person can see, including every timeline entry and every Done task. It grows linearly:
   - **API:** a Manager's load is 16.9 MB at 10,000 tasks, 83 MB at 50,000 and 167 MB at 100,000.
   - **Browser:** the task list renders every row, so at 3,000 visible rows it takes 4.4 s and 130,000 DOM nodes; at 30,000 rows, 69 s and 1.3 million nodes.
   - **Today:** fine for the portal's current size (hundreds of tasks).
   - **Recommendations:** compression (easy, ~20× smaller), then paging the timeline and old Done tasks, and paginating or virtualising the task list.
3. **Stable under sustained and sudden load:** no memory growth, no errors, recovery on its own.
4. **Sign-in is deliberately slow** (~0.4 s CPU, PBKDF2 600,000 rounds). It matters only when hundreds of people sign in at the same second.

## Not run, and why

- **500 and 1,000 concurrent users:** the laptop saturated at 250, and more would be a denial-of-service test of the laptop (the brief asks to avoid it). On a dedicated server, rerun `load-test.mjs` with `--stages "500:60,1000:60"`.
- **Soak for hours:** 10 minutes were run, enough for steady state and fast leaks.
- **IIS in front of the API, real network, real phones:** not available.
