# Backend

ASP.NET Core (.NET 10) Web API for the IST Agile Portal, on the SQL Server database in `../database`.

```bash
dotnet build                                   # from backend/
dotnet test                                    # needs .\SQLEXPRESS: rebuilds the ISTAgilePortal_Tests database
dotnet run --project src/IstAgilePortal.Api    # http://localhost:5205
```

The connection string is `ConnectionStrings:Portal` in `appsettings.json` (Windows authentication on `.\SQLEXPRESS`).
Put the production one in environment variables or user secrets, not in the file.

`Portal:TimeZone` (default `Egypt Standard Time`) is the office's time zone: "today", working hours and reminders use it. Keep a Windows id: `Africa/Cairo` needs ICU, which Windows Server 2016 and 2019 lack, and the API then fails to start (500.30).
`Portal:DemoMode` turns on the demo calls (`api/demo`: the sign-in page's accounts, switch user, reset demo data).
It is on only in `appsettings.Development.json`, and the API refuses to start with it on anywhere else.

## With the frontend

Run the API, then `npm start` in `frontend/`: it serves http://localhost:3000 and proxies `/api` here.
"Reset demo data" in the user menu loads the frontend's demo data into the database.
In production the API must answer at `/api` on the same site as the frontend.

## Layout

| Folder | What it holds |
| --- | --- |
| `Data/` | One entity per table and `PortalDbContext`, mapped to `database/scripts/02-schema.sql` (no migrations). |
| `Contracts/` | The JSON the frontend receives, field for field the interfaces in `frontend/src/app/core/models.ts`. |
| `Controllers/` | The endpoints, one per area of the frontend's `PortalApi` (all of it is ported). |
| `Workflow/` | The task rules (`TaskRules`, a port of `task-workflow.ts`), who is notified (`NotificationRules`, `notifications.ts`), the office clock (`PortalTime`) and `TaskWorkspace`, shared by the task endpoints. |
| `Security/` | Passwords (PBKDF2-SHA256), sign-in sessions (HttpOnly cookie), the acting user and permissions. |
| `Infrastructure/` | Error codes, input checks and file checks shared by the controllers. |

## Rules every endpoint follows

- Refusals are `{ "code": "...", "params": {} }` with the frontend's error codes (`ErrorCode`), never English text.
- Every change (POST, PUT, DELETE) must send the `X-IST-Client` header: requests from other sites can't.
- The signed-in user comes from the session cookie only. The token is random; the database keeps its SHA-256.
- Times are sent like JavaScript's `toISOString()`, days as `yyyy-mm-dd`, times of day as `HH:mm`.
