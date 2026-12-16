# Spike test report

Date: 2026-12-15. Same set-up as `load-test-report.md` (Production-mode API on the 10,000-task synthetic database, one laptop), on the optimized build (Opt 2).

## Scenario

`load-test.mjs --stages "10:45,150:60,10:60" --think 1000 --mix 0.05`: 10 virtual users for 45 s, then a sudden jump to 150 (140 new users signing in at once), held 60 s, then back to 10 for 60 s. Raw data: `results/spike.json`, `results/spike-monitor.csv`.

## Results

| Phase | Requests | rps | All p50 / p95 | `/api/data` p50 / p95 | Errors |
|---|---|---|---|---|---|
| 10 users (before) | 304 | 6.8 | 9 ms / 0.56 s | 0.40 s / 1.0 s | 0 |
| **150 users (spike)** | 709 | 11.8 | 0.19 s / 16.7 s | 15.7 s / 16.9 s | **0** |
| 10 users (after) | 514 | 8.6 | 0.34 s / 15.1 s | 0.84 s / 15.2 s | 0 |

Monitor during the spike: machine CPU 100%, API CPU up to 93%, SQL Server up to 80%. API memory rose to ~940 MB and fell back to ~340 MB once the spike ended.

## Analysis

- **No request failed**: the 140 sign-ins at once (each ~0.4 s of PBKDF2 CPU) and the portal loads queued up, slowly, but none hit the 30 s timeout.
- **Recovery:** the "after" phase's p95 of 15 s comes from requests started during the spike and finished just after the switch. Within ~15 s of the drop, response times were back to the "before" level (monitor: CPU back under 12% at 13:11:07, memory back to the starting level by 13:11:41).
- No errors, no lasting slowdown, no memory left behind. The system degrades by queueing and recovers on its own.

## Limitations

- Same single laptop for server, database and load generator. A spike to 250+ users wasn't run separately: the stress test (`stress-test-report.md`) already shows where this machine saturates.
