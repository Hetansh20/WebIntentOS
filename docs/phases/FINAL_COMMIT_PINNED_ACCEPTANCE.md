# Final Commit-Pinned Acceptance Report

**Date:** 2026-12-06  
**Disposition:** **NO-GO for product/release acceptance**  
**Phase:** 15 remediation; Phase 16 remains not started and unauthorized

## Acceptance Decision

The P0 `NFR-012` benchmark target is not met: the latest deterministic benchmark measured `9.5%` aggregate interaction reduction, against the required `70%`. Intent was slower in all four scenarios. Multi-call live Gemini quota resilience is also unverified. These are unresolved P0 acceptance conditions, so successful tests do not establish release readiness. No waiver is assumed.

## Commit and Artifact Provenance

| Evidence | Value |
|---|---|
| Repository `HEAD` / benchmark `sourceCommit` | `796409362b7cd8fe85958625a5a142eb6e74f8c5` |
| Worktree | Contains uncommitted source and documentation changes; this is not a clean commit-only run |
| Benchmark local source patch SHA-256 | `b715836239b661c08c7d8a2faf9c31e465ba459e707209aef2b9e3aa218ef02e` |
| Benchmark generated at | `2026-12-06T15:02:45.823Z` |
| Fixture / reference clock | `intentflow-canonical-v1` / `2026-12-02T12:00:00.000Z` |
| Verification | `npm run benchmark:verify` returned `verified: true`, four scenarios, 24 trials, three trials per method |

The local source patch fingerprint is recorded separately from `sourceCommit`; it must not be described as a clean run of the commit alone.

## Background Process Investigation

- The earlier shell named **“Start API against guarded test database for browser validation”** (shell 62) ran `npm run dev`, a persistent API development server, on port `4000` using the isolated `intentflow_test` database. It was responsive and healthy, not a stuck finite operation. No active Playwright test or benchmark runner depended on it, and no database locks or unfinished requests were found.
- That temporary server was stopped with SIGINT. The original process ID was not retained in the available session evidence and is intentionally not guessed.
- Root cause: a persistent development server was being treated as a bounded command whose natural completion was expected. In addition, both test runners originally started servers/browser resources before entering `try/finally`, so startup failures could bypass cleanup.
- Both runners now start resources inside `try/finally` and use the shared loopback server lifecycle helper. Regression tests cover successful close and port-collision cleanup.
- After the latest benchmark completed, ports `4000`, `4114`, `4116`, `5180`, and `5181` had no listeners; no matching IntentFlow benchmark, live-runner, Playwright, or API test processes remained. PostgreSQL, Docker, and unrelated processes were not terminated.

## Latest Benchmark Results

| Scenario | Manual interactions | Intent interactions | Reduction | Manual median (ms) | Intent median (ms) | Speedup |
|---|---:|---:|---:|---:|---:|---:|
| S01 Failed Payments Analysis & CSV | 6 | 5 | +16.7% | 1246.9 | 1613.7 | 0.77x |
| S02 Low-Stock Restock Draft POs | 6 | 5 | +16.7% | 1273.5 | 1779.2 | 0.72x |
| S03 Premium Skincare +10% Price Update | 7 | 5 | +28.6% | 1228.6 | 1699.8 | 0.72x |
| S04 Nov vs Oct 2026 Sales Comparison | 2 | 4 | -100.0% | 1071.7 | 1483.9 | 0.72x |
| **Aggregate** | **63** | **57** | **9.5%** | — | — | — |

All 24 deterministic trials passed their independent oracles. These replay-provider timings are not live Gemini latency measurements.

## Verification Performed in This Audit

| Command/check | Result |
|---|---|
| `npm test` | Passed: shared 10/10, backend 171/171, frontend 25/25 (206 total). The backend command now includes the payment CSV and server lifecycle regression suites. |
| `npm run typecheck` | Passed for shared, backend, and frontend. |
| `npm run lint` | Passed. |
| `npm run benchmark:run` | Passed; regenerated the 24-trial artifact. It also completed the production build. |
| `npm run benchmark:verify` | Passed with `verified: true`. |
| `npm run format:check` | Passed across the repository after documentation reconciliation. |

The PostgreSQL integration and canonical browser acceptance runs recorded in the earlier Phase 15 reports were not repeated during this audit. The live Gemini runner was not executed: doing so would make another external provider call. Its new assertions for unresolved approvals/clarifications and rendered sales rows are typechecked but remain unverified in a live Gemini browser run.

## Remaining Acceptance Conditions

1. Meet or obtain an explicit owner decision on the P0 `NFR-012` 70% interaction-reduction target. The measured result remains 9.5%.
2. Verify multi-call live Gemini quota resilience; this audit intentionally did not repeat the live provider call.
3. Do not start Phase 16, deploy, commit, or push without explicit authorization.

Detailed measured tables are in [BENCHMARK_RESULTS.md](../benchmarks/BENCHMARK_RESULTS.md). The current phase status is in [PROJECT_STATUS.md](../../PROJECT_STATUS.md).
