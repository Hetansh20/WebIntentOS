# IntentFlow — Database Design (`DATABASE_DESIGN.md`)

**Owner**: Conceptual/Logical PostgreSQL Schema, Constraints, Indexes, Concurrency, and Seed Strategy  
**Status**: Planned (Phase 00 — **No `.prisma` schema or migration files created yet**)

---

## 1. Design Standards

- **Database Engine**: PostgreSQL 15+ accessed via Prisma ORM (`Layer 9`).
- **Primary Keys**: `UUID` (`@default(uuid())`) for all entities to prevent sequential ID enumeration.
- **Monetary Precision**: Use PostgreSQL `DECIMAL(12, 2)` (stored via Prisma `Decimal`) for prices, order totals, payment amounts, and purchase order unit costs; use integer minor units (`paise`) inside transient arithmetic if needed, rounding deterministically (`HALF_UP` to 2 decimals) before persisting. Never use IEEE-754 floats for persisted money.
- **Currency & Timezone**: Currency is `INR` (`₹`). All timestamps are stored as `TIMESTAMPTZ` (UTC) in PostgreSQL and interpreted/displayed in **`Asia/Kolkata` (`IST`, UTC+05:30)** by default.
- **Soft/Safe Deletes**: Business entities (`Product`, `Customer`, `Order`, `Payment`, `Supplier`) omit destructive cascade deletion in MVP (`RESTRICT` foreign keys) to preserve historical financial & audit integrity.

### 1.1 Deletion & Referential Integrity Policies

| Parent -> Child Relationship | On Delete Policy | Rationale |
|---|---|---|
| `Role` -> `User`, `Category` -> `Product`, `Supplier` -> `Product` | `RESTRICT` | Prevents accidental removal of referenced RBAC roles or catalog taxonomy. |
| `Customer` -> `Order`, `Order` -> `OrderItem` / `Payment`, `Product` -> `OrderItem` / `PurchaseOrderItem` | `RESTRICT` | Preserves immutable financial and order history; products use `isActive = false` instead of deletion. |
| `Product` -> `Inventory` | `RESTRICT` | 1:1 stock integrity; inventory is never orphaned while product exists. |
| `Role` -> `RolePermission`, `Permission` -> `RolePermission` | `CASCADE` | Join-table entries follow role/permission lifecycle cleanly during seeded RBAC updates. |
| `User` -> `Workflow` / `Report` / `PurchaseOrder`, `Workflow` -> `WorkflowStep` / `WorkflowApproval` / `AuditLog` | `RESTRICT` | Preserves full workflow execution history and append-only audit evidence. |

---

## 2. Entity Inventory

### 2.1 Authentication & RBAC Entities
1. **`User`**: `id (UUID PK)`, `email (UNIQUE)`, `name`, `passwordHash`, `roleId (FK -> Role)`, `isActive`, `createdAt`, `updatedAt`
2. **`Role`**: `id (UUID PK)`, `name (UNIQUE enum: ADMIN | MANAGER | VIEWER)`, `description`, `createdAt`
3. **`Permission`**: `id (UUID PK)`, `code (UNIQUE string, e.g., products:read)`, `description`
4. **`RolePermission`**: `roleId (FK)`, `permissionId (FK)` — composite PK `(roleId, permissionId)`

