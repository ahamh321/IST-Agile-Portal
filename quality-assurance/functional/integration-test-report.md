# Integration test report

Date: 2026-12-15.

## Backend ↔ database (xUnit)

`backend/tests/IstAgilePortal.Api.Tests`: each run rebuilds the `ISTAgilePortal_Tests` database from the four numbered scripts in `database/scripts`, then calls the real API in memory (`WebApplicationFactory`) against it. That means the HTTP pipeline, middleware, EF Core and the SQL Server constraints are all exercised together.

| Class | Tests | Integration points |
|---|---|---|
| `SessionTests` | 10 | Cookie sessions, `UserSessions`, `LoginAttempts`, password hashing |
| `SecurityTests` (new) | 8 | Route table, middleware order, rate limiter, headers, demo-mode gate |
| `MasterDataTests` | 11 | Users/projects/lookups, uniqueness (collation), history rules |
| `WorkflowTests` | 9 | Task transitions, transactions, notifications in the same save |
| `SharedTaskTests` | 7 | `TaskAssignees`, the indexed view `UX_PeopleInProgress`, **new race test** |
| `DetailsTests` | 6 | Client and project details, dates, phases |
| `PlanningTests` | 6 | Sprints, SOPs, meetings, requirements, delays, daily updates |
| `PermissionOverrideTests` | 6 | Overrides, audit log |
| `AdminsTests` | 5 | Several Admins, original Admin |
| `RolesTests` | 3 | Roles, matrix |
| `DataScopeTests` | 3 | Scope filtering in `/api/data` and lookups |
| `DemoTests` | 3 | Reset with the exported seed data (own database `ISTAgilePortal_DemoTests`) |
| **Total** | **77** | **77 passed** (1 min 49 s) |

Before the audit the suite had 68 tests. The 9 new ones are the 8 `SecurityTests` and `SharedTaskTests.Simultaneous_starts_for_one_person_are_refused_cleanly_not_with_a_server_error`. Each new test was seen failing before its fix (the race test with 500; three security tests reproduced the rate-limit, header and demo-route findings).

## Frontend ↔ API contract

- `HttpPortalApi` and the backend's `Contracts/Models.cs` are kept field for field with `models.ts` (project rule).
- In this audit the production frontend ran against the Production-mode API through the IIS-like server (`e2e/serve-build.mjs`): the 18-step journey covered sign-in, master data, permissions, teams, task creation, the forced password change, confirm, comment, attachment, done, restrictions and sign-out. **No browser errors** (`pageErrors: []`).

## Database scripts

- `deploy.ps1 -Database ISTAgilePortal_Perf -Recreate` was run three times (10k, 50k, 100k data). The numbered scripts created the schema cleanly each time.
- No schema change was made in this audit, so no upgrade script was needed. One index change was tried on the disposable database and reverted.

## Not covered

- The upgrade scripts (`database/scripts/upgrade/`) weren't re-run on an old copy of the database. They didn't change in this audit.
- IIS hosting (`web.config`, the `/api` application) wasn't tested; the IIS-like Node server stood in for it.
