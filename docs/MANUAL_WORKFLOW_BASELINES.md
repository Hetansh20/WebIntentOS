# Manual Workflow Baselines (Phase 05)

Last Updated: 2026-12-03

This document records the **conventional multi-page manual interaction baselines** implemented and verified in Phase 05. These baselines serve as the objective benchmark against which the Phase 06–13 IntentFlow Intent Execution Layer will be compared.

---

## Baseline A — Manual Bulk Price Update (Admin)

- **Role Required**: `ADMIN` (`products:read`, `products:update_price`)
- **Manual Steps**:
  1. Sign in via `/login` and land on `/app/overview`.
  2. Navigate via Sidebar (`Catalogue → Products & Pricing`) or `Ctrl+K` palette to `/app/products`.
  3. Filter by category/tier or select rows via checkboxes.
  4. Click **Update Prices** to open `PriceUpdateDialog`.
  5. Select scope (`Selected Table Rows` or `By Product Category` + optional tier), choose operation (`PERCENTAGE_INCREASE`, `PERCENTAGE_DECREASE`, or `EXPLICIT_PRICE`), enter value, and click **Generate Before/After Preview** (`POST /api/v1/products/prices/preview`).
  6. Review affected SKUs, old vs. proposed INR prices, deltas, and expiration timestamp.
  7. Click **Confirm & Apply Price Update** (`POST /api/v1/products/prices/confirm` with `Idempotency-Key` header).
  8. Inspect verified confirmation table and updated prices in `/app/products`.
- **Measured Friction**: 7–8 discrete UI interactions across filter, modal, preview review, and confirmation.

---

## Baseline B — Manual Low-Stock Replenishment & Draft Purchase Orders

- **Role Required**: `ADMIN` or `MANAGER` (`inventory:read`, `suppliers:read`, `purchase_orders:create`)
- **Manual Steps**:
  1. Navigate to `/app/inventory` (or click **View all** from Overview Low-Stock Watchlist).
  2. Filter by `LOW_STOCK` or `OUT_OF_STOCK` and inspect available stock (`quantityOnHand - reservedQuantity`).
  3. Click **Preview Replenishment** (`POST /api/v1/inventory/replenishment/preview`) with `threshold=10` and `targetStock=50`.
  4. Review supplier-grouped reorder quantities and the explicit `"Procurement cost not available."` notice.
  5. Click **Create Draft POs from Plan** to navigate to `/app/purchase-orders?createDraft=1&threshold=10&targetStock=50`.
  6. Click **Generate Supplier Preview** (`POST /api/v1/purchase-orders/preview`), inspect grouped draft lines, and click **Confirm & Create Draft PO(s)** (`POST /api/v1/purchase-orders/confirm` with `Idempotency-Key`).
  7. Inspect created `DRAFT` POs in `/app/purchase-orders/:id`.
- **Safety Invariant**: Zero inventory quantities are mutated; direct stock-edit UI is intentionally omitted in Phase 05.

---

## Baseline C — Manual Failed Payments Investigation & CSV Export

- **Role Required**: `ADMIN` or `MANAGER` (`payments:read`, `reports:generate`)
- **Manual Steps**:
  1. Navigate to `/app/payments`.
  2. Configure the **Failed Payments Investigation** form (`Last Days` or date range, `Amount Operator`, `Threshold INR`, `Method`, `Failure Code`).
  3. Click **Analyze** (`POST /api/v1/payments/analyze-failures`) and inspect KPI totals, Recharts bar breakdown, and matching transactions.
  4. Click **Export Matching CSV** (or navigate to `/app/reports` → **Generate Report** → `FAILED_PAYMENTS`), triggering `POST /api/v1/reports/generate` followed by cookie-authenticated Blob download via `GET /api/v1/reports/:id/download`.
- **Measured Friction**: Multiple parameter inputs, chart/table inspection, and separate export confirmation.

---

## Baseline D — Manual Sales Analytics & Period-Over-Period Comparison

- **Role Required**: `ADMIN` or `MANAGER` or `VIEWER` (`sales:read` — note default Viewer lacks `sales:read`; verified on Admin/Manager)
- **Manual Steps**:
  1. Navigate to `/app/sales`.
  2. Inspect Net Qualifying Revenue, Qualifying Orders, Units Sold, and Average Order Value (`GET /api/v1/sales/summary`).
  3. Switch trend granularity (`MONTH` / `DAY`) and category filter (`GET /api/v1/sales/trends` & `GET /api/v1/sales/top-products`).
  4. Configure **Period A** (`2026-10-01` to `2026-10-31`) and **Period B** (`2026-11-01` to `2026-11-30`) and click **Compare** (`POST /api/v1/sales/compare`).
  5. Review absolute INR revenue delta, order/unit deltas, and safe zero-base handling (`"Percentage change unavailable."` when Period A net revenue is `0.00`).
