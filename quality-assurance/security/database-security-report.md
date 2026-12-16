# Database security report

Date: 2026-12-15. Target: the SQL Server 2025 Express instance on the development PC (`.\SQLEXPRESS`) and the `ISTAgilePortal` database, read-only checks. The production server's SQL Server wasn't available to test. Everything below describes the development PC, and the checks should be repeated there (queries at the end).

## Access to the database

| Check | Result | Assessment |
|---|---|---|
| Authentication mode | Windows authentication only | Good: no SQL logins or passwords to steal |
| `sa` login | Disabled | Good |
| Login the API uses | The Windows account running it (Integrated Security). On the PC that's the developer, a **sysadmin** | Finding D-01 (on the server, use a dedicated low-privilege login) |
| Database users besides `dbo` | None | The API connects as `dbo`, through sysadmin |
| `xp_cmdshell`, CLR, OLE Automation, Ad Hoc Distributed Queries | All off | Good: SQL injection couldn't reach the OS through them |
| `TRUSTWORTHY` | Off | Good |
| Connection encryption | `Encrypt=True` with `TrustServerCertificate=True` | Finding D-02: the link is encrypted, but the server certificate isn't checked |
| Connection string secrets | None (Windows authentication, no password in config or in git) | Good |

## SQL injection

- All data access goes through EF Core LINQ, which always sends values as parameters (confirmed in Query Store: every query is `(@p0 …)` parameterised).
- Raw SQL appears only in the demo reset (`DemoImport`), which deletes fixed table names and restarts the task-number sequence from an integer. No user text reaches it, and it runs only with `Portal:DemoMode` on (refused, and the backend refuses to start with it, outside Development).
- The .NET analyzers' CA2100 (SQL built from strings) found nothing.
- The DAST probe's injection checks on sign-in (`' OR 1=1 --` and similar) came back as a plain wrong-email answer (SQLI-01, passed).

## Integrity built into the schema

- 77 foreign keys, 53 CHECK constraints (every fixed list such as statuses and roles), unique indexes on names and e-mails (case-insensitive collation).
- The rules a race could break are enforced by the database itself, not only by the API: one task in progress per person (indexed view `PeopleInProgress` + unique index), one active sprint, one daily update per person or team per day.
- `PAGE_VERIFY CHECKSUM` is on (detects corrupted pages).
- Concurrency: rows changed by someone else meanwhile give `stale-data` (409) instead of overwriting.
- Nothing with history is deleted (people deactivated, tasks soft-deleted with `DeletedAt`), so the audit trail stays.

## Sensitive data at rest

| Data | Stored as |
|---|---|
| Passwords | PBKDF2-SHA256, 600,000 rounds, per-password salt (`passwords.ts` format) |
| Session tokens | Only their SHA-256 (`UserSessions`). A database leak doesn't give working sessions |
| Profile pictures, attachments | In the database, size- and type-checked (attachments' first bytes must match the type) |
| Personal data (names, e-mails, phones) | Plain columns. No column or database encryption (Express has no TDE). Protect the server's disk and backups instead |

## Findings

| Id | Severity | Finding | Recommendation |
|---|---|---|---|
| D-01 | Medium (server), Low (dev PC) | The API runs with whatever rights its Windows account has; on the PC that's sysadmin. If the API were ever compromised, it could read or drop every database on the instance | On the server, run the IIS application pool as its own identity, and give that login only `db_datareader`, `db_datawriter` and `EXECUTE` on `ISTAgilePortal` (no DDL, no other databases). Script in `recommendations/optimization-recommendations.md` |
| D-02 | Low | `TrustServerCertificate=True` skips checking the SQL Server certificate. Harmless when SQL Server is on the same machine, but not if it moves to another server | When SQL Server runs on another machine, install a trusted certificate and drop `TrustServerCertificate` |
| D-03 | Medium (operational) | **No backup of `ISTAgilePortal` has ever been taken** (`msdb.dbo.backupset` is empty), and the recovery model is SIMPLE | On the server: scheduled full backups (Express has no SQL Agent: use Task Scheduler + `sqlcmd BACKUP DATABASE`), copied off the machine, with a restore test. Use FULL recovery with log backups if losing up to a day of work isn't acceptable |
| D-04 | Info | `LoginAttempts` and expired `UserSessions` rows are never cleaned up | A periodic delete of rows older than a few days (they're only needed for 5 minutes and 7 days) |
| D-05 | Info | `remote access` server option is on (the SQL Server default). It only concerns old remote stored procedure calls between servers | Can be turned off; no impact on the app |

Nothing was changed on the database for these findings: they concern the server's set-up, which the brief asks to document rather than change.

## Queries used (re-run them on the server)

```sql
SELECT IS_SRVROLEMEMBER('sysadmin');                              -- the API's account
SELECT name, is_disabled FROM sys.server_principals WHERE name = 'sa';
SELECT SERVERPROPERTY('IsIntegratedSecurityOnly');
SELECT name, value_in_use FROM sys.configurations
 WHERE name IN ('xp_cmdshell','clr enabled','remote access','Ole Automation Procedures','Ad Hoc Distributed Queries');
SELECT database_name, MAX(backup_finish_date) FROM msdb.dbo.backupset GROUP BY database_name;
SELECT name, recovery_model_desc, is_trustworthy_on, page_verify_option_desc FROM sys.databases WHERE name = 'ISTAgilePortal';
```
