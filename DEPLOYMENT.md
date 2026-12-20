# IST-Projects: deployment guide

How to host IST-Projects on a Windows server with IIS and SQL Server.

The site has three parts:

| Part | What it is | Where it goes |
|---|---|---|
| `frontend/` | The website: static files (HTML, JavaScript, CSS) | The IIS site's root folder |
| `backend/` | The API: an ASP.NET Core (.NET 10) application | An IIS application at `/api` under that site |
| `database/` | SQL scripts and `deploy.ps1` | Run once against SQL Server |

The browser loads the website, which calls the API at `/api` on the **same address**. The API must
be under the same site at `/api`: the sign-in cookie and the site's security policy allow only
the site's own address.

## 1. What the server needs

- **Windows Server with IIS 10.** The default IIS install is enough. The URL Rewrite module is
  not needed: don't add rewrite rules (see Troubleshooting).
- **The ASP.NET Core 10 Hosting Bundle** (download it from Microsoft: search for ".NET 10
  Hosting Bundle"). Install it **after** IIS, then restart IIS (`iisreset`).
- **SQL Server 2019 or later.** Any edition works, Express included. It was developed and tested
  on SQL Server 2025 Express.
- **HTTPS** with a certificate for the site's address. Sign-in only works over HTTPS.

## 2. The database

The database is called `ISTAgilePortal`. On the SQL Server machine, or any machine that can
reach it, open PowerShell **as a Windows user allowed to create databases** (a sysadmin), then:

```powershell
cd <package>\database
.\deploy.ps1 -Server "<sql server>\<instance>"     # for example: .\deploy.ps1 -Server ".\SQLEXPRESS"
```

- **New server:** it creates the database, its tables and the starting data: the people, the
  products, projects and main clients, and the task types and priorities. Projects start with
  empty teams, and there are no tasks yet.
- **Existing database:** it only runs the scripts in `database\scripts\upgrade\`. Each one only
  adds things and can safely be run again, so existing data is kept. Stop the API first
  (stop its application pool), then start it again afterwards.
- Never pass `-Recreate` on the live server: it deletes the database and all its data.

**Backups:** the database uses the simple recovery model, so take regular full backups
(`BACKUP DATABASE ISTAgilePortal TO DISK = '...'`). SQL Server Express has no SQL Agent: use
Windows Task Scheduler with `sqlcmd`.

## 3. IIS

### The site (the frontend)

1. Copy the contents of `frontend\` to the site's folder, for example `C:\inetpub\IST-Projects`.
   It includes its own `web.config`.
2. In IIS Manager, create the site (or use the existing one) with that folder and an **https**
   binding for its address, with the certificate.

### The API (the backend)

1. Copy the contents of `backend\` to a folder **outside** the site's folder, for example
   `C:\inetpub\IST-Projects-API`.
2. Create an application pool, for example `IST-Projects-API`:
   - **.NET CLR version: No Managed Code**;
   - pipeline mode: Integrated.
3. In the site, choose **Add Application**:
   - alias `api`;
   - the `IST-Projects-API` application pool;
   - the backend folder as its physical path.
4. Edit `appsettings.json` in the backend folder (see "Settings" below), then recycle the
   application pool.

### Database access for the API

The API connects to SQL Server as its application pool's identity, through Windows
authentication. Give that identity access to the database:

```sql
-- SQL Server on the same machine as IIS:
CREATE LOGIN [IIS APPPOOL\IST-Projects-API] FROM WINDOWS;
-- SQL Server on another machine: use the IIS server's computer account instead,
-- for example [DOMAIN\WEBSERVER$], or a domain service account set as the pool's identity.

USE ISTAgilePortal;
CREATE USER [IIS APPPOOL\IST-Projects-API] FOR LOGIN [IIS APPPOOL\IST-Projects-API];
ALTER ROLE db_datareader ADD MEMBER [IIS APPPOOL\IST-Projects-API];
ALTER ROLE db_datawriter ADD MEMBER [IIS APPPOOL\IST-Projects-API];
```

Reading and writing is all the API needs: it never changes the database's structure.

If you'd rather use a SQL login, change the connection string to
`User Id=...;Password=...` instead of `Integrated Security=True`, and keep that file readable
only by administrators and the application pool.

## 4. Settings (`backend\appsettings.json`)

| Setting | Value |
|---|---|
| `ConnectionStrings:Portal` | The database. Change `Server=` to your SQL Server, for example `Server=DBSERVER\SQLEXPRESS;Database=ISTAgilePortal;Integrated Security=True;TrustServerCertificate=True;Encrypt=True` |
| `Portal:DemoMode` | Must stay **false** on the server: the API refuses to start otherwise |
| `Portal:TimeZone` | `Africa/Cairo`: the office's time zone, used for working hours and due dates |
| `Sessions:SecureCookie` | **true**: the sign-in cookie is sent over HTTPS only |
| `Accounts:StartingPassword` | The password people added later in Master data start with. They must change it at their first sign-in. **Change it from the default before going live**, and tell the Admins the new value. The accounts already in the starting data keep the starting password they were given |

Don't copy `appsettings.Development.json` to the server: it's for the developer's PC only, and
it isn't in this package.

## 5. Emails (Outlook)

The site emails people about their tasks. Every email is in English, then Arabic.

| Email | When | To |
|---|---|---|
| Task assigned | Someone is given a task | Each person given it |
| Reminder | One working day later (Sunday to Thursday, 09:00 to 17:00), if they still haven't confirmed it | That person, once |
| Manager alert | One more working day without a confirmation | The Manager who assigned it (or every Manager, if that person no longer manages tasks) |
| Thank you (task) | A task is marked Done | Everyone on the task |
| Thank you (project) | A project is marked complete | Its team and everyone who had a task on it |

Emails are **off** until you fill in the settings below; everything else works without them. If
a mode is chosen but a setting it needs is missing, emails stay off and the API writes
"Email is off: …" in its log at startup, saying what's missing.

### How emails are sent

Each email is first saved in the database (table `EmailOutbox`). Every 5 minutes the API sends up
to 20 of them. If Outlook can't be reached, it tries again after 5 minutes, then 30 minutes,
2 hours and 6 hours, then gives up on that email. Sent emails are deleted after 90 days.

### Choose one way to send

**Microsoft 365 (Outlook online):** use `"Mode": "Graph"`.

1. Create a mailbox to send from, for example `ist-projects@istegy.com`. A shared mailbox is
   enough and needs no licence.
2. In the Microsoft Entra admin center, register an application (App registrations → New
   registration), for example "IST-Projects email".
3. Under API permissions, add **Microsoft Graph → Application permissions → Mail.Send**, and
   grant admin consent.
4. Under Certificates & secrets, create a client secret. Note its value and when it expires:
   emails stop when it does, so put a reminder in your calendar to renew it.
5. **Limit the app to that one mailbox.** Without this, Mail.Send lets it send as anyone in the
   company. In Exchange Online, use "RBAC for Applications" (a management scope with only the
   sender mailbox, and the "Application Mail.Send" role assigned to the app), or an
   Application Access Policy (`New-ApplicationAccessPolicy -AccessRight RestrictAccess`).
6. Fill in `Email:Graph:TenantId`, `Email:Graph:ClientId` and `Email:Graph:ClientSecret`.

**Exchange on your own server:** use `"Mode": "Smtp"` with your Exchange relay
(`Email:Smtp:Host`, `Port`, `EnableSsl`). Leave `Username` and `Password` empty if the relay
accepts the server without signing in; otherwise use the sender mailbox's account.

### The settings (`backend\appsettings.json`, section `Email`)

| Setting | Value |
|---|---|
| `Mode` | `Off` (the default), `Graph` or `Smtp` |
| `From` | The sender mailbox, for example `ist-projects@istegy.com` |
| `FromName` | The name people see: `IST-Projects` |
| `SiteUrl` | The site's address, for the links in the emails: `https://istproject.istegy.com` |
| `IntervalSeconds`, `BatchSize`, `KeepDays` | 300, 20 and 90. There's no need to change them |

Keep the client secret or the SMTP password only in the server's `appsettings.json`, and allow
only administrators and the application pool to read that file.

### Keep the API running

IIS stops an idle application after 20 minutes, and then no reminders go out until someone opens
the site. So that reminders go out on time:

1. Install the IIS feature **Application Initialization** (Server Manager → Web Server → Application
   Development).
2. On the `IST-Projects-API` application pool (Advanced Settings): **Start Mode = AlwaysRunning**
   and **Idle Time-out (minutes) = 0**.
3. On the `api` application (Advanced Settings): **Preload Enabled = True**.

### Check that emails go out

Assign a task to yourself, wait up to 5 minutes, and check your inbox. In the database,
`SELECT TOP 20 Kind, ToEmail, CreatedAt, SentAt, Attempts, LastError FROM dbo.EmailOutbox ORDER BY Id DESC`
shows what was sent, and why an email failed (`LastError`).

## 6. Check that it works

1. Open `https://<site address>/api/health`. It should show `{"status":"ok"}`.
2. Open `https://<site address>/`. The sign-in page should appear.
3. Sign in with the Admin account. The starting password is given to you separately.
   The site then asks for a new password.
4. Refresh any page, such as `/tasks`: it should load, not show a 404.

## 7. Updating to a new version later

1. Put an `app_offline.htm` file in the backend folder. This stops the API and frees its files.
2. If the new version has new scripts in `database\scripts\upgrade\`, run `.\deploy.ps1` again
   (see section 2). It only applies the upgrades.
3. Replace the backend's files, but **keep your edited `appsettings.json`**.
4. Replace the frontend's files.
5. Delete `app_offline.htm`.

## Troubleshooting

| What you see | Likely cause |
|---|---|
| **HTTP 500.19** on the site or `/api` | The Hosting Bundle isn't installed (IIS doesn't know `AspNetCoreModuleV2`), or a URL Rewrite rule was added without the module. Install the bundle and run `iisreset`; don't add rewrite rules. |
| **HTTP 500.30 / 500.31** on `/api` | The API couldn't start, usually because it can't reach the database. In the backend's `web.config`, set `stdoutLogEnabled="true"`, create a `logs` folder that the application pool can write to, recycle the pool and read the log. Turn the log off again afterwards. |
| No emails arrive | Check `LastError` in `EmailOutbox` (section 5), the "Email is off" line in the API's log, and that the client secret hasn't expired. |
| **HTTP 503** | The application pool is stopped. Start it, and check the Windows event log for why it stopped. |
| `/api/health` shows the site's page instead of JSON | `/api` isn't an IIS application, or the backend's `web.config` is missing. |
| Sign-in seems to work but you're sent straight back to the sign-in page | The site isn't on HTTPS, so the browser drops the secure cookie. |
| "Can't reach the server" in the site | The API is down, or isn't at `/api` on the same address. |
