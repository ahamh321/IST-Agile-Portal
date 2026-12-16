# Authorization report (RBAC, data scope, IDOR)

Date: 2026-12-15. Targets: the ASP.NET Core API (the checks that matter) and the Angular guards (for the UI only).

## How access is decided

1. **Signed in?** Every route except sign-in, sign-out and the health check needs a valid session (`[Authorize]`, cookie `ist_session`). Proven by `SecurityTests.Every_route_except_signing_in_needs_a_session`, which walks every endpoint the app registers, so a new controller without `[Authorize]` fails the build's tests.
2. **Password chosen?** People with `mustChangePassword` can only sign in or out and change the password (`RequirePasswordChosenMiddleware`, 403 `password-change-required`).
3. **Permission?** `CurrentUser.RequireAsync(permission, code)` per action. Effective permissions = the role's matrix + individual overrides (deny > allow > role), read from the database on each request (no stale cache after a change).
4. **Which data?** `DataScope` (backend) / `dataScope()` (mock) limits lists and single-item lookups to the person's related data unless they have `tasks.manage`. Anything outside answers "not found", the same as a missing id.
5. **Which task action?** `TaskRules.AvailableActions(task, user, activity, project)`: the same table the UI uses to show buttons.

The Angular route guards (`permissionGuard`, `authGuard`, …) only hide pages. Every rule is enforced again on the server, so calling the API directly gives no extra rights (shown below).

## Tests executed

### Automated backend tests (xUnit, real SQL Server test database): 76/76 pass

| Suite | What it proves (authorization part) |
|---|---|
| `RolesTests` | Only Admins create, rename, archive, delete roles; the Admin role is fixed; `rbac.manage` can't be given away; a role in use can't be deleted |
| `PermissionOverrideTests` | Only `rbac.manage` reads or sets individual permissions; nobody overrides themselves, an Admin, or a locked permission; deny beats allow; changes apply on the next request; every change is audited |
| `MasterDataTests` | Managers can't edit, deactivate, reset or re-role Admins (`admin-account`); nobody changes their own role or deactivates themselves; the original Admin can't lose the Admin role; privileged roles only given by Admins |
| `DataScopeTests` (3) | A non-manager's `/api/data` holds only their tasks, projects, people, meetings…; single-item lookups outside the scope are "not found"; Managers see everything |
| `WorkflowTests`, `SharedTaskTests` | Only allowed people approve, assign, start, hold, finish; assignees must be on the team (Admins may bypass, Managers may not) |
| `SecurityTests` (8, new) | Every route needs a session; every change needs the anti-CSRF header even when signed in; mass assignment on the profile is ignored; made-up and tampered tokens refused |

### Frontend unit tests (Vitest): 526/526 pass

Including `mock-portal-api.scope.spec.ts` (4), the permission matrix and override specs, and `dashboard-page.spec.ts`'s "someone who doesn't manage tasks sees only their own projects and teams".

### Black-box API probe (`security/dast/api-probe.mjs`) against a Production-mode build on 10,000 tasks

Signed in as an engineer (`perf` test account with no management rights), with ids taken from a Manager's session:

| Id | Attempt | Result |
|---|---|---|
| IDOR-00 | Compare data sizes | Engineer received 266 of 10,000 tasks (scope applied) — **pass** |
| IDOR-01 | Comment on another project's task by changing the id | 404 `task-not-found` — **pass** |
| IDOR-02 | Download a file of another project's task | 404 — **pass** |
| IDOR-03 | Edit another team's project | 403/404, unchanged — **pass** |
| PRIV-01 | Change their own role (`PUT /api/users/{self}`) | 403 — **pass** |
| PRIV-02 | Allow themselves a permission | 403 `admin-only` — **pass** |
| PRIV-03 | Change someone else's permissions | 403 — **pass** |
| PRIV-04 | Change the role–permission matrix | 403 — **pass** |
| MASS-01 | Send `role`, `email`, `permissions` in a profile update | Ignored (only name, phone, job title, bio change) — **pass** |
| E2E (journeys) | Engineer opens `/master-data` in the browser; then calls `POST /api/products` directly | Redirected by the guard; API answers 403 — see `functional/e2e-test-report.md` |

## Findings

No authorization bypass was found: every attempt above was refused by the server, and the automated suites cover the role rules.

Related, from other reports:

- **V-01 (High, authentication):** new accounts get the same starting password. Not an authorization flaw, but anyone who knows the address of an account not yet used could take it over, with that account's rights. See `authentication-report.md`.
- The data scope added in this audit period (non-managers see only related data) closed the earlier behaviour where any signed-in person received every project and person in `/api/data`.

## Limitations

- Tested on the development PC and the `ISTAgilePortal_Perf` synthetic database, not on the production server.
- The probe uses one engineer and one Manager. The role combinations are covered by the unit and integration suites instead, not by the probe.
