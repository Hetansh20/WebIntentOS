# Benchmark Integrity Remediation Report (`IF-092`–`IF-101`)

## Why Earlier Provisional Benchmarks Were Superseded
The initial Phase 15 benchmark run (`2026-12-06T08:08:27.905Z`) contained methodology defects identified by independent source review:
1. Unmeasured interaction additions (`interactions + 2`, `interactions + 4`).
2. Unconditional success flags (`passed: true, verified: true`, `async () => true`).
3. Asymmetric CSV download coverage in Scenario 01 (manual downloaded CSV, intent did not).
4. Schema-only verification in `verify-benchmarks.ts` without recomputing summaries or checking trace/CSV consistency.
5. CWD-sensitive benchmark artifact resolution in `BenchmarksService`.

## Remediation Summary

| Finding | Correction Implemented | Verification | Disposition |
| --- | --- | --- | --- |
| `IF-092` Actual Interaction Counting | Replaced manual `+ 2` / `+ 4` additions with `TrialRecorder.performInteraction()` in `backend/tests/benchmark-runner.ts`; `interactionCount` equals `interactionTrace.length`. | `benchmark-results.json` trace lengths & `benchmark-verifier.unit.test.ts` | `FIXED` |
| `IF-093` Independent Correctness | Removed all unconditional `passed: true` and `async () => true`; added DB + downloaded CSV + UI oracles for all 4 scenarios across both methods, distinguishing `appBenchmarkOraclePassed` from `appInternalVerified`. | `benchmark-runner.ts` (`24` trials, including `1` retained manual failure in S04) | `FIXED` |
| `IF-094` Equivalent Tasks & Timing | Both methods start from `/app/overview`, wait for full asynchronous commit/download, download real CSV bytes in S01, use `threshold=10` in S02, and select `skincare` + `Premium` (`true`) + `10%` in S03. | `docs/benchmarks/benchmark-results.json` | `FIXED` |
| `IF-095` Semantic Artifact Verifier | Created `backend/src/modules/benchmarks/benchmark-validator.ts` recomputing medians, mins, maxes, reductions, speedup, pass rates, trace lengths, and JSON/CSV parity. | `backend/tests/benchmark-verifier.unit.test.ts` (`3/3`) & `npm run benchmark:verify` | `FIXED` |
| `IF-096` Production-Safe Packaging | `backend/package.json` build copies `benchmark-results.json` to `dist/assets/benchmark-results.json`; `BenchmarksService` supports `BENCHMARK_ARTIFACT_PATH` and packaged assets independent of CWD. | Tested loading from `$env:TEMP` (`available: true, trials: 24`) & missing/invalid unit tests | `FIXED` |

## Follow-up Remediation (`IF-097`–`IF-101`)

| Finding | Correction | Verification | Disposition |
| --- | --- | --- | --- |
| `IF-097` Semantic sales evidence mismatch | Corrected the oracle to respect the two existing response contracts (`Oct 2026` / `Nov 2026` for the manual endpoint; `Period A` / `Period B` for the workflow action). JSON object property order is now compared structurally while ranked arrays remain order-sensitive. | Regression test with both label contracts and reordered object properties; final benchmark `24/24` passed; `benchmark:verify` passed. | `FIXED` |
| `IF-098` Scenario correctness evidence | Retained independent DB/UI/CSV evidence for payments, purchase orders, price updates, and sales; final S04 comparison checks both period metrics, delta, ranking rule, and exact top five. | Final benchmark: `3/3` passing trials per method in all four scenarios; semantic JSON/CSV parity verified. | `FIXED` |
| `IF-099` Manual payment date parity | Added exact `Asia/Kolkata` date-time inputs to failed-payment analysis and converted entered local times to UTC instants before submission. | Edge browser request used `2026-11-25T12:00:00.000Z`–`2026-12-02T12:00:00.000Z`; API returned 8 failures totaling `₹73,794.00`; no post-login console issues. | `FIXED` |
| `IF-100` Historical workflow authorization | Kept history projection fail-closed for missing/unknown action IDs and sanitized persisted history fields; authorization remains owner/permission scoped. | Focused unit tests and final PostgreSQL `test:db`: `14/14` suites, `60/60` tests passed. | `FIXED` |
| `IF-101` Live Gemini evidence binding | Binds the result to one exact provider invocation, objective, owner, completed workflow, persisted verification run, mandatory-goal coverage, and an independent sales database oracle. | One real `gemini-2.5-flash` browser run completed with `PASSED` verification, all mandatory goals covered, six audit events, and `salesOraclePassed: true`. | `FIXED` |

### IF-096 Reverification and Acceptance Note

After the final semantic-validator changes, the production backend was rebuilt and the packaged artifact was loaded from the system temporary directory (outside the repository): `available: true`, `24` trials, `4` scenarios. Missing/invalid artifact behavior remains covered by the focused unit suite.

The final benchmark is correct and fully passing, but it does not meet the documented `NFR-012` target of `70%` interaction/step reduction: the measured aggregate reduction is `9.5%`, with Intent slower in each scenario. This is recorded as an unmet acceptance target rather than hidden by the passing-trial status.