### 2.2 Business Entities
5. **`Category`**: `id (UUID PK)`, `slug (UNIQUE)`, `name`, `description`, `isPremium (Boolean)`, `createdAt`
6. **`Supplier`**: `id (UUID PK)`, `code (UNIQUE)`, `name`, `contactEmail`, `leadTimeDays`, `isActive`, `createdAt`
7. **`Product`**: `id (UUID PK)`, `sku (UNIQUE)`, `name`, `categoryId (FK -> Category)`, `defaultSupplierId (FK -> Supplier)`, `priceInr (DECIMAL(12,2))`, `isPremium (Boolean)`, `isActive`, `version (Int)`, `createdAt`, `updatedAt`
8. **`Inventory`**: `id (UUID PK)`, `productId (UNIQUE FK -> Product)`, `quantityOnHand (Int >= 0)`, `reorderThreshold (Int)`, `targetStockLevel (Int)`, `version (Int)`, `updatedAt`
9. **`Customer`**: `id (UUID PK)`, `code (UNIQUE)`, `fullName`, `email (UNIQUE)`, `city`, `segment`, `createdAt` *(synthetic fictional data only)*
10. **`Order`**: `id (UUID PK)`, `orderNumber (UNIQUE)`, `customerId (FK -> Customer)`, `status (enum: PENDING | CONFIRMED | FULFILLED | CANCELLED | REFUNDED)`, `subtotalInr (DECIMAL(12,2))`, `totalInr (DECIMAL(12,2))`, `placedAt (TIMESTAMPTZ)`, `createdAt`, `updatedAt`
11. **`OrderItem`**: `id (UUID PK)`, `orderId (FK -> Order)`, `productId (FK -> Product)`, `quantity (Int > 0)`, `unitPriceInr (DECIMAL(12,2))`, `lineTotalInr (DECIMAL(12,2))`
12. **`Payment`**: `id (UUID PK)`, `paymentRef (UNIQUE)`, `orderId (FK -> Order)`, `amountInr (DECIMAL(12,2))`, `method (enum: UPI | CARD | NETBANKING | WALLET)`, `status (enum: SUCCEEDED | FAILED | PENDING | REFUNDED)`, `failureReason (nullable string)`, `failureCode (nullable string)`, `transactedAt (TIMESTAMPTZ)`, `createdAt`
13. **`PurchaseOrder`**: `id (UUID PK)`, `poNumber (UNIQUE)`, `supplierId (FK -> Supplier)`, `status (enum: DRAFT | APPROVED_LOCAL | CANCELLED)`, `totalEstimatedInr (DECIMAL(12,2))`, `createdByUserId (FK -> User)`, `workflowId (nullable FK -> Workflow)`, `notes`, `createdAt`, `updatedAt`
14. **`PurchaseOrderItem`**: `id (UUID PK)`, `purchaseOrderId (FK -> PurchaseOrder)`, `productId (FK -> Product)`, `currentStockSnapshot (Int)`, `targetStockSnapshot (Int)`, `orderQuantity (Int > 0)`, `unitCostInr (DECIMAL(12,2))`, `lineTotalInr (DECIMAL(12,2))`
15. **`Report`**: `id (UUID PK)`, `title`, `reportType (enum: FAILED_PAYMENTS | INVENTORY_REPLENISHMENT | SALES_SUMMARY | CUSTOM_QUERY)`, `format (enum: CSV | JSON)`, `fileName`, `mimeType`, `contentBytes (Text/Bytea or verified local path)`, `rowCount (Int)`, `checksumSha256`, `filtersJson (JSONB)`, `createdByUserId (FK -> User)`, `workflowId (nullable FK -> Workflow)`, `createdAt`

