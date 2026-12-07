# Controlled Performance Profile (Phase 15-F)

**Date**: 2026-12-07  
**Tooling**: `profile-phase15f.ts` (Playwright headless Edge against production-built `frontend/dist` and isolated `intentflow_test`, 5-sample controlled runs).

---

## 1. Cold & Warm Navigation Profiling (5-Sample Medians)

| Metric | Baseline (`e374567`) | Post-Optimization (Phase 15-F) | Delta |
|---|---:|---:|---|
| `coldOverviewMs` median | `914.5 ms` (`439.6–931.3 ms`) | **`450.6 ms`** (`447.5–544.3 ms`) | **-50.7%** |
| `coldIntentMs` median | `870.7 ms` (`405.1–903.9 ms`) | **`424.0 ms`** (`409.7–903.8 ms`) | **-51.3%** |
| `warmOverviewMs` | `44.9 ms` | **`44.2 ms`** | `-1.6%` |
| `warmIntentMs` / `composerReadyMs` | `382.5 ms` | **`432.1 ms`** | `+13.0%` |
| `coldOverviewResources` | `16` JS (`1,160,463 B`), `1` CSS (`37,965 B`) | `15` JS (`1,180,650 B`), `1` CSS (`38,153 B`) | `-1` JS request |
| `coldIntentResources` | `13` JS (`1,192,233 B`), `1` CSS (`37,965 B`) | `10` JS (`1,188,166 B`), `1` CSS (`38,153 B`) | `-3` JS requests |

---

## 2. Backend Execution Profiling (`IF-107`)

Inspected `backend/src/modules/workflows/execution.service.ts`:
- Atomic execution claiming and single-pass step execution are already minimal with no redundant DB round-trips during deterministic replay.
- **Decision**: `NO CHANGE JUSTIFIED`.
