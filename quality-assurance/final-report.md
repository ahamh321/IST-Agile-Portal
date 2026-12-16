# Security and performance audit: final report

**IST Agile Portal** (Angular 22 frontend, ASP.NET Core 10 API, SQL Server 2025 Express). Audit date: 2026-12-15. Environment: the development PC with synthetic data in a disposable database. **The published site and the real database were not touched.**

## Executive summary

- **Security.** No critical vulnerability was found.
  - **One High finding is open and needs a decision:** every new account starts with the same configured password, so whoever signs in first with an unused e-mail takes the account (V-01). The fix is designed (`recommendations/remaining-issues.md` §1) but changes how accounts are handed out, so it wasn't made without approval.
  - **Fixed:** two Medium and three Low findings, each with a regression test and a successful retest:
    - per-IP sign-in rate limiting;
    - a race that answered 500;
    - demo routes parsing anonymous bodies;
    - missing headers on errors;
    - the `Server` header.
  - The black-box probe now passes 51 of 52 checks. The one remaining fail is the plain-HTTP test set-up.
- **Performance.** SQL Server was the first bottleneck. Two query rewrites, with no schema change and identical results, gave:
  - the Manager's portal load 37% faster (2.7 → 1.7 s at 10,000 tasks);
  - 3.2× the throughput at 50 users;
  - **0% errors at 100 concurrent very active users** (29% before).

  The system is stable under a 10-minute soak and a sudden spike. The next limit is by design: `/api/data` sends everything a person can see, and the task list renders every row. At 10,000 tasks a Manager receives 16.9 MB and the list holds 130,000 DOM nodes; at 100,000 tasks the browser needs 69 s. That's far beyond the portal's current size. Compression, paging and a virtualised list are recommended before the data grows into the tens of thousands.
- **Quality.**
  - 77/77 backend and 526/526 frontend tests pass.
  - A new 18-step browser journey on the production build passes. It also found a real accessibility bug (the user-menu button had no name on phones), now fixed.

## Before / after

| Area | Metric | Before | After |
|---|---|---|---|
| Security | API probe checks passing | 37 / 47 | **51 / 52** |
| Security | Open High / Medium / Low findings (code) | 1 / 2 / 3 | 1 / 0 / 0 (V-01 awaiting decision) |
| Security | Sign-in attempts refused in a burst of 30 from one IP | 0 | 30 (429) |
| Robustness | 5xx answers under concurrent starts | 7 of 9 | 0 |
| API | Manager `/api/data` (10k tasks, warm) | 2,689 ms | ~1,700 ms |
| API | Engineer `/api/data` (warm) | 541 ms | 339 ms |
| Database | Timeline query (Manager) | 1,859 ms / 121,323 reads | 210 ms / ~1,500 reads |
| Database | Visible-task query (non-manager) | 11,909 reads | 1,503 reads |
| Load | Throughput at 50 users | 5.8 rps | 18.4 rps |
| Load | `/api/data` p95 at 50 users | 23.6 s | 4.9 s |
| Load | Errors at 100 / 250 users | 29.2% / 58.5% | **0%** / 32.3% |
| Accessibility | Phone user-menu button has a name | no | yes |
| Tests | Backend / frontend / E2E | 68 / 526 / — | 77 / 526 / 18 |

## What was changed

All changes are small and within the existing architecture. No business rule, permission or check was removed, and no dependency was added to the app (the test tools live in `quality-assurance/e2e/`). There was no schema change.

- **Backend, `Program.cs`:** rate limiter, body limit, header handling, demo-route gate.
- **Backend, `SessionController.cs`:** `[EnableRateLimiting]`.
- **Backend, `ApiException.cs`:** duplicate key → 409 `stale-data`.
- **Backend, `DataController.cs`, `DataScope.cs`:** subquery filters and `RelatedTaskIds()` (UNION).
- **Frontend, `user-menu.html`:** `aria-label`.
- **Tests:** `SecurityTests` (8 new) and a concurrency regression test; the test factory raises the sign-in limit.
- **`CLAUDE.md`:** the new security behaviour, the query rule, the audit tooling.

## Decisions needed from the owner

| # | Item | Effort | Why it wasn't done |
|---|---|---|---|
| 1 | **V-01:** one-time random password for new accounts; reset accounts still on the starting password before go-live | ~½ day | Changes how accounts are handed out |
| 2 | Database backups on the server (D-03) and a low-privilege database login (D-01) | ~1 h each | Server configuration |
| 3 | Response compression for `/api/data` (~20× smaller) | < 1 h | IIS / server CPU trade-off |
| 4 | Paging the timeline and old Done tasks; paginated or virtual task list | days | Changes the API contract and list behaviour |
| 5 | Sidebar footer note contrast (`text-slate-400` → `text-slate-500`) | minutes | Visual change |
| 6 | `npm audit fix` for `css-what` (build tooling only) | minutes | Dependency change, to review |

## Limitations (read before relying on the numbers)

- **Environment:** one laptop ran the API, SQL Server, the load generator and an IDE together, so absolute numbers are lower than a server would give. The comparisons between builds are fair (same machine, same data).
- **Not run:**
  - 500 and 1,000 users: the laptop saturated at 250 (denial-of-service territory);
  - hour-long soak tests;
  - the production server's IIS, TLS and SQL Server configuration;
  - real phones; Firefox and Safari;
  - a human penetration test.
- **Tool substitutions:**

  | Asked for | Used instead |
  |---|---|
  | k6 / JMeter | A Node load generator |
  | OWASP ZAP | A scripted 52-check probe |
  | Gitleaks | A regex secrets scan |
  | SonarQube / Snyk | .NET analyzers and `npm audit` |

- **First runs that measured the wrong thing:** the first Lighthouse attempt measured the sign-in page instead of the signed-in pages, and the first monitor version couldn't read SQL Server's CPU. Both were noticed, fixed and re-run. The invalid numbers aren't used.
- This audit reduces risk; it doesn't prove the application secure.

## Reports

- **Security:**
  - [`security/security-audit-report.md`](security/security-audit-report.md)
  - [`security/vulnerabilities.md`](security/vulnerabilities.md)
  - [`security/authentication-report.md`](security/authentication-report.md)
  - [`security/authorization-report.md`](security/authorization-report.md)
  - [`security/api-security-report.md`](security/api-security-report.md)
  - [`security/database-security-report.md`](security/database-security-report.md)
  - [`security/dependency-scan-report.md`](security/dependency-scan-report.md)
- **Performance:**
  - [`performance/performance-audit-report.md`](performance/performance-audit-report.md)
  - [`performance/load-test-report.md`](performance/load-test-report.md)
  - [`performance/stress-test-report.md`](performance/stress-test-report.md)
  - [`performance/spike-test-report.md`](performance/spike-test-report.md)
  - [`performance/soak-test-report.md`](performance/soak-test-report.md)
  - [`performance/api-performance-report.md`](performance/api-performance-report.md)
  - [`performance/database-performance-report.md`](performance/database-performance-report.md)
  - [`performance/frontend-performance-report.md`](performance/frontend-performance-report.md)
- **Functional:**
  - [`functional/functional-test-report.md`](functional/functional-test-report.md)
  - [`functional/integration-test-report.md`](functional/integration-test-report.md)
  - [`functional/e2e-test-report.md`](functional/e2e-test-report.md)
  - [`functional/regression-test-report.md`](functional/regression-test-report.md)
- **Recommendations:**
  - [`recommendations/optimization-recommendations.md`](recommendations/optimization-recommendations.md)
  - [`recommendations/remaining-issues.md`](recommendations/remaining-issues.md)
