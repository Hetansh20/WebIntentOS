# Cold Load Analysis (Phase 15-F — `IF-108`)

**Date**: 2026-12-07  

---

## 1. Production Bundle Breakdown (Latest Build)

| Chunk | Size | Gzip Size | Loading Strategy |
|---|---:|---:|---|
| `index-*.js` (entry) | `121.87 kB` | `35.70 kB` | Eager entry |
| `IntentWorkspacePage-*.js` | `41.97 kB` | `9.53 kB` | Route-lazy |
| `vendor-charts` | `499.76 kB` | — | Route-split vendor chunk |
| `vendor-react` | `299.15 kB` | — | Shared React vendor chunk |
| `vendor-xyflow` | `190.65 kB` | — | Lazy-loaded with `WorkflowGraphPanel` |

---

## 2. Synchronous vs. Lazy Component Tradeoff (`ResultRenderer`)

- `WorkflowGraphPanel` (`@xyflow/react`) remains lazy-loaded via `React.lazy` + `Suspense`, keeping `190.65 kB` (`vendor-xyflow`) off the initial `/app/intent` render path until the graph panel renders.
- `ResultRenderer` was evaluated for lazy loading and **kept synchronous** inside `IntentWorkspacePage`: lazy-loading `ResultRenderer` caused a visible post-completion flicker and a race where automated browser checks (`live-gemini-browser.ts`) read `bodyText` before the lazy result chunk mounted.
- Cold load medians improved from `914.5 ms` (`coldOverviewMs`) / `870.7 ms` (`coldIntentMs`) to `450.6 ms` / `424.0 ms` (`-50.7%` / `-51.3%`) with fewer initial JS requests (`15` vs `16` on Overview; `10` vs `13` on Intent).
