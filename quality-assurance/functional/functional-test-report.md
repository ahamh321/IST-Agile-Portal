# Functional test report

Date: 2026-12-15. What the portal's features do, checked by the automated suites the project already has (no new framework was installed for them), plus the browser journeys added for this audit.

## Suites

| Suite | Framework | Files | Tests | Result |
|---|---|---|---|---|
| Frontend unit and component | Vitest (Angular's unit-test builder, jsdom) | 61 spec files | 526 | **526 passed** |
| Backend integration | xUnit + `WebApplicationFactory` on a real SQL Server test database rebuilt from `database/scripts` | 12 classes | 77 | **77 passed** |
| Browser journeys | Playwright (playwright-core, installed Chrome) on the production build | 1 | 18 steps | **18 passed** (after one accessibility fix; see `e2e-test-report.md`) |

## Feature coverage

| Feature (CLAUDE.md) | Covered by |
|---|---|
| Sign-in, lockout, sessions, forced password change | `SessionTests` (10), `SecurityTests` (8), frontend `session`/`auth-guards`/`security` specs, journeys steps 1, 2, 9, 18 |
| Task workflow (create, approve, reject, confirm, hold/resume requests, done, reassign) | `WorkflowTests` (9), `task-workflow.spec.ts`, `mock-portal-api.spec.ts`, journeys steps 8, 10, 13 |
| Shared tasks (several people, confirmations, one in progress per person) | `SharedTaskTests` (7, incl. the new race test), frontend shared-task specs |
| Roles, permission matrix, individual permissions, several Admins | `RolesTests` (3), `PermissionOverrideTests` (6), `AdminsTests` (5), frontend permission specs, journey step 5 |
| Data scope (non-managers see only related data) | `DataScopeTests` (3), `mock-portal-api.scope.spec.ts` (4), journey step 16, probe IDOR-00 |
| Master data (people, projects, clients, products, types, priorities, settings) | `MasterDataTests` (11), `DetailsTests` (6), section specs, journeys steps 4, 6, 7 |
| Planning (sprints, SOPs, meetings, requirements, delays, daily updates) | `PlanningTests` (6), sprint/calendar/daily-update specs |
| Task details (comments, files, checklist, links, subtasks, time) | `DetailsTests`, `security.spec.ts` (attachments), `markdown.spec.ts`, journeys steps 11, 12 |
| Notifications | `notifications.spec.ts`, workflow tests |
| Excel export | `data-export.spec.ts` (reads the file back), `xlsx.spec.ts` |
| Language (English/Arabic, RTL) | `tasks-page.spec.ts` (Arabic), translation key type checks in `ng build` |
| Local copy only: demo reset, switch user | `DemoTests` (3), `SecurityTests` (refused outside DemoMode) |

## Business-logic checks made during the audit

- **Concurrent writes** (`performance/load/concurrency-test.mjs`): one task in progress per person holds; no comments lost (25/25); parallel edits give one winner and `stale-data` for the rest. One defect: racing starts answered 500. **Fixed** (409 `stale-data`), with a regression test.
- **Data scope at scale:** an engineer receives 266–267 of 10,000 tasks, 8 of 312 projects and 16 of 208 people (probe IDOR-00). Identical before and after the query optimisation (the same counts for three accounts).

## Not covered

- No manual exploratory testing pass; no testing on real phones or in Safari/Firefox.
- E2E covers the main flow (Admin → engineer), not every screen (sprints, SOPs, meetings, the calendar, Excel export in a browser). Those are covered by unit and integration tests only.
