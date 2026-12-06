# Benchmark Results

Generated: `2026-12-06T08:08:27.905Z`  
Environment: Microsoft Edge (Playwright headless), PostgreSQL 16 (`intentflow_test`), Deterministic Replay Provider, `3` trials per method (`24` total trials, `100%` passed and verified).

| Scenario | Manual Median (ms) | Intent Median (ms) | Speedup | Manual Interactions | Intent Interactions | Interaction Reduction | Pass Rate |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| S01: Failed Payments Analysis & CSV | 2040.5 | 1463.1 | 1.39x | 5 | 3 | 40.0% | 100% / 100% |
| S02: Low-Stock Restock Draft POs | 1177.2 | 1777.3 | 0.66x | 5 | 4 | 20.0% | 100% / 100% |
| S03: Premium Skincare +10% Price Update | 1119.2 | 1663.7 | 0.67x | 6 | 4 | 33.3% | 100% / 100% |
| S04: Nov vs Oct 2026 Sales Comparison | 1026.9 | 1449.1 | 0.71x | 5 | 3 | 40.0% | 100% / 100% |

## Interpretation
- IntentFlow consistently reduced human UI interactions across all 4 scenarios (`20.0%`–`40.0%` reduction) and achieved `1.39x` wall-clock speedup on multi-page Scenario 01 (Payments -> Reports -> CSV download).
- On mutating Scenarios 02 and 03, IntentFlow's wall-clock time (`1.66s`–`1.78s`) includes mandatory intent interpretation, deterministic DAG planning, human-in-the-loop exact preview approval, and independent PostgreSQL state verification, trading ~`0.55s`–`0.60s` of orchestration overhead for full auditability and verification guarantees.

Raw artifacts: `docs/benchmarks/benchmark-results.json` and `docs/benchmarks/benchmark-results.csv`.
