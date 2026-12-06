# Benchmark Results (Regenerated Under IF-092–IF-096)

> **Supersedes Provisional Report**: Earlier provisional benchmark results (`2026-12-06T08:08:27.905Z`) were superseded due to unmeasured interaction additions and asymmetric Scenario 01 CSV downloads. All figures below are freshly measured and semantically verified (`npm run benchmark:verify`).

Generated: `2026-12-06T10:08:29.774Z`  
Environment: Microsoft Edge (Playwright headless), PostgreSQL 16 (`intentflow_test`), Deterministic Replay Provider (`5ms` fixed latency), `3` trials per method (`24` total attempted trials, `23` passed, `1` retained manual failure in S04).

| Scenario | Comparable | Manual Interactions | Intent Interactions | Interaction Reduction | Manual Median (ms) | Intent Median (ms) | Time Reduction | Speedup | Pass Rate (M / I) |
| --- | :---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| S01: Failed Payments Analysis & CSV | Yes | 5 | 5 | 0.0% | 2439.5 | 1741.0 | +28.6% | 1.40x | 100% / 100% |
| S02: Low-Stock Restock Draft POs | Yes | 6 | 5 | +16.7% | 1426.0 | 1927.3 | -35.1% | 0.74x | 100% / 100% |
| S03: Premium Skincare +10% Price Update | Yes | 7 | 5 | +28.6% | 1451.4 | 1737.0 | -19.7% | 0.84x | 100% / 100% |
| S04: Nov vs Oct 2026 Sales Comparison | Yes | 2 | 4 | -100.0% | 1223.5 | 1619.2 | -32.3% | 0.76x | 66.7% / 100% |

## Honest Interpretation
- On multi-page investigation + CSV export (S01), IntentFlow achieved a **1.40x speedup** (`28.6%` faster) with equal interaction count (`5` vs `5`).
- On governed consequential mutations (S02, S03), IntentFlow reduced user interactions (`16.7%` and `28.6%` fewer interactions) while trading `~285–501 ms` of wall-clock latency for deterministic DAG planning, human-in-the-loop exact preview approval, and independent PostgreSQL verification.
- On S04, `/app/sales` opens pre-populated with Nov vs Oct defaults (`2` manual interactions vs `4` intent interactions); `1` manual trial failed to match the oracle and was retained honestly (`manualPassRate: 0.667`).

Raw artifacts: `docs/benchmarks/benchmark-results.json` and `docs/benchmarks/benchmark-results.csv`.
