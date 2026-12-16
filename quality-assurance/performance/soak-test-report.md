# Soak test report

Date: 2026-12-15. Same set-up as `load-test-report.md`, on the optimized build (Opt 2 + the concurrency fix).

## Scenario

50 virtual users (5% Managers) for **10 minutes** without pause, 1 s think time: sign-in once, then portal loads, session checks, comments and notification reads. The run is split into four 2.5-minute windows to show any drift. Raw data: `results/soak.json`, `results/soak-monitor.csv`.

## Results

| Window | Requests | rps | p50 | p95 | p99 | `/api/data` p50 / p95 | Errors |
|---|---|---|---|---|---|---|---|
| 0–2.5 min | 2,590 | 17.3 | 84 ms | 4.3 s | 14.8 s | 2.7 s / 8.5 s | 0 |
| 2.5–5 min | 3,085 | 20.6 | 83 ms | 3.5 s | 6.5 s | 2.5 s / 4.1 s | 0 |
| 5–7.5 min | 3,073 | 20.5 | 83 ms | 3.5 s | 6.3 s | 2.5 s / 4.0 s | 0 |
| 7.5–10 min | 3,087 | 20.6 | 81 ms | 3.7 s | 5.7 s | 2.7 s / 4.1 s | 0 |
| **Total** | **11,835** | | | | | | **0** |

The first window includes the 50 sign-ins at the start (PBKDF2), which explains its higher p95/p99.

| Quarter (monitor) | API memory avg / max | API threads | API CPU | SQL Server CPU | SQL Server memory |
|---|---|---|---|---|---|
| 1 | 497 / 729 MB | 45 | 33% | 48% | 715 MB |
| 2 | 502 / 560 MB | 38 | 34% | 51% | 719 MB |
| 3 | 499 / 585 MB | 39 | 33% | 49% | 718 MB |
| 4 | 491 / 553 MB | 39 | 31% | 46% | 717 MB |
| After the run | 481 MB | 38 | 0% | 0% | 718 MB |

## Analysis

- **No degradation over time:** throughput and latency are flat from the second window on (20.5 rps, p95 ≈ 3.5–3.7 s).
- **No memory leak:** the API's working set stays at ~500 MB throughout and is 481 MB after the run; thread count is stable (38–45). SQL Server's memory is flat (its buffer pool is capped by Express at ~1.4 GB).
- **No errors and no server exceptions** in the API's log for the whole run.
- The machine was 87–96% busy during the run (API + SQL Server + generator on one laptop), so this is a sustained heavy load rather than a light one.

## Limitations

- 10 minutes, not hours: long enough to show steady state and any fast leak, not slow growth over days (for example session or login-attempt rows, which are never cleaned up: see `recommendations/remaining-issues.md`).
- The frontend's memory over a long session is covered separately in `frontend-performance-report.md`.
