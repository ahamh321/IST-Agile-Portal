# Quality assurance: security and performance audit

The audit of 2026-12-15: what was tested, how, the results, the fixes made, and what is left. Start with [`final-report.md`](final-report.md).

## Layout

| Folder | Contents |
|---|---|
| `final-report.md` | Executive summary, before/after comparison, what was and wasn't tested |
| `security/` | Reports: audit summary, vulnerability list, authentication, authorization, API, database, dependencies |
| `security/dast/api-probe.mjs` | Black-box API probe (headers, CORS, CSRF, authentication, sessions, IDOR, privilege escalation, injection, files, debug routes). `results*.json` are its runs |
| `security/tools/secrets-scan.py` | Secrets scan of the tree and the git history (matches are masked) |
| `performance/` | Reports: audit summary, load, stress, spike, soak, API, database, frontend |
| `performance/data/generate-synthetic-data.sql` | Fills **only** `ISTAgilePortal_Perf` with synthetic people, projects, tasks, activity and notifications (refuses any other database) |
| `performance/load/load-test.mjs` | Load generator (Node, no dependencies): staged virtual users that sign in, load the portal, comment and read notifications |
| `performance/load/monitor.ps1` | Samples the API's, SQL Server's and the load generator's CPU and memory into a CSV during a run |
| `performance/results/` | Raw results (JSON and CSV) of every run cited in the reports |
| `functional/` | Functional, integration, E2E and regression reports |
| `e2e/` | Browser tests: `journeys.mjs` (Playwright driving the installed Chrome), `lighthouse.mjs`, `serve-build.mjs` (serves a production build with `/api` proxied) |
| `recommendations/` | Optimisations not yet made, and remaining issues, in priority order |

## Safety rules the scripts follow

- Load, stress, spike and soak tests run only against a local API started on the synthetic database `ISTAgilePortal_Perf`, never the published site or `ISTAgilePortal`.
- No real password, token or connection string is written in the reports or results. The test accounts (`perf.userN@perf.test`) exist only in the synthetic database. Scripts read the password from the `QA_PASSWORD` environment variable.
- The probe's destructive-looking checks (lockout, rate limit) use the synthetic accounts.

## Re-running

Prerequisites: SQL Server Express (`.\SQLEXPRESS`), the .NET 10 SDK (`D:\ISAP\dotnet`), Node 24.

```powershell
# 1. A disposable database with synthetic data (10,000 tasks)
powershell -File database\deploy.ps1 -Database ISTAgilePortal_Perf -Recreate
sqlcmd -S .\SQLEXPRESS -E -C -I -d ISTAgilePortal_Perf -i quality-assurance\performance\data\generate-synthetic-data.sql `
  -v Users=200 Managers=10 Tech=30 Projects=300 Tasks=10000 NotesPerTask=2 NotificationsPerUser=50

# 2. A Production-mode API on it (port 5310); raise the sign-in limit for load tests only
dotnet publish backend\src\IstAgilePortal.Api -c Release -o D:\ISAP\qa-run\api
$env:ASPNETCORE_ENVIRONMENT='Production'; $env:ASPNETCORE_URLS='http://localhost:5310'
$env:ConnectionStrings__Portal='<connection string to ISTAgilePortal_Perf>'
$env:Sessions__SecureCookie='false'; $env:Security__SignInPermitPerMinute='100000'
dotnet D:\ISAP\qa-run\api\IstAgilePortal.Api.dll

# 3. Load test (+ monitor in another window)
$env:QA_PASSWORD='<the synthetic accounts password>'
node quality-assurance\performance\load\load-test.mjs --base http://localhost:5310 --stages "10:60,50:60,100:60,250:60" --think 1000 --mix 0.05 --out run.json
powershell -File quality-assurance\performance\load\monitor.ps1 -Port 5310 -Seconds 270 -Out run.csv

# 4. Security probe (restart the API WITHOUT Security__SignInPermitPerMinute first)
node quality-assurance\security\dast\api-probe.mjs http://localhost:5310

# 5. Unit and integration suites
cd frontend; npx ng test --watch=false
cd backend;  dotnet test
```

The synthetic accounts' password is the same as the starting password used in development. It's not repeated here.