### 2.3 Workflow & Audit Entities
16. **`Workflow`**: `id (UUID PK)`, `userId (FK -> User)`, `rawObjective (Text)`, `interpretedGoalJson (JSONB nullable)`, `intentType (nullable string)`, `status (WorkflowStatus enum)`, `clarificationPrompt (nullable Text)`, `clarificationMetaJson (JSONB nullable)`, `planJson (JSONB nullable)`, `totalPlannedCost (Int nullable)`, `resultDescriptorsJson (JSONB nullable)`, `verificationStatus (enum: PENDING | PASSED | MISMATCH | NOT_REQUIRED)`, `verificationEvidenceJson (JSONB nullable)`, `failureCategory (nullable string)`, `failureMessage (nullable Text)`, `idempotencyKey (nullable string)`, `startedAt`, `completedAt`, `createdAt`, `updatedAt` — unique constraint `(userId, idempotencyKey)` when `idempotencyKey` is non-null.
17. **`WorkflowStep`**: `id (UUID PK)`, `workflowId (FK -> Workflow)`, `stepIndex (Int)`, `actionId (String)`, `dependsOnStepIndices (Int[])`, `status (StepStatus enum)`, `inputJson (JSONB)`, `outputJson (JSONB nullable)`, `checkpointJson (JSONB nullable)`, `attemptCount (Int)`, `maxRetries (Int)`, `cost (Int)`, `errorCategory (nullable string)`, `errorMessage (nullable Text)`, `startedAt`, `completedAt`, `createdAt`, `updatedAt` — unique `(workflowId, stepIndex)`.
18. **`WorkflowApproval`**: `id (UUID PK)`, `workflowId (FK -> Workflow)`, `requestedByUserId (FK -> User)`, `decidedByUserId (nullable FK -> User)`, `status (enum: PENDING | APPROVED | REJECTED | EXPIRED | CONSUMED)`, `actionId (String)`, `payloadHash (String)`, `snapshotHash (String)`, `previewJson (JSONB)`, `expiresAt (TIMESTAMPTZ)`, `decidedAt (nullable TIMESTAMPTZ)`, `decisionComment (nullable Text)`, `createdAt`.
19. **`AuditLog`**: `id (UUID PK)`, `workflowId (nullable FK -> Workflow)`, `userId (nullable FK -> User)`, `correlationId (String)`, `eventType (String)`, `actorRole (nullable String)`, `actionId (nullable String)`, `targetEntity (nullable String)`, `targetId (nullable String)`, `outcome (enum: INFO | ALLOWED | DENIED | SUCCEEDED | FAILED | VERIFIED)`, `detailsJson (JSONB)`, `createdAt (TIMESTAMPTZ)`. *(Application-level append-only: no update/delete service methods exposed).*

### 2.4 Optional P1 Entities
20. **`SavedWorkflow`**: `id (UUID PK)`, `userId (FK -> User)`, `name`, `description`, `objectiveTemplate (Text)`, `lastIntentType`, `usageCount`, `createdAt`, `updatedAt`
21. **`WorkflowBenchmark`**: `id (UUID PK)`, `scenarioCode`, `userId (FK -> User)`, `workflowId (nullable FK -> Workflow)`, `mode (enum: MANUAL | INTENT)`, `interactionSteps (Int)`, `durationMs (Int)`, `plannedCost (Int nullable)`, `succeeded (Boolean)`, `recordedAt`

---

## 3. Diagram 7 — Database Entity Relationship Diagram

```mermaid
erDiagram
  Role ||--o{ User : "assigned to"
  Role ||--o{ RolePermission : "grants"
  Permission ||--o{ RolePermission : "included in"

  Category ||--o{ Product : "categorizes"
  Supplier ||--o{ Product : "supplies"
  Product ||--|| Inventory : "tracks stock"

  Customer ||--o{ Order : "places"
  Order ||--|{ OrderItem : "contains"
  Product ||--o{ OrderItem : "ordered in"
  Order ||--o{ Payment : "paid by"

  Supplier ||--o{ PurchaseOrder : "receives draft"
  User ||--o{ PurchaseOrder : "creates"
  PurchaseOrder ||--|{ PurchaseOrderItem : "lists"
  Product ||--o{ PurchaseOrderItem : "replenishes"

  User ||--o{ Workflow : "owns"
  Workflow ||--o{ WorkflowStep : "executes"
  Workflow ||--o{ WorkflowApproval : "gates"
  Workflow ||--o{ Report : "produces"
  User ||--o{ Report : "owns"
  Workflow ||--o{ AuditLog : "records"
  User ||--o{ AuditLog : "performs"
  Workflow ||--o{ PurchaseOrder : "generates"
```

---

## 4. Indexing Strategy

