# Benchmark Methodology

- **Harness**: `backend/tests/benchmark-runner.ts` driving headless Microsoft Edge (`msedge.exe`) via Playwright against an isolated `intentflow_test` PostgreSQL 16 database and production-built frontend (`frontend/dist`) proxied to the Express API.
- **Provider Mode**: Deterministic Replay Provider (`5 ms` fixed latency) so measurements reflect real UI/browser/API/PostgreSQL overhead without external LLM network variance.
- **Experimental Design**: Scenarios 01–04 executed for `3` trials per method (`MANUAL` vs `INTENT`, `24` total trials) in alternating order (`MANUAL` then `INTENT`) with canonical database state reset (`resetMutableState()`) before every trial.
- **Metrics**:
  - `elapsedMs`: monotonic `performance.now()` from initial page navigation to verified completion state (`PASSED` verification panel or confirmed report/PO/product state).
  - `interactionCount`: genuine user interactions (clicks, fills, selects, form submissions).
  - `navigationCount`: full route navigations required.
  - `verified`: PostgreSQL/artifact state check after trial completion.
- **Verification**: `backend/tests/verify-benchmarks.ts` (`npm run benchmark:verify`) validates `docs/benchmarks/benchmark-results.json` against `benchmarkReportSchema` and enforces `trialsPerMethod >= 3` and `100%` verified trials.
