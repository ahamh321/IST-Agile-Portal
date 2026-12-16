# End-to-end test report

Date: 2026-12-15.

## Set-up

- **Frontend:** the production build (`ng build`, no demo data or shortcuts), served by `e2e/serve-build.mjs` on port 4300. It serves the static files with `index.html` for deep links, as `web.config` does on IIS, and forwards `/api` to the API.
- **API:** Production mode on the synthetic database `ISTAgilePortal_Perf` (10,000 tasks).
- **Browser:** Playwright (`playwright-core` 1.55.1) driving the installed Chrome, headless. No browser was downloaded, and the project has no e2e framework that could have been reused.
- **Viewports:** the Admin on desktop (1350 × 940); the new engineer on a phone layout (390 × 844, touch).
- **Script:** `e2e/journeys.mjs`. It creates its own person, project and task with a timestamp, so it can be re-run.

## Steps and results (final run)

| # | Step | Result | Time |
|---|---|---|---|
| 1 | Wrong password shows an error and stays on the sign-in page | pass | 4.0 s |
| 2 | The Admin signs in and lands on the dashboard | pass | 3.3 s |
| 3 | The dashboard shows the task counts | pass | 0.04 s |
| 4 | Master data: add a person (engineer) | pass | 4.9 s |
| 5 | Individual permission: allow "Plan sprints" for the new person | pass | 2.9 s |
| 6 | Master data: add a project | pass | 16.8 s³ |
| 7 | Add the new person to the project team | pass | 4.9 s |
| 8 | Create a task and assign it to the new person | pass | 2.9 s |
| 9 | A new person must choose a password first | pass | 3.3 s |
| 10 | The engineer confirms the task (In Progress) | pass | 1.1 s |
| 11 | The engineer comments | pass | 0.1 s |
| 12 | The engineer attaches a file | pass | 0.1 s |
| 13 | The engineer marks the task done | pass | 0.6 s |
| 14 | Access restriction: the engineer can't open Master data (UI) | pass | 1.5 s |
| 15 | Access restriction: the API refuses the engineer a Master data change (403) | pass | 0.02 s |
| 16 | Access restriction: the engineer sees only their own data | pass | 2.0 s |
| 17 | The Admin sees the task done | pass | 2.0 s |
| 18 | Signing out ends the session | pass | 0.2 s |

**18 passed, 0 failed; no JavaScript errors in either browser.** Raw: `e2e/results/journeys.json`.

³ Master data → Projects lists the 312 synthetic projects (a 25,000-pixel page). Adding one re-renders the list.

## How the final result was reached (all runs reported)

| Run | Passed | Failed | Cause | Action |
|---|---|---|---|---|
| 1 | 10 | 8 | Step 7 looked for a checkbox labelled exactly with the person's name; the label also contains the avatar's initials. Steps 8, 10–13 and 17 then had no task | **Test fixed** (substring match on the unique name) |
| 2 | 16 | 2 | Step 13 read the API before the save finished (a "Done" word elsewhere on the page satisfied the wait): test race. Step 18 couldn't find the user-menu button by name on the phone layout | Step 13: **test fixed** (waits for the saved status). Step 18: **app bug**: the button had no accessible name below `md` |
| 3 | **18** | **0** | — | After adding `aria-label` to the user-menu button (`layout/user-menu/user-menu.html`) and rebuilding |

The step 18 failure was a real accessibility defect (also reported by Lighthouse as `button-name`), not a test problem. Screen-reader users on phones heard only "button". It's fixed without any visual change. Run 2's result is kept as `e2e/results/journeys-before-a11y-fix.json`.

## Not covered by E2E

- Sprints, SOPs, meetings, requirements, daily updates, the calendar, the Excel download, Arabic/RTL in a real browser. These are covered by unit and integration tests.
- Browsers other than Chrome; real phones.
