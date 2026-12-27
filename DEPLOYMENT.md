# IST-Projects: deployment guide

How to host IST-Projects on a Windows server with IIS and SQL Server.

The package has two folders:

| Folder | What it is | Where it goes |
|---|---|---|
| `site/` | The whole website: the ASP.NET Core (.NET 10) backend, with the frontend inside it (`site\wwwroot`). The backend serves the website's pages and answers the API at `/api` | One IIS site |
| `database/` | The ready database (`backup\ISTAgilePortal.bak`, SQL Server 2022), the SQL scripts and `deploy.ps1`, and the database design document (`docs\`) | SQL Server |

The browser opens the site, and the site calls the API at `/api` on the **same address**. Both
come from the one `site` folder, so there's nothing else to set up in IIS: no second application
and no rewrite rules.

## 1. What the server needs

- **Windows Server with IIS 10.** The default IIS install is enough. The URL Rewrite module is
  not needed: don't add rewrite rules (see Troubleshooting).
- **The ASP.NET Core 10 Hosting Bundle** (download it from Microsoft: search for ".NET 10
  Hosting Bundle"). Install it **after** IIS, then restart IIS (`iisreset`). Version 10 is
  required: 8 or 9 won't run the site.
- **SQL Server 2022 or later** for the ready backup. Any edition works, Express included. (On
  SQL Server 2019, create the database with `deploy.ps1` instead: see section 2.)
- **HTTPS** with a certificate for the site's address. Sign-in only works over HTTPS.

## 2. The database

The database is called `ISTAgilePortal`. It holds the data the site already has, so it can be
tested with something in it: the people, roles and permissions, products, main clients, projects
with their teams, and a few tasks. The right data will then be entered in the site itself.
Everyone signs in with the starting password and must choose their own at the first sign-in.

### Restore the ready backup (SQL Server 2022 or later)

`database\backup\ISTAgilePortal.bak` (8 MB) was made on **SQL Server 2022**, so it restores on
SQL Server 2022 or newer.

1. Copy the file to a folder the SQL Server service can read, for example its `Backup` folder.
2. In SQL Server Management Studio: right-click **Databases** → **Restore Database** →
   **Device** → **...** → **Add** → choose the file → **OK**, with the database name
   `ISTAgilePortal` → **OK**.

   Or in PowerShell, with the server's data folder:

   ```powershell
   sqlcmd -S ".\SQLEXPRESS" -E -C -Q "RESTORE DATABASE ISTAgilePortal FROM DISK = N'<backup folder>\ISTAgilePortal.bak' WITH MOVE 'ISTAgilePortal' TO N'<data folder>\ISTAgilePortal.mdf', MOVE 'ISTAgilePortal_log' TO N'<data folder>\ISTAgilePortal_log.ldf', RECOVERY"
   ```

3. Give the database a local owner: `ALTER AUTHORIZATION ON DATABASE::ISTAgilePortal TO sa;`.

Don't run `deploy.ps1` before restoring. It's for later upgrades (below).

### Or create it with `deploy.ps1` (any SQL Server 2019 or later)

On the SQL Server machine, or any machine that can reach it, open PowerShell **as a Windows user
allowed to create databases** (a sysadmin), then:

```powershell
cd <package>\database
.\deploy.ps1 -Server "<sql server>\<instance>" -TestData     # for example: .\deploy.ps1 -Server ".\SQLEXPRESS" -TestData
```

- **With `-TestData`:** the same data as the backup.
- **Without `-TestData`:** only the starting data: the people, products, projects and main
  clients, task types and priorities, with empty teams and no tasks.
- `-TestData` works only on a new database, so it can never mix into data that's already there.

### Later upgrades

On a database that already has its tables, `.\deploy.ps1 -Server "<sql server>\<instance>"`
only runs the scripts in `database\scripts\upgrade\`. Each one only adds things and can safely be
run again, so existing data is kept. Stop the site first (stop its application pool), then start
it again afterwards.

Never pass `-Recreate` on the live server once people use it: it deletes the database and all its
data. (It's only for starting again from scratch while still testing, for example
`.\deploy.ps1 -Recreate -TestData`.)

**Backups:** the database uses the simple recovery model, so take regular full backups
(`BACKUP DATABASE ISTAgilePortal TO DISK = '...'`). SQL Server Express has no SQL Agent: use
Windows Task Scheduler with `sqlcmd`.

## 3. IIS

1. Copy the contents of `site\` to the site's folder, for example `C:\inetpub\IST-Projects`.
   Keep the `wwwroot` folder inside it: it's the website.
2. Create an application pool, for example `IST-Projects`:
   - **.NET CLR version: No Managed Code**;
   - pipeline mode: Integrated.
3. In IIS Manager, create the site (or use the existing one) with that folder, the
   `IST-Projects` application pool and an **https** binding for its address, with the certificate.
4. Edit `appsettings.json` in the site's folder (see "Settings" below), then recycle the
   application pool.

**If the site was set up earlier the other way** (the website files in the site, plus an IIS
application at `/api`): remove the `api` application, empty the site's folder, and copy `site\`
into it as above.

### Database access for the site

The site connects to SQL Server as its application pool's identity, through Windows
authentication. Give that identity access to the database:

```sql
-- SQL Server on the same machine as IIS:
CREATE LOGIN [IIS APPPOOL\IST-Projects] FROM WINDOWS;
-- SQL Server on another machine: use the IIS server's computer account instead,
-- for example [DOMAIN\WEBSERVER$], or a domain service account set as the pool's identity.

USE ISTAgilePortal;
CREATE USER [IIS APPPOOL\IST-Projects] FOR LOGIN [IIS APPPOOL\IST-Projects];
ALTER ROLE db_datareader ADD MEMBER [IIS APPPOOL\IST-Projects];
ALTER ROLE db_datawriter ADD MEMBER [IIS APPPOOL\IST-Projects];
```

Reading and writing is all the site needs: it never changes the database's structure.

If you'd rather use a SQL login, change the connection string to
`User Id=...;Password=...` instead of `Integrated Security=True`, and keep that file readable
only by administrators and the application pool.

## 4. Settings (`site\appsettings.json`)

| Setting | Value |
|---|---|
| `ConnectionStrings:Portal` | The database. Change `Server=` to your SQL Server, for example `Server=DBSERVER\SQLEXPRESS;Database=ISTAgilePortal;Integrated Security=True;TrustServerCertificate=True;Encrypt=True` |
| `Portal:DemoMode` | Must stay **false** on the server: the site refuses to start otherwise |
| `Portal:TimeZone` | `Egypt Standard Time`: the office's time zone, used for working hours and due dates. Keep a Windows time zone id: an IANA id such as `Africa/Cairo` stops the site from starting (HTTP 500.30) on Windows Server 2016 and 2019 |
| `Sessions:SecureCookie` | **true**: the sign-in cookie is sent over HTTPS only |
| `Accounts:StartingPassword` | The password people added later in Master data start with. They must change it at their first sign-in. **Change it from the default before going live**, and tell the Admins the new value. The accounts already in the database keep the starting password they were given |

There's no `appsettings.Development.json` in this package: it's for the developer's PC only.
Don't add one to the server.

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
a mode is chosen but a setting it needs is missing, emails stay off and the site writes
"Email is off: …" in its log at startup, saying what's missing.

### How emails are sent

Each email is first saved in the database (table `EmailOutbox`). Every 5 minutes the site sends up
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

### The settings (`site\appsettings.json`, section `Email`)

| Setting | Value |
|---|---|
| `Mode` | `Off` (the default), `Graph` or `Smtp` |
| `From` | The sender mailbox, for example `ist-projects@istegy.com` |
| `FromName` | The name people see: `IST-Projects` |
| `SiteUrl` | The site's address, for the links in the emails: `https://istproject.istegy.com` |
| `IntervalSeconds`, `BatchSize`, `KeepDays` | 300, 20 and 90. There's no need to change them |

Keep the client secret or the SMTP password only in the server's `appsettings.json`, and allow
only administrators and the application pool to read that file.

### Keep the site running

IIS stops an idle site after 20 minutes, and then no reminders go out until someone opens it. So
that reminders go out on time:

1. Install the IIS feature **Application Initialization** (Server Manager → Web Server → Application
   Development).
2. On the `IST-Projects` application pool (Advanced Settings): **Start Mode = AlwaysRunning**
   and **Idle Time-out (minutes) = 0**.
3. On the site (Advanced Settings): **Preload Enabled = True**.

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
5. Open `https://<site address>/version.txt`. It shows when the site you're serving was published,
   for example `IST-Projects, published 2026-12-21 12:12`. If it shows a 404 or an older date, IIS
   is still serving an old copy (see Troubleshooting).

## 7. Updating to a new version later

1. Put an `app_offline.htm` file in the site's folder. This stops the site and frees its files.
   Then take a full backup of the database (in SSMS: right-click the database → Tasks → Back Up),
   so you can restore it if anything goes wrong.
2. If the new version has new scripts in `database\scripts\upgrade\`, run `.\deploy.ps1` again
   (section 2, "Later upgrades"). It only applies the upgrades.
3. Replace the site's files with the new `site\` folder, including `wwwroot`, but **keep your
   edited `appsettings.json`** (copy your connection string into the new one if you replace it).
4. Delete `app_offline.htm`.

## Troubleshooting

| What you see | Likely cause |
|---|---|
| **HTTP 500.19** | The Hosting Bundle isn't installed (IIS doesn't know `AspNetCoreModuleV2`), or a URL Rewrite rule was added without the module. Install the bundle and run `iisreset`; don't add rewrite rules. |
| **HTTP 500.30 / 500.31** | The site couldn't start, usually because it can't reach the database. In the site's `web.config`, set `stdoutLogEnabled="true"`, create a `logs` folder that the application pool can write to, recycle the pool and read the log. Turn the log off again afterwards. |
| **HTTP 500.30**, and the log or event log says `TimeZoneNotFoundException` or `Portal:TimeZone` | `Portal:TimeZone` in `appsettings.json` isn't a Windows time zone id. Set it to `Egypt Standard Time` and recycle the application pool. |
| No emails arrive | Check `LastError` in `EmailOutbox` (section 5), the "Email is off" line in the site's log, and that the client secret hasn't expired. |
| **HTTP 503** | The application pool is stopped. Start it, and check the Windows event log for why it stopped. |
| The old website still shows after an update | IIS is still serving the old frontend files: the site's physical path is the old frontend folder, with the new `site\` only as an `/api` application. Point the site itself at the folder holding the new `site\` contents and remove the `api` application (section 3). Then check `/version.txt` and refresh the browser with Ctrl+F5. |
| `/api/health` works but `/` shows a 404 | The `wwwroot` folder is missing from the site's folder. Copy it again from `site\`. |
| The restore says the backup is from a newer version | The SQL Server is older than 2022. Create the database with `deploy.ps1 -TestData` instead (section 2). |
| Sign-in seems to work but you're sent straight back to the sign-in page | The site isn't on HTTPS, so the browser drops the secure cookie. |
| "Can't reach the server" in the site, or sign-in fails with an error | The site's application pool is stopped, or it can't reach the database: check `ConnectionStrings:Portal` in `site\appsettings.json` (section 4) and the database access for the pool (section 3). |
