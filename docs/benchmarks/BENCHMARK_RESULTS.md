# Benchmark Results (Final IF-092–IF-101 Run)

Generated: `2026-12-06T15:02:45.823Z`

Source commit: `796409362b7cd8fe85958625a5a142eb6e74f8c5`

Local source patch SHA-256: `b715836239b661c08c7d8a2faf9c31e465ba459e707209aef2b9e3aa218ef02e` (the run includes uncommitted source changes).

Environment: Microsoft Edge (Playwright headless), PostgreSQL 16 (`intentflow_test`), Deterministic Replay Provider (`5 ms` fixed latency), `3` trials per method (`24/24` passed).

| Scenario | Comparable | Manual Interactions | Intent Interactions | Interaction Reduction | Manual Median (ms) | Intent Median (ms) | Time Reduction | Speedup | Pass Rate (M / I) |
| --- | :---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| S01: Failed Payments Analysis & CSV | Yes | 6 | 5 | +16.7% | 1246.9 | 1613.7 | -29.4% | 0.77x | 100% / 100% |
| S02: Low-Stock Restock Draft POs | Yes | 6 | 5 | +16.7% | 1273.5 | 1779.2 | -39.7% | 0.72x | 100% / 100% |
| S03: Premium Skincare +10% Price Update | Yes | 7 | 5 | +28.6% | 1228.6 | 1699.8 | -38.4% | 0.72x | 100% / 100% |
| S04: Nov vs Oct 2026 Sales Comparison | Yes | 2 | 4 | -100.0% | 1071.7 | 1483.9 | -38.5% | 0.72x | 100% / 100% |

## Interpretation and Limitations

- Every scenario passed all three manual and all three intent trials against its independent database/UI/CSV oracle. The semantic verifier confirmed `24` unique trials, `3` trials per method per scenario, exact CSV/JSON parity, and four comparable scenarios.
- Across the `12` trials per mode, manual required `63` interactions and intent required `57` (`9.5%` fewer overall). S04 is a counterexample: its pre-populated manual form takes `2` interactions while intent takes `4`.
- Intent was slower in all four measured scenarios (`0.69x`–`0.77x` speedup); this benchmark does not establish a time-saving claim.
- These interaction results do **not** meet the documented `NFR-012` target of at least `70%` step reduction; measured interactions are the benchmark's proxy for user steps. Treat the results as an honest functional comparison, not proof that the benchmark target was achieved.
- Deterministic Replay timings use a fixed `5 ms` provider latency and do not represent live Gemini inference latency.

Raw artifacts: [benchmark-results.json](./benchmark-results.json) and [benchmark-results.csv](./benchmark-results.csv). Method details: [BENCHMARK_METHODOLOGY.md](./BENCHMARK_METHODOLOGY.md).
