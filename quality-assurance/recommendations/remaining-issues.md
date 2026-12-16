# Remaining issues

Open items after the audit of 2026-12-15, most important first. None of them was changed without approval: each one either changes behaviour people rely on, or concerns the server rather than the code.

## 1. V-01 (High): the shared starting password

**Problem:** new accounts (added in Master data → People) get the configured `Accounts:StartingPassword`, the same for everyone. The published starting data (`04-starting-data.sql`) gives it to every account. Whoever signs in first with an unused e-mail chooses the new password and keeps the account. This includes Admin accounts that haven't signed in yet. The forced password change doesn't stop this: the attacker is the one forced to change it.

**Proposed fix (needs approval, about half a day):**

1. Adding a person creates a random one-time password (as "Reset password" already does). The Admin sees it once and hands it over. `Accounts:StartingPassword` goes.
2. Before go-live (or now, on the published site): reset the password of every account still on the starting password. The query `SELECT Email FROM Users WHERE MustChangePassword = 1` lists them; each reset shows a one-time password once.
3. Optional: one-time passwords expire after a few days.

Tests to add: a new person's password is unique and works once; two new people don't share it.

## 2. D-03 (Medium): no database backups

No backup of `ISTAgilePortal` has ever been taken on the development PC. On the server: a daily full backup (SQL Server Express has no Agent, so a Windows Task Scheduler job running `sqlcmd -Q "BACKUP DATABASE ISTAgilePortal TO DISK = …"`), copied to another machine, plus a restore test. Use the FULL recovery model and log backups if a day of lost work is too much.

## 3. D-01 (Medium): the API's database rights

On the server, run the IIS application pool under its own identity, with only the rights the API needs:

```sql
CREATE LOGIN [DOMAIN\IstPortalApi] FROM WINDOWS;   -- or IIS APPPOOL\<pool name>
USE ISTAgilePortal;
CREATE USER [DOMAIN\IstPortalApi] FOR LOGIN [DOMAIN\IstPortalApi];
ALTER ROLE db_datareader ADD MEMBER [DOMAIN\IstPortalApi];
ALTER ROLE db_datawriter ADD MEMBER [DOMAIN\IstPortalApi];
GRANT EXECUTE TO [DOMAIN\IstPortalApi];
```

`deploy.ps1` and upgrade scripts then run under an administrator's account, not the API's.

## 4. Configuration on the server

- `AllowedHosts`: `istproject.istegy.com` instead of `*` (N-03).
- `TrustServerCertificate=True`: keep only while SQL Server is on the same machine (D-02).
- `Security:SignInPermitPerMinute`: 20 per IP. If the whole office reaches the server through one NAT address, 20 sign-ins a minute is still plenty. Raise it if people are refused at 9 a.m.
- IIS may add its own `Server` header: `<requestFiltering removeServerHeader="true" />` in `web.config` (IIS 10+).

## 5. N-01 (Info): `css-what` advisory (build tooling only)

`npm audit fix` (without `--force`), then `ng build` and `ng test`. Or wait for the next `@angular/build` patch. It doesn't reach the published bundle.

## 6. Scalability of `/api/data` (performance)

At 10,000 tasks a Manager's portal load is 16.8 MB and 1.7 s, and the laptop saturates at around 250 very active users. Fine today; see `optimization-recommendations.md` items 1–3 before the task count reaches tens of thousands.

## 7. Housekeeping (Info)

- Delete `LoginAttempts` rows older than a day and `UserSessions` past their maximum age, on a schedule (N-02).
- Multi-factor authentication for Admins (N-04), a future feature.

## Not done in this audit (limitations)

- No test against the production server or its IIS/TLS set-up.
- No human penetration test.
- No mobile-device testing beyond Chrome's mobile emulation in Lighthouse.
- 500 and 1,000 concurrent users weren't simulated: the test laptop saturated at 250, and more would have been a denial-of-service test of the laptop.
