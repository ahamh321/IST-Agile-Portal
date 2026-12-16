# Optimisation recommendations

Not implemented: each one changes the API contract, the frontend's data model or the server configuration, so it needs the owner's decision. They're ordered by benefit for cost. The optimisations already made are in `performance/api-performance-report.md`.

## 1. Response compression (small change, large gain on the network)

A Manager's `/api/data` is 16.8 MB of JSON at 10,000 tasks. Enable compression for `application/json`:

- **IIS:** install "Dynamic Content Compression" and add `application/json` to `<dynamicTypes>`;
- **or the API:** `builder.Services.AddResponseCompression(o => o.EnableForHttps = true)` + `app.UseResponseCompression()`.

`EnableForHttps` is safe here: no secrets are reflected next to attacker-controlled text in one response (the BREACH condition). The trade-off is CPU per response on the server. See `performance/api-performance-report.md` for the measured compression ratio.

## 2. Don't send the whole timeline with every portal load (medium change)

`/api/data` sends every visible task's timeline (30,000 entries at 10,000 tasks). Most screens need only the latest entry per task ("last activity") and open counts.

- Send `lastActivityAt` per task instead, and load a task's timeline when its page or popup opens (`GET /api/tasks/{id}/activity`).
- **Affects:** `TaskStore`, the task page, the Excel export (which would fetch the timeline when exporting), the mock API.

## 3. Leave out old Done tasks by default (medium change)

Done tasks are hidden from the lists unless "Show done tasks" is on, but they're always sent. Send open tasks plus those done in the last N days, and fetch older ones when the filter asks for them. Combined with item 2, a Manager's payload stays roughly constant as history grows.

## 4. Task list rendering at large sizes (frontend)

The list renders every matching task (table and phone cards both in the DOM). See `performance/frontend-performance-report.md` for the measured time and DOM size. If it becomes slow, use pagination (50 per page) or the Angular CDK virtual scroll for the table.

## 5. Indexes

After Opt 2 the missing-index DMVs suggest only narrow variations on `Tasks(DeletedAt)`, with small impact. With the UNION they're not needed. Re-check `sys.dm_db_missing_index_details` after a few months of real use. Query Store is already a cheap way to see which queries matter: turn it on in production (`ALTER DATABASE ISTAgilePortal SET QUERY_STORE = ON`).

## 6. Sign-in CPU

Each sign-in costs ~0.4 s of CPU (PBKDF2, 600,000 rounds, the OWASP 2023 recommendation). Keep it: it protects the password hashes if the database leaks. With the 8-hour idle / 7-day sessions, people rarely sign in. The per-IP rate limit (added) bounds the CPU an attacker can consume.

## 7. Server sizing

The laptop (4 cores) served 100 very active users without errors while also running SQL Server, the load generator and an IDE. A server with 4+ dedicated cores and 8 GB RAM for the API and SQL Server Express (which uses at most 4 cores and 1.4 GB buffer pool) is ample for IST's portal. SQL Server Express also caps each database at 10 GB; the growth test in `database-performance-report.md` shows how far that is.
