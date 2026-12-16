# Frontend performance report

Date: 2026-12-15. The production build (`ng build`, served by `e2e/serve-build.mjs` the way IIS serves it, `/api` proxied to the Production-mode API) in the installed Chrome, headless.

## Bundle (from `ng build`)

| Item | Size |
|---|---|
| Initial bundle (raw) | 599.8 kB: **over the 500 kB warning budget** (under the 1 MB error budget) |
| Lazy chunks | 40+ (one per page; the largest: dashboard 29 kB, sprints 29 kB, SOPs 29 kB) |
| Transfer on the sign-in page | 65 kB (cached) / 872 kB (first visit, uncompressed by the test server) |

The pages are lazy-loaded already. The initial bundle's size comes from the shell, the store and the translations of both languages. See the recommendations.

## Lighthouse (12.8.2)

Two accounts on the 10,000-task database:

- **an engineer** (266 visible tasks): the typical user;
- **a Manager** (all 10,000 tasks): the extreme.

Desktop uses 10 Mbps / 40 ms and no CPU slowdown; mobile uses Lighthouse's default slow 4G and 4× CPU slowdown. Signed-in pages are reached by signing in through the real form in the same Chrome. Raw: `e2e/results/lighthouse-engineer.json`, `lighthouse-manager.json`.

> The first Lighthouse attempt injected the session instead of signing in. Every signed-in page was redirected to the sign-in page, so those scores were for the sign-in page and are **not** reported. The script now records the final URL and marks such runs invalid.

### Engineer (typical user)

| Page | Perf. desktop / mobile | Accessibility | Best practices | LCP desktop / mobile | CLS | DOM |
|---|---|---|---|---|---|---|
| Sign in | 97 / 100 | 100 | 100 | 1.3 s / 1.5 s | 0 | 44 |
| Tasks (their start page)¹ | 99 / 83 | 96 / 94 | 100 | 0.9 s / 4.5 s | 0 | 271 |

¹ Engineers don't have the dashboard or Projects pages, so `/admin` and `/projects` sent them to `/tasks` (as designed); the results are the same page.

### Manager with 10,000 tasks (extreme)

| Page | Perf. desktop / mobile | Accessibility | LCP desktop / mobile | DOM nodes |
|---|---|---|---|---|
| Sign in | 85 / 99 | 100 | 1.4 s / 1.5 s | 44 |
| Dashboard | 61 / 49 | 93 / 91 | 14.5 s / 88.7 s | 7,567 |
| Tasks | 36 / 37 | 0² / 91 | 14.4 s / 89.2 s | **130,518** |
| Projects | 57 / 45 | 90 / 89 | 14.5 s / 88.8 s | 18,613 |

² Lighthouse's accessibility audit failed on the 130,000-node page (an error, not a score).

The Manager's LCP is the download of the 16.8 MB `/api/data` at the simulated bandwidth (≈ 13.5 s at 10 Mbps; ≈ 85 s on slow 4G). That's the API payload issue (`api-performance-report.md`); compression alone would cut it about 20×.

## Real-browser measurements (no throttling)

`e2e/frontend-measure.mjs`. Raw: `e2e/results/frontend-*.json`.

| Measure | Engineer (10k db) | Manager (10k db) | Manager (100k db) |
|---|---|---|---|
| Sign-in → first page | 2.8 s | 6.3 s | 24.2 s |
| Open `/tasks` (reload) → rows on screen | 0.4 s (0.9 s settled) | **4.4 s** | **68.7 s** |
| Rows rendered | 0 (default tab empty) | 3,000 | 30,000 |
| DOM nodes | 292 | 130,539 | **1,297,540** |
| JS heap | 5.3 MB | 81 MB | **742 MB** |
| Reverse the sort | 0.12 s | 1.8 s | 20.9 s |
| JS event listeners | 73 | 18,087 | 180,087 |

**Finding (performance, open):** the task list renders every matching task, each twice (the table row and the phone card, both in the DOM, ~43 nodes per task). It's fine for hundreds of tasks. At 3,000 visible tasks it takes seconds; at 30,000 it's unusable. Pagination or virtual scrolling (`optimization-recommendations.md` item 4) and sending fewer Done tasks (item 3) fix it. Not changed without approval, since it changes how the list behaves.

## Memory leaks

100 in-app navigations (tasks → dashboard → projects → calendar → tasks, 20 rounds), then forced garbage collection:

| Account | Heap before | Heap after | DOM nodes before / after |
|---|---|---|---|
| Engineer | 5.4 MB | 6.8 MB (+1.4 MB) | 292 / 292 |
| Manager (10k) | 79.8 MB | 88.7 MB (+8.9 MB, +11%) | 130,539 / 130,539 |

- **No DOM leak:** the same node count after 100 page changes.
- **Heap:** grows slightly. It's consistent with caches (computed signals, translations, lazy chunks), not a per-navigation leak of pages: the engineer's +1.4 MB over 100 navigations is 14 kB each.
- **Code review:** the intervals live in app-wide services (`Clock`, the 60 s refresh); `debounced()` cancels on destroy; every list tracks by id. No leaks found.
- **Not proven:** a longer session (hours) wasn't run.

## Core Web Vitals summary

| Vital | Typical user (engineer) | Manager at 10,000 tasks |
|---|---|---|
| LCP | 0.9 s desktop, 4.5 s mobile slow 4G: **good / needs improvement** | 14 s: **poor** (payload size) |
| CLS | 0: **good** | 0: **good** |
| TBT (INP proxy) | low (performance score 99) | high on the task list (1.8 s to re-sort) |

## Accessibility

Lighthouse found two issues on every signed-in page:

1. **The user-menu button has no accessible name on phones.** Its name text is hidden below `md`, so a screen reader announced only "button" (`button-name`). The E2E journey's sign-out step couldn't find it by name either. **Fixed:** `[attr.aria-label]="current.name"` in `layout/user-menu/user-menu.html` (no visual change). Verified: the journey's "Signing out" step now passes on the phone layout (it failed before the fix), and the 526 frontend tests pass.
2. **Low contrast:** the small note at the bottom of the sidebar (`sidebar-footer.ts`, `text-[11px] text-slate-400` on white) is below the WCAG AA ratio (`color-contrast`). **Not changed:** it's a visual change. Proposed: `text-slate-500` (`dark:text-slate-400`).

## Limitations

- Headless Chrome on the development laptop; no real phones; no Firefox/Safari.
- Lighthouse's simulated throttling, not a real network.
- The test server doesn't compress; IIS may (see the API report).
