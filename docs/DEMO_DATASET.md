# IntentFlow — Synthetic Demo Dataset Specification (`DEMO_DATASET.md`)

**Status**: Implemented & Verified (`Phases 02 & 04` — Verified via `db:verify`, real DB service tests, & live `/api/v1` HTTP queries)  
**Seed Script**: `backend/prisma/seed.ts` (`backend/prisma/seed/*.ts`)  
**Integrity Verifier**: `backend/prisma/verify.ts` (`npm run db:verify`)

---

## 1. Seed Configuration & Strategy

- **PRNG**: Deterministic Mulberry32 (`SEED_PRNG_SEED = 20261202`).
- **Default Reference Date**: `2026-12-02T12:00:00.000Z` (`SEED_REFERENCE_DATE`, equivalent to `2026-12-02 17:30:00 IST` in `Asia/Kolkata`).
- **Monetary Precision**: All prices, line totals, order subtotals, and payment amounts are computed strictly in **integer paise** (`100 paise = ₹1.00`) and converted deterministically to 2-decimal `DECIMAL(12,2)` strings without IEEE-754 floating-point math.
- **Idempotency & Non-Destructive Reruns**: Uses Prisma `upsert(..., update: {}, create: ...)` on unique business keys (`email`, `code`, `slug`, `sku`, `orderNumber`, `paymentRef`). Re-running `npm run db:seed` creates **zero duplicates** and preserves any subsequent user-modified product prices or inventory quantities.
- **Environment Guard**: Refuses execution when `NODE_ENV=production` unless `ALLOW_PROD_SEED=true` is explicitly set.
- **Zero Real PII / Financial Credentials**: Uses fictional names, reserved `@example.invalid` / `@intentflow.demo` domains, and zero real bank/card numbers. Demo user `passwordHash` remains `null` until Phase 03 securely provisions credentials.

---

## 2. Verified Entity Counts

| Entity | Table | Seeded Count | Target |
|---|---|---:|---:|
| `Role` | `roles` | `3` | 3 (`ADMIN`, `MANAGER`, `VIEWER`) |
| `Permission` | `permissions` | `16` | 16 |
| `RolePermission` | `role_permissions` | `36` | 16 (`ADMIN`) + 12 (`MANAGER`) + 8 (`VIEWER`) |
| `User` | `users` | `3` | 3 |
| `Category` | `categories` | `10` | 10 cosmetics & lifestyle categories |
| `Supplier` | `suppliers` | `15` | 15 |
| `Product` | `products` | `100` | 100 |
| `Inventory` | `inventory` | `100` | 100 (1:1 with `Product`) |
| `Customer` | `customers` | `200` | 200 |
| `Order` | `orders` | `500` | 500 |
| `OrderItem` | `order_items` | `501` | Derived from generated orders |
| `Payment` | `payments` | `500` | ~500 (1 per order) |
| `PurchaseOrder` / `Workflow` / `AuditLog` / `Report` | — | `0` | Initially empty (no fake execution history) |

---

## 3. Canonical Demonstration Fixture Outcomes (`npm run db:verify`)

Observed directly against `intentflow` PostgreSQL at `SEED_REFERENCE_DATE = 2026-12-02T12:00:00.000Z`:

### Scenario 01 — Payment Investigation (`FAILED`, `> ₹5,000.00`, Last 7 Days IST)
- **Window**: `[2026-11-25T12:00:00.000Z, 2026-12-02T12:00:00.000Z]`
- **Matching Count**: `8` failed payments strictly `> ₹5,000.00` totaling **`₹73,794.00`**
- **Distinct Failure Codes Covered**: `AUTHENTICATION_FAILED`, `BANK_DECLINED`, `GATEWAY_TIMEOUT`, `INSUFFICIENT_FUNDS`, `NETWORK_ERROR`
- **Boundary Exclusions Verified**:
  - `2` `FAILED` payments at exact `₹5,000.00` (excluded by strict `>`)
  - `6` `FAILED` payments `< ₹5,000.00` inside window
  - `5` `FAILED` payments `> ₹5,000.00` outside the 7-day window
  - `29` `SUCCEEDED` payments `> ₹5,000.00` inside the 7-day window

### Scenario 02 — Inventory Replenishment (`quantityOnHand < 10`, Target `50`)
- **Matching Low-Stock Products (`< 10`)**: `12` products across `9` suppliers (`4` at `0` units, `8` between `1–9` units)
- **Total Restock Units (`SUM(max(0, 50 - quantityOnHand))`)**: **`556`** units
- **Boundary Exclusions Verified**: `3` products at exact `10` units, `16` products in `11–49` units, `69` products `>= 50` units.

### Scenario 03 — Bulk Price Modification (`Skincare`, `isPremium = true`, `isActive = true`)
- **Matching Products**: `6` active premium skincare products (`SKU-SKN-001` `₹1,499.00`, `SKU-SKN-002` `₹1,250.00`, `SKU-SKN-003` `₹2,100.00`, `SKU-SKN-004` `₹2,400.00`, `SKU-SKN-005` `₹1,800.00`, `SKU-SKN-006` `₹3,200.00`).
- **Exclusions Verified**: `SKU-SKN-007` (`Gold Collagen Eye Serum`, `isPremium: true`, `isActive: false`) and non-premium skincare (`SKU-SKN-008..010`) plus premium products in `fragrance` / `gift-sets`.

### Scenario 04 — Sales Analytics (`October 2026` vs. `November 2026` IST)
- **Inclusion Rule**: `Order.status IN ('CONFIRMED', 'FULFILLED')` with `Payment.status = 'SUCCEEDED'` (excluding `CANCELLED`, `REFUNDED`, `PENDING`).
- **October 2026**: `155` qualifying orders, **`₹303,494.00`** net revenue
- **November 2026**: `255` qualifying orders, **`₹1,239,869.00`** net revenue
- **Top-5 November Products (by Net Revenue DESC, Units DESC, SKU ASC)**:
  1. `SKU-FRG-001` — *Luxury Eau de Parfum* (`95` units, `₹332,500.00`)
  2. `SKU-GFT-001` — *Royal Glow Spa Gift Set* (`47` units, `₹234,953.00`)
  3. `SKU-SKN-006` — *Saffron Radiance Elixir* (`68` units, `₹217,600.00`)
  4. `SKU-SKN-004` — *Luxury Retinol Cream* (`52` units, `₹124,800.00`)
  5. `SKU-SKN-003` — *Night Repair Serum* (`49` units, `₹102,900.00`)

### Scenario 05 & Scenario 07 Fixtures
- **RBAC (`Scenario 05`)**: `ADMIN` holds `16/16`, `MANAGER` holds `12/16` (no `products:update_price`), `VIEWER` holds `8/16` (no `products:update_price`, `payments:read`, `inventory:write`, or `purchase_orders:create`).
- **Ambiguity (`Scenario 07`)**: `5` active products match `"Serum"` (`Cedarwood Beard Serum`, `Premium Vitamin C Serum`, `Hydrating Face Serum`, `Night Repair Serum`, `Vitamin C Serum`).

---

## 4. Known Limitations & Safe Reset

- Because `seed.ts` preserves existing modified records (`update: {}`), if a local developer wants to restore pristine demo records later, they should explicitly re-seed only a dedicated reset database or clean mutable test records—never run destructive resets against production data.
