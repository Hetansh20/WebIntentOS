# Benchmark Results (Phase 15-F Run)

Generated: `2026-12-07T04:49:12.972Z`

Baseline commit: `e37456721e9975b195096386a6726646247c2610`

Environment: Microsoft Edge (Playwright headless), PostgreSQL 16 (`intentflow_test`), Deterministic Replay Provider (`5 ms` fixed latency), `3` trials per method (`24/24` passed).

| Scenario | Comparable | Manual Interactions | Intent Interactions | Interaction Reduction | Manual Median (ms) | Intent Median (ms) | Time Reduction | Speedup | Pass Rate (M / I) |
| --- | :---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| S01: Failed Payments Analysis & CSV | Yes | 6 | 3 | +50.0% | 1175.9 | 959.5 | +18.4% | 1.23x | 100% / 100% |
| S02: Low-Stock Restock Draft POs | Yes | 6 | 3 | +50.0% | 1176.7 | 1154.9 | +1.9% | 1.02x | 100% / 100% |
| S03: Premium Skincare +10% Price Update | Yes | 7 | 3 | +57.1% | 1225.8 | 1107.3 | +9.7% | 1.11x | 100% / 100% |
| S04: Nov vs Oct 2026 Sales Comparison | Yes | 2 | 2 | 0.0% | 1061.5 | 864.0 | +18.6% | 1.23x | 100% / 100% |

## Interpretation and Limitations

- Every scenario passed all three manual and all three intent trials against its independent database/UI/CSV oracle (`24/24` trials, `100%` pass rate). `npm run benchmark:verify` confirmed `24` unique trials, `3` trials per method per scenario, exact CSV/JSON parity, and four comparable scenarios.
- Across the `12` trials per mode, manual required `63` interactions and intent required `33` (**`47.62%` fewer overall**).
- Intent was faster in all four measured deterministic replay scenarios (`1.02x`–`1.23x` speedup), though this does not represent live Gemini inference latency.
- **`NFR-012` Status: NOT MET** (`47.62%` vs `70%` target). See [WORKFLOW_EFFICIENCY_ANALYSIS.md](./WORKFLOW_EFFICIENCY_ANALYSIS.md) for the mathematical lower-bound proof.
- Deterministic Replay timings use a fixed `5 ms` provider latency and do not represent live Gemini inference latency.

Raw artifacts: [benchmark-results.json](./benchmark-results.json) and [benchmark-results.csv](./benchmark-results.csv). Method details: [BENCHMARK_METHODOLOGY.md](./BENCHMARK_METHODOLOGY.md).
