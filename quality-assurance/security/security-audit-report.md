# Security audit report

Date: 2026-12-15. Scope: the Angular frontend, the ASP.NET Core API and the SQL Server database of IST Agile Portal, on the development PC. The published site (istproject.istegy.com) was **not** tested: the brief forbids testing production, and no staging server exists.

## Architecture as audited

- **Browser:** Angular 22 single-page app; static files on IIS.
- **API:** ASP.NET Core (.NET 10) at `/api` on the same site, called with `fetch`. Authentication is a same-site HttpOnly cookie, plus an `X-IST-Client` header on every change.
- **Database:** EF Core 10 on SQL Server (Windows authentication).
- **Authorization:**
  1. a session is required on every route but sign-in;
  2. permissions come from the role matrix plus individual overrides, read on every request;
  3. the data scope limits what non-managers can see or reach;
  4. the workflow rules (`TaskRules`) decide which task actions are allowed.

## What was done

| Area | Activities | Report |
|---|---|---|
| Authentication and sessions | Code review; probe (sign-in, lockout, enumeration, rate limit, cookie flags, tampering, sign-out); `SessionTests` | `authentication-report.md` |
| Authorization (RBAC, IDOR, scope) | Probe IDOR/PRIV/MASS checks as an engineer against a Manager's ids; RBAC, override and scope suites | `authorization-report.md` |
| API (OWASP API Top 10) | Route sweep of every endpoint; 52-check probe; concurrency races; error handling review | `api-security-report.md` |
| Database | Server and database configuration, logins, injection surface, integrity constraints, backups | `database-security-report.md` |
| Dependencies and secrets | `npm audit`, `dotnet list package --vulnerable`, .NET analyzers (all rules), secrets scan of the tree and the git history | `dependency-scan-report.md` |
| Frontend | Review of `[innerHTML]` (only through `renderMarkdown()`), `window.open` (`noopener`), file previews (data URLs, downloads otherwise), CSP (hash-based meta tag + `web.config` headers), storage of the session (`{ user, token: 'cookie' }` only) | below |

## Result

**No critical vulnerability was found.** One **High** finding is open because fixing it changes how accounts are handed out:

- **V-01:** every new account starts with the same configured password, so the first person to sign in with a not-yet-used e-mail takes the account. The proposed fix and the steps before go-live are in `recommendations/remaining-issues.md`.

Fixed during the audit (each with an automated regression test, retested with the probe):

| Id | Severity | Fix |
|---|---|---|
| V-02 | Medium | Per-IP rate limit on sign-in and password change (429) |
| V-03 | Medium | Race on "one task in progress" answered 500 → now 409 `stale-data` |
| V-04 | Low | Demo routes refused before reading the body; 2 MB body limit |
| V-05 | Low | Security headers kept on error answers |
| V-06 | Low | `Server` header removed |

Open, outside the code (server set-up): a low-privilege database login (D-01), backups (D-03), `AllowedHosts` (N-03). Full list: `vulnerabilities.md`.

### Frontend findings

- No HTML from data except through `renderMarkdown()`, which escapes everything first and allows only http(s) and mailto links with `rel="noopener noreferrer"`. Specs: `markdown.spec.ts`, `security.spec.ts`.
- The production build has a hash-based CSP (`autoCsp`), and `web.config` adds `frame-ancestors 'none'`, HSTS, `nosniff` and a second CSP.
- The browser keeps no token (the session is an HttpOnly cookie). localStorage holds only the signed-in user's public details and UI preferences.
- No issue found.

## Before / after

| Measure | Before | After |
|---|---|---|
| Probe checks passing | 37 / 47 (5 genuine findings) | **51 / 52** (the one fail is the HTTP-only test set-up) |
| Backend tests | 68 | **77** (+8 security, +1 concurrency) |
| Open High findings | 1 (V-01) | 1 (V-01, awaiting decision) |
| 5xx answers under concurrent writes | 7 of 9 racing requests | 0 |

## Limitations

- **Environment:** dev PC and synthetic data only; the production server's IIS, TLS and SQL Server settings weren't reachable.
- **Tool substitutions:**

  | Asked for | Used instead |
  |---|---|
  | OWASP ZAP | The scripted probe |
  | Gitleaks | A regular-expression scan |
  | SonarQube / Snyk | .NET analyzers and `npm audit` |

- **Penetration testing:** none by a human attacker; no social engineering; no infrastructure (OS, network) testing.
- **TypeScript static analysis:** no ESLint security rules, since ESLint isn't installed.
- This audit lowers risk; it does not guarantee that the application is secure.
