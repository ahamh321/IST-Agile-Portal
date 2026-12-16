# API security report

Date: 2026-12-15. Target: every route of the ASP.NET Core API (`backend/src/IstAgilePortal.Api`), Production mode, on the synthetic database.

## Method

| Technique | Tool | Coverage |
|---|---|---|
| Route inventory | `SecurityTests` reads ASP.NET Core's `EndpointDataSource` | **Every registered route**: checked for a session requirement and for the anti-CSRF header on changes |
| Black-box probe | `security/dast/api-probe.mjs` (52 checks) | Headers, CORS, CSRF, authentication, sessions, IDOR, privilege escalation, mass assignment, injection, files, debug routes, HTTP methods |
| Concurrency | `performance/load/concurrency-test.mjs` | Races on workflow actions, comments, edits |
| Code review | Manual | Controllers, middleware order, error handling, raw SQL, file handling |
| OWASP ZAP | **Not run**: not installed, and a generic crawler can't drive a JSON API that needs the custom header without scripting. The probe is the scripted equivalent for this API. |

## OWASP API Security Top 10 (2023)

| Risk | Result |
|---|---|
| API1 Broken object level authorization | **Pass.** Tasks, files, projects, people, meetings, SOPs… outside the caller's scope answer "not found" (`DataScope`). Probe IDOR-01..03; `DataScopeTests` |
| API2 Broken authentication | Pass, with **V-01 (High) open**: the shared starting password for new accounts. Rate limit **added** (V-02) |
| API3 Broken object property level authorization | **Pass.** Request records list exactly the fields a user may set; the profile ignores role, e-mail and permissions (MASS-01). Responses never contain password hashes or session tokens |
| API4 Unrestricted resource consumption | **Improved.** Added: 2 MB body cap, sign-in rate limit, demo routes refused before parsing. Already there: text limits (`text-too-long`), 1 MB / 5 files per task, import limits (10 MB, 5,000 rows). Remaining: `/api/data` returns everything in scope (16.8 MB for a Manager at 10,000 tasks). See the performance recommendations |
| API5 Broken function level authorization | **Pass.** Each action checks a permission on the server (`CurrentUser.RequireAsync`); PRIV-01..04; RBAC suites |
| API6 Unrestricted access to sensitive business flows | Pass. Workflow transitions are checked by `TaskRules.AvailableActions`; restoring a deleted task is limited to 10 minutes and to its deleter or a Manager |
| API7 SSRF | Not applicable: the API never fetches URLs supplied by users |
| API8 Security misconfiguration | **Improved.** `Server` header removed, headers on error answers, no Swagger or debug pages in Production, demo mode can't start outside Development. Open: `AllowedHosts: *` (N-03), `TrustServerCertificate` (D-02) |
| API9 Improper inventory management | Pass. One API version, every route covered by the route-sweep tests, no leftover or undocumented endpoints (the demo routes are refused outside Development) |
| API10 Unsafe consumption of APIs | Not applicable: no third-party APIs are called |

## Input handling

- **JSON:** invalid JSON or wrong types → 400 `bad-request` with no details (AUTH-03/04). Never a stack trace: `ApiErrorMiddleware` logs the exception server-side and sends `{ code: "server-error" }`.
- **SQL:** parameterised (EF Core) everywhere; SQL text in a task title is stored as text (SQLI-02).
- **HTML:** stored as typed; the Angular frontend escapes it, and comments go through `renderMarkdown()`, which escapes first.
- **Files** (attachments, profile pictures):
  - type allow-list, and content must match the type's signature;
  - names are cleaned of paths and control or direction characters, and get the type's extension;
  - size limits apply;
  - contents are only downloaded, never rendered inside the page (FILE-01..04).

## Errors and status codes

Every refusal is `{ code, params }` with the frontend's error codes. The concurrency test found one path that still answered 500 (V-03, duplicate key under a race). It's fixed, and a test covers it. No other 5xx appeared in any probe, load, spike or concurrency run after the fix.

## Results

- Probe before fixes: 37 pass, 10 fail. Five of those were genuine findings (V-02, V-04, V-05, V-06, plus SESS-02, which is expected). The other five were wrong expectations in the first version of the probe.
- **Probe after fixes: 51 pass, 1 fail** (SESS-02, test set-up only). Raw: `dast/results-before-fixes.json`, `dast/results-after-fixes.json`.
- Backend suite: **77/77** (68 before the audit + 8 `SecurityTests` + 1 concurrency regression test).