| Table | Index Definition | Primary Query Pattern |
|---|---|---|
| `Product` | `(categoryId, isActive)`, `(sku)`, `(name)` | Category filtering (Scenario 03), ambiguous product name lookup (Scenario 07) |
| `Inventory` | `(quantityOnHand)`, `(productId)` | Low-stock replenishment search (`quantityOnHand < 10`, Scenario 02) |
| `Order` | `(status, placedAt)`, `(customerId, placedAt)` | Order search and sales analytics period aggregation (Scenario 04) |
| `OrderItem` | `(orderId)`, `(productId)` | Top-selling product ranking (Scenario 04) |
| `Payment` | `(status, transactedAt)`, `(amountInr)`, `(orderId)` | Failed payment investigation above threshold in date window (Scenario 01) |
| `Workflow` | `(userId, status, createdAt DESC)`, `(userId, idempotencyKey)` | Ownership-scoped workflow history, active workflow lookups, deduplication |
| `WorkflowStep` | `(workflowId, stepIndex)` | Ordered step execution and checkpoint resumption |
| `WorkflowApproval` | `(workflowId, status)`, `(expiresAt)` | Pending approval lookup and expiration enforcement |
| `AuditLog` | `(createdAt DESC)`, `(workflowId, createdAt)`, `(userId, createdAt)` | Admin audit filtering and per-workflow audit timeline |
| `Report` | `(createdByUserId, createdAt DESC)`, `(workflowId)` | Report listing and ownership-checked downloads |

---

## 5. Concurrency, Transactions & Duplicate-Write Prevention

1. **Optimistic Concurrency Control (`version` column)**: `Product` and `Inventory` carry an integer `version` field. Before approving a bulk price update or inventory change, `ApprovalEngine` captures `snapshotHash` of target IDs + current prices/versions. Inside `prisma.$transaction`, the write asserts matching `version` (or expected current values) and increments `version`—if modified concurrently, the transaction aborts and requests re-approval rather than silently overwriting stale data.
2. **Atomic Approval Consumption**: `WorkflowApproval` transitions from `APPROVED` → `CONSUMED` using an atomic conditional update (`WHERE id = $1 AND status = 'APPROVED' AND expiresAt > NOW()`) inside the mutation transaction so duplicate clicks cannot replay a mutation.
3. **Idempotency Keys**: `POST /api/v1/intents` accepts an optional `Idempotency-Key` header (unique per `(userId, idempotencyKey)`), returning the existing workflow instead of spawning duplicate runs.

---

## 6. Deterministic Synthetic Seed Strategy

The seed script (`backend/prisma/seed.ts`, built in Phase 02) will use a seeded PRNG (e.g., Mulberry32 with fixed seed constant) plus explicit scenario anchor fixtures so every developer and evaluator gets identical reproducible data:

- **3 Demo Accounts** (seeded passwords documented strictly as dev/demo fixtures, never used in production without rotation):
  - `admin@intentflow.demo` (`ADMIN`)
  - `manager@intentflow.demo` (`MANAGER`)
  - `viewer@intentflow.demo` (`VIEWER`)
- **3 Roles & 16 Permissions** mapped accurately via `RolePermission`.
- **10 Categories** (including `skincare-premium`, `skincare-essentials`, `haircare`, `electronics`, `home-kitchen`, `apparel`, `fitness`, `books`, `office`, `accessories`).
- **~100 Products** across **~15 Suppliers**:
  - At least 8–10 *Premium Skincare* products (for Scenario 03).
  - Multiple *Serum* products (e.g., *Vitamin C Radiance Serum*, *Hyaluronic Hydration Serum*, *Niacinamide Repair Serum*) so `"Change the price of the serum"` reliably triggers ambiguity clarification (Scenario 07).
- **Inventory for all ~100 Products**:
  - ~12 products with `1–9` units (e.g., `< 10` for Scenario 02), ~4 products with `0` units, and the rest above `targetStockLevel` (50 units).
- **~200 Fictional Customers**, **~500 Orders**, **~500 Payments**:
  - Anchored historical orders across **October 2026** and **November 2026** (IST) for Scenario 04 (`Compare November sales with October and show the five best-selling products`).
  - Relative-date anchor support: seed script shifts or supplements recent 7-day failed payments relative to seed execution time (and supports a fixed `SEED_REFERENCE_DATE` for deterministic automated tests!) including `FAILED` payments both **above ₹5,000** (e.g., ₹5,499 to ₹24,990) and **below ₹5,000**, across multiple failure reasons (`INSUFFICIENT_FUNDS`, `GATEWAY_TIMEOUT`, `BANK_DECLINED`, `AUTHENTICATION_FAILED`, `RISK_BLOCKED`).
