# Vulnerability register

Date: 2026-12-15. Every finding of the audit, its evidence, and its status. Severity uses the usual scale: Critical (exploitable remotely without an account, full compromise), High, Medium, Low, Info.

## Summary

| Severity | Found | Fixed | Open |
|---|---|---|---|
| Critical | 0 | 0 | 0 |
| High | 1 | 0 | 1 (V-01, needs a decision) |
| Medium | 4 | 2 | 2 (operational: D-01 database login, D-03 backups) |
| Low | 5 | 3 | 2 |
| Info | 4 | 0 | 4 |

## Findings

| Id | Severity | Area | Finding | Evidence | Status |
|---|---|---|---|---|---|
| **V-01** | **High** | Authentication | Every account an Admin adds gets the same configured starting password, and the published starting data uses it for everyone. Whoever knows the e-mail of an account that hasn't signed in yet can sign in first, choose a password and keep the account (with its role, including Admin). | `MasterDataController` (new users get `Accounts:StartingPassword`); `04-starting-data.sql` | **Open.** Changes how accounts are handed out, so it needs the owner's approval. Proposed: a random one-time password per new account, shown once to the Admin (as password resets already do), and resetting everyone still on the starting password before go-live. See `recommendations/remaining-issues.md` |
| V-02 | Medium | Authentication / availability | No per-client limit on sign-in: password spraying over many e-mails was limited only per e-mail, and each attempt costs ~0.4 s of PBKDF2 CPU (30 parallel attempts → 2.8 s). | Probe RATE-01 (before: 0/30 refused) | **Fixed**: per-IP fixed window (20/min, `Security:SignInPermitPerMinute`) on sign-in and password change → 429 `too-many-attempts`. Retest: 30/30 refused; `SecurityTests.Sign_in_is_rate_limited_per_client` |
| V-03 | Medium | API robustness | Two simultaneous starts for one person: the database rule held, but the losing requests answered **500** (unhandled duplicate key on `UX_PeopleInProgress`) instead of a clean conflict. | `concurrency-test.mjs` scenarios A and B (4/5 and 3/4 answers were 500) | **Fixed**: duplicate-key errors from a save → 409 `stale-data`. Retest: 0 × 500. Test: `SharedTaskTests.Simultaneous_starts_…` |
| V-04 | Low | API | Unauthenticated requests to `/api/demo/*` had their body (up to the default 28 MB) parsed before being refused, giving an anonymous way to make the server parse large JSON. | Probe DBG-01 (before: 400 after parsing) | **Fixed**: `/api/demo` refused (403) before model binding when `DemoMode` is off; request bodies capped at 2 MB for every route. `SecurityTests.Outside_the_local_copy_the_demo_routes_refuse_before_reading_the_body` |
| V-05 | Low | Headers | Error answers (401, 403, 404…) lost the security headers, because the error writer clears the response. | Probe HDR-08 (before: fail) | **Fixed**: headers added in `Response.OnStarting`. `SecurityTests.Error_answers_keep_the_security_headers` |
| V-06 | Low | Information disclosure | `Server: Kestrel` header revealed the server software. | Probe HDR-06 | **Fixed**: `AddServerHeader = false` (IIS may add its own; `web.config` can remove it) |
| V-07 | Low | Session (test set-up) | Cookie not `Secure` over HTTP. | Probe SESS-02 | **Accepted**: the test overrides `Sessions:SecureCookie=false`; `appsettings.json` sets true and the site is HTTPS + HSTS |
| D-01 | Medium | Database | The API's Windows identity is sysadmin on the dev PC; a compromised API could reach every database. | `IS_SRVROLEMEMBER('sysadmin') = 1` | **Open (server set-up)**: dedicated low-privilege login on the server |
| D-02 | Low | Database | `TrustServerCertificate=True` skips certificate validation (fine while SQL Server is local). | `appsettings.json` | **Open**, only relevant if SQL Server moves to another machine |
| D-03 | Medium | Resilience | No database backup ever taken; recovery model SIMPLE. | `msdb.dbo.backupset` empty | **Open (server set-up)** |
| N-01 | Info | Dependencies | `css-what` 8.0.0 (moderate advisories), build-time only, via `@angular/build` → `beasties`. Production bundle: 0 vulnerabilities. | `npm audit` | **Open**: run `npm audit fix` after review |
| N-02 | Info | Housekeeping | `LoginAttempts` and expired `UserSessions` are never cleaned up. | Code review | Open (recommendation) |
| N-03 | Info | Configuration | `AllowedHosts: *` | `appsettings.json` | Open: set to `istproject.istegy.com` on the server |
| N-04 | Info | Authentication | No multi-factor authentication | Design | Open (future) |

## Checked and not vulnerable

Probe (52 checks, after fixes 51 pass) and the backend's `SecurityTests`, `DataScopeTests` and RBAC suites:

- **Transport and headers:** CSP `default-src 'none'`, `nosniff`, `DENY`, `no-store`, `no-referrer`; no `X-Powered-By`; no CORS for other origins.
- **CSRF and sessions:**
  - CSRF: changes without the `X-IST-Client` header are refused even with a valid cookie.
  - Sessions: HttpOnly + SameSite=Strict; tampered or made-up tokens refused; sign-out kills the token server-side.
- **Sign-in:**
  - No account enumeration (same code; 355 vs 335 ms).
  - Lockout after 5 wrong passwords.
  - Over-long input refused before hashing.
- **Injection:**
  - SQL injection in sign-in and in free text: parameterised everywhere.
  - Stored XSS: text is stored as typed and rendered escaped (`renderMarkdown()` escapes first; only http(s)/mailto links).
- **Access control:**
  - IDOR on tasks, files and projects: 404 or 403.
  - Privilege escalation (own role, own permissions, others' permissions, the matrix): 403.
  - Mass assignment on the profile: extra fields ignored.
- **Files:**
  - an executable labelled PDF is refused (content signature);
  - executable types are refused;
  - path-traversal names are cleaned (`..\..\windows\evil.png.exe` → `evil.png.exe.png`);
  - a 3 MB body is refused (413).
- **Exposed files and methods:**
  - No Swagger, `appsettings.json`, DLLs or `web.config` served.
  - PATCH answers 405 and TRACE isn't echoed.
- **Secrets:** none in the tree or the git history.
