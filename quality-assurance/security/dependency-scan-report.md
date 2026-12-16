# Dependency scan report

Date: 2026-12-15. Scope: the frontend's npm packages and the backend's NuGet packages, as installed on the development PC.

## Tools

| Check | Tool | Command |
|---|---|---|
| npm advisories | `npm audit` (GitHub Advisory Database) | `npm audit --json`, and `npm audit --omit=dev` |
| NuGet advisories | .NET SDK 10 | `dotnet list package --vulnerable --include-transitive` |
| Outdated packages | npm / .NET SDK | `npm outdated`, `dotnet list package --outdated` |
| Static analysis (.NET) | Roslyn analyzers, `AnalysisLevel=latest-all` | one-off build with the analyzers on (not committed) |

The brief also named SonarQube, Snyk and OWASP Dependency-Check. None of them is installed, and installing them would need accounts or large downloads to the nearly full C: drive. The tools above cover the same advisory databases for these two ecosystems. SonarQube's code rules are partly covered by the .NET analyzers. The TypeScript code had no equivalent static scan: ESLint isn't installed in the project.

## Results

### npm (frontend, 495 packages: 11 production, 485 development)

| Package | Severity | Path | Used at | Advisory | Fix |
|---|---|---|---|---|---|
| `css-what` 8.0.0 | Moderate | `@angular/build` 22.3.0 → `beasties` 0.5.5 → `css-what` | Build time only (inlining the critical CSS of `index.html`) | Raw CSS delimiters re-emitted; deeply nested selectors overflow the stack | `npm audit fix` offers a newer version |

- `npm audit --omit=dev` (what ships to browsers): **0 vulnerabilities**.
- Risk: low. `beasties` reads only the project's own stylesheets during `ng build`, never user input. Nothing of it reaches the published bundle.
- Not fixed automatically. The brief says not to upgrade without reviewing compatibility, and the fix changes a package inside Angular's build tooling. Recommended: run `npm audit fix` (without `--force`), then `ng build` and the test suite, or wait for the next `@angular/build` patch. See `recommendations/remaining-issues.md`.

### NuGet (backend)

- `dotnet list package --vulnerable --include-transitive`: **no vulnerable packages** in the API or the test project.
- Direct dependency: `Microsoft.EntityFrameworkCore.SqlServer` `10.0.*` (resolved to 10.0.15). EF Core 11.0.1 exists. That's a major version with breaking changes, so it wasn't upgraded. The `10.0.*` range already picks up the 10.0 security patches at each restore.

### Static analysis (.NET analyzers, all rules on)

- **Security rules (CA2100 SQL injection, CA3xxx injection and XSS, CA5xxx cryptography and deserialization): no warnings.**
- What it did report is design and style, not security: CA2007 `ConfigureAwait` (1,250, not relevant to ASP.NET Core), CA1515 internal types (336), CA1062 argument null checks, CA1002 `List<T>` in public APIs, CA1308 `ToLowerInvariant` (used for e-mail normalisation, intentional), CA1305 culture in `TimeOnly.Parse` in the demo import (the input is the app's own fixed format).
- Nothing was changed for these. They don't affect behaviour or security.

## Secrets scan

A regular-expression scan (`quality-assurance/security/tools/secrets-scan.py`) of the working tree and of every commit in the git history (`--history`), looking for private keys, cloud keys, JWTs, connection strings with passwords, tokens and `password=` assignments. Matches are masked in its output.

- **No keys, tokens, JWTs, private keys or connection strings with passwords**, in the tree or in the history.
- The `password=` matches are code identifiers and test inputs (false positives).
- `database/scripts/04-starting-data.sql` (and its history) holds PBKDF2 hashes (600,000 rounds, salted) of the published site's starting password. They aren't secrets by themselves, but the starting password is shared by every new account. That is the High finding in `vulnerabilities.md` (V-01).
- Gitleaks, which the brief named, isn't installed. The scan above checks the same kinds of secrets with fewer rules.

## Re-run

```bash
cd frontend && npm audit && npm audit --omit=dev
cd backend && dotnet list package --vulnerable --include-transitive
python quality-assurance/security/tools/secrets-scan.py --history
```
