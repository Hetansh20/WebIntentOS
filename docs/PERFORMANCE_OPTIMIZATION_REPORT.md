# Performance Optimization Report (Phase 15-E & 15-F)

## 1. Baseline Profiling vs. Post-Optimization Measurements

| Metric | Baseline (Before Phase 15-E) | After Phase 15-E | After Phase 15-F | Delta (vs. Pre-15-E / 15-F) |
|---|---:|---:|---:|---|
| `GET /api/v1/workflows/:id` per workflow | `3.16` (`60` across `19` workflows in `steps/5191`) | `2.00` (`24` across `12` benchmark workflows) | `2.00` (plus `IF-103A` deferred SSE flush) | **-36.7%** |
| Frontend entry JS (`dist/assets/index-*.js`) | `637.11 kB` (`192.62 kB` gzip) | `104.55 kB` (`31.21 kB` gzip) | `121.87 kB` (`35.70 kB` gzip, includes Global Composer) | **-80.9%** initial entry chunk |
| `IntentWorkspacePage` JS chunk | `287.11 kB` (`92.97 kB` gzip) | `50.07 kB` (`11.72 kB` gzip) | `41.97 kB` (`9.53 kB` gzip) + lazy `vendor-xyflow` (`190.65 kB`) | **-85.4%** workspace route chunk |
| Cold Overview / Cold Intent median (`profile-phase15f.ts`) | — | `914.5 ms` / `870.7 ms` (`e374567`) | **`450.6 ms` / `424.0 ms`** | **-50.7% / -51.3%** |
| Aggregate Intent Interactions (4 scenarios × 3 trials) | `57` (`9.5%`) | `45` (`28.6%`) | **`33` (`47.62%` reduction vs `63` manual)** | **-42.1%** vs pre-15-E |
| Benchmark Pass Rate (`benchmark:run`) | `24/24` (`100%`) | `24/24` (`100%`) | **`24/24` (`100%`)** | Preserved |

## 2. Implemented Optimizations
1. **SSE + Imperative Request Coalescing (`IntentWorkspacePage.tsx`)**: Added `imperativeInFlightRef` so SSE `workflow.snapshot` and `workflow.state_changed` events skip redundant `GET /workflows/:id` calls while `submit()`, `execute()`, `handleApprove()`, `handleReject()`, `handleClarifySubmit()`, or `handleRecover()` is actively driving the workflow; `workflow.terminal` skips refetching when `detailRef.current` is already terminal.
2. **Memoization (`IntentWorkspacePage.tsx`)**: Memoized `detailSteps`, `planSteps`, `graphSteps`, and `resultEntries` with `React.useMemo` (preserving React Compiler compatibility) to prevent unnecessary React Flow and Recharts re-renders.
3. **Bundle Code-Splitting (`frontend/vite.config.ts` & `IntentWorkspacePage.tsx`)**: Lazy-loaded `WorkflowGraphPanel` (`@xyflow/react`) via `React.lazy` + `Suspense` and added `manualChunks` for `vendor-react`, `vendor-charts`, `vendor-xyflow`, `vendor-query`, and `vendor-icons`.

4. **Global Intent Access & Shared Coordinator (Phase 15-F)**: Extracted `WorkflowCoordinatorContext`, added `GlobalIntentComposerModal` (`Ctrl+J` / header trigger / `Ctrl+K` palette) and `DashboardObjectiveComposer` (`#dashboard-intent-objective` on `/app/overview`), eliminating the mandatory navigation step and raising aggregate interaction reduction to **`47.62%`**.
5. **Synchronous `ResultRenderer` & `IF-102A`/`IF-103A` Reliability (Phase 15-F)**: Kept `ResultRenderer` synchronous to avoid post-completion flicker, fixed `IF-102A` non-passing verification retry, and added `IF-103A` deferred SSE refresh flush.

## 3. Remaining Bottlenecks & Unmet Targets
- **Deterministic Replay Speedup**: Intent mode is now faster than manual in all 4 scenarios (`1.02x`–`1.23x` speedup) under the `5 ms` deterministic replay provider, though these timings do not include live Gemini inference latency.
- **`NFR-012` (`>= 70%` step reduction)**: Remains **NOT MET** (`47.62%` vs `70%`), as `11` interactions per 4-scenario cycle (`33` across 3 trials) is the mathematical floor under mandatory human approvals and equivalent-task CSV download rules.
