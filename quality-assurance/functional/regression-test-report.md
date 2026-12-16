# Regression test report

Date: 2026-12-15. Every change made during the audit, and the suites run after it.

## Changes made

| Change | Files | Why |
|---|---|---|
| Per-IP sign-in / password-change rate limit; 2 MB body cap; no `Server` header; security headers in `OnStarting`; `/api/demo` refused before body binding | `Program.cs`, `SessionController.cs` | V-02, V-04, V-05, V-06 |
| Duplicate-key errors from a save → 409 `stale-data` | `Infrastructure/ApiException.cs` | V-03 (race answered 500) |
| Timeline and attachments filtered by a subquery of the visible tasks | `DataController.cs`, `Security/DataScope.cs` | 1.9 s query for Managers |
| Visible tasks as a UNION (`DataScope.RelatedTaskIds()`) | `DataController.cs`, `Security/DataScope.cs` | SQL Server saturation under load |
| `aria-label` on the user-menu button | `frontend/src/app/layout/user-menu/user-menu.html` | Accessibility (no name on phones) |
| Test settings: sign-in limit raised in the test factory | `tests/.../PortalApiFactory.cs` | So the suites aren't rate limited |
| New tests | `SecurityTests.cs` (8), `SharedTaskTests.cs` (+1) | Regression tests for the fixes |

No business rule, permission or check was removed or relaxed. No schema change was made.

## Results after the last change

| Suite | Before the audit | After |
|---|---|---|
| Backend (xUnit) | 68 passed | **77 passed**, 0 failed |
| Frontend (Vitest) | 526 passed | **526 passed**, 0 failed (61 files, 55 s) |
| Frontend production build | OK (initial bundle 599.8 kB, warning over the 500 kB budget) | OK, unchanged warning |
| E2E journeys | (new) | **18 passed** |
| API probe | 37 / 47 passed | **51 / 52 passed** (SESS-02: HTTP test set-up) |
| Concurrency test | 2 / 4 scenarios passed | **4 / 4 passed** |

The backend suite was run after each backend change: 76/76 after the security fixes, 76/76 after optimisation 1, 76/76 after optimisation 2, 77/77 after the concurrency fix. The frontend suite was run after the accessibility change.

## Data equivalence of the query changes

On the 10,000-task database, the same accounts received the same data before and after the query optimisations:

| Account | Tasks before | Tasks after |
|---|---|---|
| Manager | 10,000 | 10,000 |
| Tech Support (user20) | 334 | 334 |
| Engineer (user120) | 266 | 266 |

The SQL rows of the old and new visible-task query were compared by checksum: identical.

## Not re-run

- The Lighthouse runs were made before the accessibility fix; the `button-name` result in `frontend-performance-report.md` is the "before". The E2E sign-out step is its "after".
- The load and spike tests ran before the concurrency fix (it only changes the answer to a lost race); the soak test, the concurrency retest and the probe ran on the build with every backend fix.
