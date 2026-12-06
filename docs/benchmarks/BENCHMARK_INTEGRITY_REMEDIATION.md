# Benchmark Integrity Remediation Report (`IF-092`–`IF-096`)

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
