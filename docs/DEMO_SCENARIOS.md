# IntentFlow — Demonstration Scenarios (`DEMO_SCENARIOS.md`)

**Owner**: Deterministic End-to-End Walkthrough Specifications (`Scenarios 01`–`07`)  
**Priority**: Scenarios `01`, `02`, `03`, `05`, `06`, `07` are P0 priority; Scenario `04` is also supported in P0/analytics.

---

## Scenario 01 — Payment Investigation (`P0`)

- **Role**: `ADMIN` or `MANAGER`
- **Objective**: *"Find failed payments above ₹5,000 from the last seven days and generate a CSV report."*
- **Pipeline**:
  1. `IntentEngine`: `intentType = PAYMENT_INVESTIGATION`, `status = FAILED`, `amountOperator = GT`, `minimumAmount = 5000`, `dateRange = last 7 days (IST)`.
  2. `PermissionEngine`: verifies `payments:read`, `reports:generate`, `reports:export`.
  3. `Planner`: `payments.search (1)` → `payments.analyze_failures (2)` → `reports.generate (3)` → `reports.export (1)` (Total cost: `7`).
  4. `Execution + Verification`: queries matching PostgreSQL `Payment` rows, summarizes total failed INR & failure codes, writes sanitized CSV `Report`, verifies row count + `checksumSha256`.
- **Expected Output**: Filtered payment table, total failed amount (`₹`), failure reason breakdown chart/table, verified badge, downloadable CSV.

---

## Scenario 02 — Inventory Replenishment (`P0`)

- **Role**: `ADMIN` or `MANAGER`
- **Objective**: *"Find products with fewer than 10 units and prepare purchase order drafts to restock them to 50 units."*
- **Pipeline**:
  1. `Planner`: `inventory.search (1)` → `inventory.calculate_reorder (2)` → `suppliers.resolve (2)` → `purchase_orders.create_draft (4)` (Total cost: `9`).
  2. Executes read-only steps (`1–3`), computes `orderQuantity = 50 - quantityOnHand` grouped by supplier.
  3. `ApprovalEngine`: pauses at `AWAITING_APPROVAL`, displays proposed `PurchaseOrder` drafts + line items (`before` stock → `target` 50).
  4. User approves → creates `PurchaseOrder` (`status = DRAFT`) + `PurchaseOrderItem` rows inside transaction → `VerificationEngine` reads back created PO rows.
- **Boundary**: Never transmits real POs to external suppliers.

---

## Scenario 03 — Bulk Price Modification (`P0`)

- **Role**: `ADMIN`
- **Objective**: *"Increase the price of premium skincare products by 10%."*
- **Pipeline**:
  1. `Planner`: `products.search (1)` → `products.update_price (4)` (Total cost: `5`).
  2. `ApprovalEngine`: computes exact new INR prices (`DECIMAL(12,2)`), captures `snapshotHash` of product versions, pauses at `AWAITING_APPROVAL` with before-and-after price table.
  3. `ADMIN` approves → `products.update_price` atomically updates prices + increments `version` inside `prisma.$transaction`.
  4. `VerificationEngine`: independently queries updated product IDs and confirms every `priceInr` matches expected `+10%` value.

---

## Scenario 04 — Sales Analytics (`Supported Analytics Scenario`)

- **Role**: `ADMIN`, `MANAGER`, or `VIEWER`
- **Objective**: *"Compare November sales with October and show the five best-selling products."*
- **Calculation Rules (Explicitly Documented)**:
  - **Year & Timezone**: Resolves `"October"` and `"November"` relative to current business year (`2026`) in **`Asia/Kolkata`** (`IST`, `2026-10-01T00:00:00+05:30`..`2026-10-31T23:59:59.999+05:30` vs. November equivalent).
  - **Order & Payment Inclusion**: Includes `Order` rows where `status IN ('CONFIRMED', 'FULFILLED')` backed by `SUCCEEDED` payments; **excludes** `CANCELLED`, `REFUNDED`, and `FAILED` payments from net revenue (while separately exposing refunded/failed counts if requested).
  - **Top-5 Ranking Metric**: Ranked primarily by **net revenue (`SUM(OrderItem.lineTotalInr)`) descending**, with units sold descending and `Product.sku` ascending as deterministic tie-breakers.
- **Expected Output**: Period comparison summary metrics, Recharts comparison chart, top-5 best-selling products table.

---

## Scenario 05 — Unauthorized Action (`P0`)

- **Role**: `VIEWER`
- **Objective**: *"Increase all skincare product prices by 20%."*
- **Pipeline**:
  1. `IntentEngine`: interprets `PRICE_MODIFICATION` (`+20%` on skincare).
  2. `PermissionEngine` & `Planner`: detects `VIEWER` lacks `products:update_price`.
  3. Transitions directly to **`BLOCKED`**; zero steps execute; zero prices change; `AuditLog` records `outcome = DENIED` with missing permission `products:update_price`.

---

## Scenario 06 — Failure Recovery (`P0`)

- **Role**: `ADMIN` or `MANAGER`
- **Objective**: *"Generate a report of failed transactions."* *(Executed with controlled demo flag `simulateFailure: "REPORT_TRANSIENT"` when `ENABLE_FAILURE_INJECTION=true`)*
- **Pipeline**:
  1. `payments.search` (`SUCCEEDED`) → `payments.analyze_failures` (`SUCCEEDED`).
  2. `reports.generate` attempt #1 throws classified `SERVICE_UNAVAILABLE` (clearly labelled `[DEMO FAILURE INJECTION]`).
  3. `RecoveryEngine` marks step `RETRYING`, backs off (`500 ms`), preserves steps 1–2 without re-running them, and retries `reports.generate` attempt #2 → `SUCCEEDED`.
  4. `VerificationEngine` verifies report checksum & rows → `COMPLETED`; full retry timeline visible in Workflow Details & `AuditLog`.

---

## Scenario 07 — Ambiguous Request (`P0`)

- **Role**: `ADMIN`
- **Objective**: *"Change the price of the serum."*
- **Pipeline**:
  1. `IntentEngine` / `ClarificationEngine`: detects missing `percentageChange`/`newPrice` AND multiple matching seeded serum products (`Vitamin C Radiance Serum`, `Hyaluronic Hydration Serum`, `Niacinamide Repair Serum`).
  2. Pauses at `AWAITING_CLARIFICATION` with product selection radio list + price adjustment input.
  3. User selects specific serum + `+15%` → `POST /workflows/:id/clarify` validates input → plans `products.update_price` → pauses at `AWAITING_APPROVAL` with before/after preview → user approves → executes & verifies.
