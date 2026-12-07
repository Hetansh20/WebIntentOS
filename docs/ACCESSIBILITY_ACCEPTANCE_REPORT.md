# Accessibility Acceptance Report (Phase 15-F — `IF-109` & `IF-110`)

**Date**: 2026-12-07  
**Tooling**: `@axe-core/playwright` via `backend/tests/accessibility-and-visual-audit.ts`

---

## 1. Contrast Token Remediations (`frontend/src/styles/globals.css`)

Updated muted, warning, danger, and success foreground tokens to meet WCAG 2.2 AA contrast thresholds:
- **Light theme**: `#4d5156`, `#595d62`, `#8a5300`, `#9e3030`, `#1e653c`.
- **Dark theme**: `#b4b4bc`, `#a1a1aa`, `#d4ac63`, `#e08a8a`, `#79b591`.

---

## 2. Automated Axe-Core Scan Results (`10` Route/State Audits)

- **`totalCritical`**: **`0`**
- **`totalSerious`**: **`2`** (`1` node each in `intent-verified-light` and `price-approval-light`, both from the third-party React Flow attribution link `color-contrast` check).
- **Zero-violation routes (`0` critical, `0` serious, `0` moderate, `0` minor)**:
  - `login-light`
  - `dashboard-light`
  - `products-table-light`
  - `global-composer-light`
  - `workflow-history-light`
  - `benchmark-lab-light`
  - `dashboard-dark`
  - `intent-workspace-dark`

---

## 3. Responsive & Overflow Verification

- Viewports checked: `1440x900`, `1366x768`, `1280x800`, `768x1024`, `390x844`, `360x800`.
- **`overflowIssues`**: **`[]`** (zero horizontal overflow across all tested viewports).
- **`test:browser`**: `0` page errors, `0` console errors, `0` server 5xx, `0` overflow issues.
