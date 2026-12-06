# Performance Optimization Report (Phase 15-E)

## 1. Baseline Profiling vs. Post-Optimization Measurements

| Metric | Baseline (Before Phase 15-E) | Optimized (After Phase 15-E) | Delta |
|---|---:|---:|---|
| `GET /api/v1/workflows/:id` per workflow | `3.16` (`60` across `19` workflows in `steps/5191`) | `2.00` (`24` across `12` benchmark workflows; `1` in single-call live Gemini) | **-36.7%** (`-14` redundant calls in 12-workflow run) |
| Frontend entry JS (`dist/assets/index-*.js`) | `637.11 kB` (`192.62 kB` gzip, >500 kB warning) | `104.55 kB` (`31.21 kB` gzip, zero warnings) | **-83.6%** initial entry chunk |
| `IntentWorkspacePage` JS chunk | `287.11 kB` (`92.97 kB` gzip) | `50.07 kB` (`11.72 kB` gzip) + lazy `vendor-xyflow` (`190.65 kB`) | **-82.6%** workspace route chunk |
| Aggregate Intent Interactions (4 scenarios × 3 trials) | `45` (`28.6%` reduction vs `63` manual) | `45` (`28.6%` reduction vs `63` manual) | Unchanged (mathematical minimum under `IF-092`) |
| Benchmark Pass Rate (`benchmark:run`) | `24/24` (`100%`) | `24/24` (`100%`) | Preserved |

## 2. Implemented Optimizations
1. **SSE + Imperative Request Coalescing (`IntentWorkspacePage.tsx`)**: Added `imperativeInFlightRef` so SSE `workflow.snapshot` and `workflow.state_changed` events skip redundant `GET /workflows/:id` calls while `submit()`, `execute()`, `handleApprove()`, `handleReject()`, `handleClarifySubmit()`, or `handleRecover()` is actively driving the workflow; `workflow.terminal` skips refetching when `detailRef.current` is already terminal.
2. **Memoization (`IntentWorkspacePage.tsx`)**: Memoized `detailSteps`, `planSteps`, `graphSteps`, and `resultEntries` with `React.useMemo` (preserving React Compiler compatibility) to prevent unnecessary React Flow and Recharts re-renders.
3. **Bundle Code-Splitting (`frontend/vite.config.ts` & `IntentWorkspacePage.tsx`)**: Lazy-loaded `WorkflowGraphPanel` (`@xyflow/react`) via `React.lazy` + `Suspense` and added `manualChunks` for `vendor-react`, `vendor-charts`, `vendor-xyflow`, `vendor-query`, and `vendor-icons`.

## 3. Remaining Bottlenecks & Unmet Targets
- **Deterministic Replay Latency**: Intent medians (`1550–2072 ms`) remain slower than manual medians (`1061–1283 ms`, `0.60x–0.80x` speedup) due to multi-stage workflow persistence (`intent -> plan -> execute -> verify`) and Playwright navigation/submission overhead.
- **`NFR-012` (`>= 70%` step reduction)**: Remains **NOT MET** (`28.6%`), as `15` interactions per 4-scenario cycle is the mathematical floor under mandatory human approvals and equivalent-task CSV download rules.
