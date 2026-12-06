# Benchmark Results (Phase 15-E Run)

Generated: `2026-12-06T18:50:23.006Z`

Baseline commit: `919b6c7a1c69707fdeb244980938f3f9b5649cd6`

Environment: Microsoft Edge (Playwright headless), PostgreSQL 16 (`intentflow_test`), Deterministic Replay Provider (`5 ms` fixed latency), `3` trials per method (`24/24` passed).

| Scenario | Comparable | Manual Interactions | Intent Interactions | Interaction Reduction | Manual Median (ms) | Intent Median (ms) | Time Reduction | Speedup | Pass Rate (M / I) |
| --- | :---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| S01: Failed Payments Analysis & CSV | Yes | 6 | 4 | +33.3% | 1195.0 | 1850.8 | -54.9% | 0.65x | 100% / 100% |
| S02: Low-Stock Restock Draft POs | Yes | 6 | 4 | +33.3% | 1282.8 | 2071.8 | -61.5% | 0.62x | 100% / 100% |
| S03: Premium Skincare +10% Price Update | Yes | 7 | 4 | +42.9% | 1240.4 | 1549.9 | -25.0% | 0.80x | 100% / 100% |
| S04: Nov vs Oct 2026 Sales Comparison | Yes | 2 | 3 | -50.0% | 1061.1 | 1756.3 | -65.5% | 0.60x | 100% / 100% |

## Interpretation and Limitations

- Every scenario passed all three manual and all three intent trials against its independent database/UI/CSV oracle (`24/24` trials, `100%` pass rate). `npm run benchmark:verify` confirmed `24` unique trials, `3` trials per method per scenario, exact CSV/JSON parity, and four comparable scenarios.
- Across the `12` trials per mode, manual required `63` interactions and intent required `45` (`28.6%` fewer overall).
- Intent was slower in all four measured scenarios (`0.60x`–`0.80x` speedup); this benchmark does not establish a time-saving claim.
- **`NFR-012` Status: NOT MET** (`28.6%` vs `70%` target). See [WORKFLOW_EFFICIENCY_ANALYSIS.md](./WORKFLOW_EFFICIENCY_ANALYSIS.md) for the mathematical lower-bound proof.
- Deterministic Replay timings use a fixed `5 ms` provider latency and do not represent live Gemini inference latency.

Raw artifacts: [benchmark-results.json](./benchmark-results.json) and [benchmark-results.csv](./benchmark-results.csv). Method details: [BENCHMARK_METHODOLOGY.md](./BENCHMARK_METHODOLOGY.md).
