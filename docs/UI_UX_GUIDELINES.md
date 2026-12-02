# IntentFlow — UI / UX Design Guidelines (`UI_UX_GUIDELINES.md`)

**Owner**: Enterprise Dark Design System, Dual-Mode Navigation, 12 Required Pages, and Allowlisted Dynamic Result Renderers  
**Status**: Planned (Phase 00)

---

## 1. Visual Design Direction & Tokens

IntentFlow adopts a restrained, high-contrast, dark enterprise dashboard aesthetic designed for clarity during technical operations and live demonstrations:

| Token | Hex / Value | Usage |
|---|---|---|
| `--bg-primary` | `#0B1120` | App canvas background |
| `--bg-sidebar` | `#111827` | Left navigation rail & top chrome |
| `--bg-surface` | `#172033` | Cards, panels, tables, graph containers |
| `--accent-primary` | `#6366F1` | Primary CTAs, active tabs, intent submit button |
| `--accent-secondary` | `#818CF8` | Hover highlights, active node rings, links |
| `--text-primary` | `#F1F5F9` | Headings, primary data values |
| `--text-secondary` | `#94A3B8` | Metadata, table labels, secondary captions |
| `--border-subtle` | `#263244` | 1px hairlines, table dividers, card borders |
| `--status-success` | `#22C55E` | `COMPLETED`, `VERIFIED`, `SUCCEEDED` |
| `--status-warning` | `#F59E0B` | `AWAITING_APPROVAL`, `AWAITING_CLARIFICATION`, `RETRYING` |
| `--status-error` | `#EF4444` | `FAILED`, `BLOCKED`, `MISMATCH` |

- **Typography**: `Inter` (or `Geist`) for UI copy; `JetBrains Mono` / system monospace for workflow IDs, action IDs (`products.update_price`), INR amounts (`tabular-nums`), costs, and timestamps (`IST`).
- **Avoid**: Excess gradients, heavy glassmorphism, gratuitous bounce animations, fake/hardcoded chart data, overly rounded pill containers (`rounded-md`/`rounded-lg` preferred).

---

## 2. Global Application Shell

- **Collapsible Sidebar**: Role-aware navigation links grouped into *Intent Engine* and *Business Modules*.
- **Top Navigation Bar**: Breadcrumbs, **Global Intent Command Bar** (`Ctrl+K` / `Cmd+K` jump-to-intent), active AI status indicator (Live vs. Degraded/Unavailable), and current user profile + role badge (`ADMIN`, `MANAGER`, `VIEWER`).
- **Responsive Content Area**: Clean mobile/tablet drawer behavior and readable tables with horizontal scroll fallback.

---

## 3. Required 12 Pages

1. **Login** (`/login`): Email/password form + clear demo role quick-fill helper (dev/demo mode only, explicitly marked synthetic).
2. **Business Overview** (`/overview`): Role-scoped live KPIs, recent orders/inventory alerts, and quick launch into Intent Mode.
3. **Intent Workspace** (`/intent` and `/intent/:workflowId`): Primary hub with objective input, curated example chips, interpreted goal inspector, parameter extraction view, workflow cost badge, live `@xyflow/react` DAG graph, execution timeline, permission check banner, approval/clarification cards, verification badge, and typed result renderers.
4. **Products** (`/products`): Paginated catalog table, category/premium filters, and `ADMIN`-only conventional price modification (routed through approval/verification).
5. **Inventory** (`/inventory`): Stock quantities, low-stock (`< 10`) filter, reorder target indicator, and `ADMIN`/`MANAGER` stock updates & PO drafts.
6. **Orders** (`/orders`): Order listing, status badges, line-item drawer.
7. **Payments** (`/payments`): Transaction table, INR threshold & date filters, failure code breakdown (`ADMIN`/`MANAGER`; graceful restricted state for `VIEWER`).
8. **Sales Analytics** (`/sales`): Period comparison charts (Recharts) and top-selling product rankings (`Asia/Kolkata`).
9. **Reports** (`/reports`): Generated CSV reports list, manual generation dialog, authenticated download button.
10. **Workflow History** (`/workflows`): Searchable/filterable table of workflows (`own` vs. `all` by role), status badges, step counts, and costs.
11. **Workflow Details** (`/workflows/:id`): Deep inspection of a historical workflow—plan graph, step checkpoints, retries, verification evidence, and linked audit events.
12. **Settings** (`/settings`): Active role/permissions matrix viewer, timezone (`Asia/Kolkata`), and AI provider status/availability panel.

---

## 4. Allowlisted Dynamic Result Rendering System

The backend returns `resultDescriptorsJson` as a validated array of typed descriptors. The frontend maps `descriptor.type` strictly to trusted React components—never executing HTML or scripts from AI/DB content:

| Descriptor Type | React Component |
|---|---|
| `DATA_TABLE` | `<ResultDataTable />` (sortable columns, formatted INR/IST cells) |
| `SUMMARY_METRICS` | `<ResultMetricsGrid />` (KPI cards with real backend aggregates) |
| `COMPARISON_TABLE` | `<ResultComparisonTable />` (side-by-side product or period deltas) |
| `CHART` | `<ResultChart />` (Recharts bar/line chart from validated numeric series) |
| `MODIFICATION_PREVIEW` | `<ResultApprovalPreview />` (before/after diff table + Approve/Reject controls) |
| `REPORT_DOWNLOAD` | `<ResultReportCard />` (row count, SHA-256 checksum, download trigger) |
| `CLARIFICATION` | `<ResultClarificationForm />` (focused choices/inputs mapped to missing parameters) |
| `VERIFICATION_RESULT` | `<ResultVerificationBanner />` (evidence summary + `PASSED`/`MISMATCH` state) |
| `ERROR_STATE` | `<ResultErrorCard />` (classified failure category, recovery attempts, next actions) |

---

## 5. Accessibility & States Checklist

- Every view implements **Loading** (skeleton), **Empty** (actionable message), and **Error** (correlation ID + retry) states.
- Color is never the sole status indicator—every status badge pairs color with an icon and explicit text label.
- Full keyboard navigation, visible `:focus-visible` outlines (`#818CF8`), semantic landmarks (`<nav>`, `<main>`, `<header>`), and Framer Motion wrapped in `MotionConfig reducedMotion="user"`.
