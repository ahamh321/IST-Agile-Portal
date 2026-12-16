# Authentication and session report

Date: 2026-12-15. Target: the ASP.NET Core API in Production mode on the development PC (port 5310, synthetic database), plus code review of `SessionController`, `Security/` and the frontend's `Session`/`HttpPortalApi`.

## Design (verified in code and by tests)

| Mechanism | Implementation | Verified by |
|---|---|---|
| Password storage | PBKDF2-HMAC-SHA256, 600,000 rounds, random salt per password; old hashes upgraded at the next sign-in | `SessionTests`, `security.spec.ts`, code review |
| Sign-in answers | One code (`invalid-credentials`, 400) whether the e-mail exists or not; a decoy hash is computed for unknown e-mails | Probe AUTH-06: 401 ms unknown vs 414 ms known (no usable timing difference) |
| Brute force, per account | 5 wrong passwords lock the e-mail for 5 minutes (`too-many-attempts`, 429), even for the right password meanwhile | Probe AUTH-07, `SessionTests` |
| Brute force, per client | **Added in this audit:** at most 20 sign-in or password-change requests per IP per minute (`Security:SignInPermitPerMinute`) | `SecurityTests.Sign_in_is_rate_limited_per_client`, probe RATE-01 |
| Session token | 256 random bits in an HttpOnly, SameSite=Strict `ist_session` cookie, `Secure` in production; the database keeps only its SHA-256 | Probe SESS-01/03/04, `SecurityTests` |
| Session lifetime | 8 h idle, 7 days at most; signing out, deactivating, deleting, resetting or changing the password ends the other sessions | Probe SESS-05, `SessionTests` |
| CSRF | Cookie is SameSite=Strict **and** every POST/PUT/DELETE needs the `X-IST-Client` header, which a cross-site form can't send | Probe CSRF-01/02, `SecurityTests.Every_change_without_the_client_header_is_refused_even_when_signed_in` |
| Forced password change | New people, reset passwords and the starting password must be changed before anything else (`RequirePasswordChosenMiddleware`); 8+ characters with a letter and a digit | `SessionTests`, E2E journey step 9 |
| Input limits | Over-long e-mail/password refused before hashing (no CPU cost); request bodies capped at 2 MB (**added**) | Probe AUTH-05 |

## Findings

| Id | Severity | Finding | Status |
|---|---|---|---|
| V-01 | **High** | Every account an Admin adds gets the same starting password (`Accounts:StartingPassword`, a short well-known default), and the published starting data uses it for everyone. Anyone who knows the e-mail of an account that hasn't signed in yet can sign in first, choose the "new" password, and take the account. That includes Admins still on it. `mustChangePassword` doesn't help: it forces the attacker, not the owner, to change it | **Open, needs a decision** (changes how accounts are handed out). Proposed fix in `recommendations/remaining-issues.md` |
| V-02 | Medium | No limit per client on sign-in attempts: password spraying across many e-mails was only limited per e-mail, and each attempt costs ~0.4 s of PBKDF2 CPU, so 30 parallel attempts already slowed sign-in to 2.8 s | **Fixed**: per-IP rate limit (429) |
| V-05 | Low | Over plain HTTP the cookie isn't `Secure` (SESS-02). Production config sets `Sessions:SecureCookie=true` and the site is HTTPS with HSTS, so this only affects the local test run | Accepted (test set-up) |
| V-07 | Info | `LoginAttempts` and expired `UserSessions` rows are never deleted | Recommendation |

## Probe results (authentication and sessions)

| Check | First run (before fixes) | Retest (after fixes) |
|---|---|---|
| AUTH-01 protected data without a session | pass (401) | pass (401 `sign-in-required`) |
| AUTH-02..05 malformed or oversized input | pass¹ (400, no details) | pass (over-long input refused in 1 ms, before hashing) |
| AUTH-06 enumeration | pass¹ (401 vs 414 ms) | pass (same code; 355 vs 335 ms) |
| AUTH-07 lockout | pass | pass (429 `too-many-attempts`) |
| RATE-01 per-client rate limit | **fail** (30 attempts, none refused, slowest 2.8 s) | **pass** (30/30 refused with 429, slowest 20 ms) |
| SESS-01 HttpOnly + SameSite=Strict | pass | pass |
| SESS-02 Secure flag | fail (HTTP test set-up, expected) | fail (same; accepted) |
| SESS-03/04 tampered or made-up token | pass (401) | pass (401) |
| SESS-05 sign-out invalidates server-side | pass | pass (sign-out 204, reuse 401) |
| CSRF-01/02 | pass (403) | pass (403 `not-allowed`) |

¹ The first run marked these as failures because the probe expected 401 for a wrong password; the API's documented answer is 400 `invalid-credentials`. The probe was corrected; the application wasn't changed for them.

Raw results: `dast/results-before-fixes.json`, `dast/results-after-fixes.json`.

## Not tested

- Multi-factor authentication: not implemented in the app (not requested). Recommended for Admin accounts in the long term.
- Password reset by e-mail: doesn't exist (Admins reset passwords; the temporary password is shown once).
- The production server's HTTPS configuration (certificate, TLS versions): not reachable from this audit. `web.config` sets HSTS.
