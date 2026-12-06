# Benchmark Results (Post-Optimization IF-092–IF-101 Run)

Generated: `2026-12-06T18:00:44.380Z`

Baseline commit: `3ba2a6a7a03abfc6f90474db02546f3c3da1f29b`

Local source patch SHA-256: `252711c093eda32b1473c9a70b4dc54e600edad2a32b6d98e0c98915134f141d` (includes uncommitted Phase 15 workflow optimization changes).

Environment: Microsoft Edge (Playwright headless), PostgreSQL 16 (`intentflow_test`), Deterministic Replay Provider (`5 ms` fixed latency), `3` trials per method (`24/24` passed).

| Scenario | Comparable | Manual Interactions | Intent Interactions | Interaction Reduction | Manual Median (ms) | Intent Median (ms) | Time Reduction | Speedup | Pass Rate (M / I) |
| --- | :---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| S01: Failed Payments Analysis & CSV | Yes | 6 | 4 | +33.3% | 1126.4 | 1807.1 | -60.4% | 0.62x | 100% / 100% |
| S02: Low-Stock Restock Draft POs | Yes | 6 | 4 | +33.3% | 1161.6 | 1531.7 | -31.9% | 0.76x | 100% / 100% |
| S03: Premium Skincare +10% Price Update | Yes | 7 | 4 | +42.9% | 1159.8 | 1428.5 | -23.2% | 0.81x | 100% / 100% |
| S04: Nov vs Oct 2026 Sales Comparison | Yes | 2 | 3 | -50.0% | 1030.1 | 1230.0 | -19.4% | 0.84x | 100% / 100% |

## Interpretation and Limitations

- Every scenario passed all three manual and all three intent trials against its independent database/UI/CSV oracle (`24/24` trials, `100%` pass rate). The semantic verifier (`npm run benchmark:verify`) confirmed `24` unique trials, `3` trials per method per scenario, exact CSV/JSON parity, and four comparable scenarios.
- Across the `12` trials per mode, manual required `63` interactions and optimized intent required `45` (**`28.6%` fewer overall**, improved from `9.5%` / `57` interactions at handover by removing the manual `"Execute workflow"` click via safe auto-orchestration). S04 remains a counterexample: its pre-populated manual form takes `2` interactions while intent takes `3`.
- Intent was slower in all four measured scenarios (`0.62x`–`0.84x` speedup); this benchmark does not establish a time-saving claim.
- These interaction results still do **not** meet the documented `NFR-012` target of at least `70%` step reduction (`28.6%` vs `70%`), which is mathematically unreachable on these 4 tasks without removing mandatory human approvals or equivalent-task CSV downloads (see [WORKFLOW_EFFICIENCY_ANALYSIS.md](./WORKFLOW_EFFICIENCY_ANALYSIS.md)).
- Deterministic Replay timings use a fixed `5 ms` provider latency and do not represent live Gemini inference latency.

Raw artifacts: [benchmark-results.json](./benchmark-results.json) and [benchmark-results.csv](./benchmark-results.csv). Method details: [BENCHMARK_METHODOLOGY.md](./BENCHMARK_METHODOLOGY.md).
