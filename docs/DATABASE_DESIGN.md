# IntentFlow — Database Design (`DATABASE_DESIGN.md`)

**Owner**: Implemented PostgreSQL 16 + Prisma 7 Schema, Constraints, Indexes, Concurrency, and Seed Strategy  
**Status**: Implemented & Verified (`Phases 02–04` — `backend/prisma/schema.prisma`, migrations `20261202164258_init_intentflow_core_schema`, `20261202171810_add_auth_sessions`, & `20261202180512_add_operation_confirmations`)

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
| `User` -> `Workflow` / `Report` / `PurchaseOrder` / `AuthSession`, `Workflow` -> `WorkflowStep` / `WorkflowApproval` / `AuditLog` | `RESTRICT` | Preserves workflow/audit history and explicit server-side auth session referential integrity. |

---

## 2. Entity Inventory

### 2.1 Authentication & RBAC Entities
1. **`User`** (`users`): `id (UUID PK)`, `name`, `email (UNIQUE)`, `passwordHash (bcrypt hash provisioned locally in Phase 03 via npm run auth:provision-demo; nullable prior to provisioning)`, `roleId (FK -> Role)`, `isActive`, `createdAt`, `updatedAt`
2. **`Role`** (`roles`): `id (UUID PK)`, `name (UNIQUE enum: ADMIN | MANAGER | VIEWER)`, `description`, `createdAt`, `updatedAt`
3. **`Permission`** (`permissions`): `id (UUID PK)`, `code (UNIQUE string, e.g., products:read)`, `description`, `createdAt`
4. **`RolePermission`** (`role_permissions`): `roleId (FK)`, `permissionId (FK)`, `createdAt` — composite PK `(roleId, permissionId)`
5. **`AuthSession`** (`auth_sessions` — added Phase 03): `id (UUID PK, matching JWT sid/jti)`, `userId (FK -> User)`, `sessionVersion (Int >= 1)`, `expiresAt (TIMESTAMPTZ > createdAt)`, `revokedAt (nullable TIMESTAMPTZ)`, `lastSeenAt (nullable TIMESTAMPTZ)`, `createdAt (TIMESTAMPTZ)` — indexed `(userId, revokedAt, expiresAt)` for active session revocation and replay prevention.
6. **`OperationConfirmation`** (`operation_confirmations` — added Phase 04): `id (UUID PK)`, `userId (FK -> User)`, `sessionId (FK -> AuthSession)`, `operationType (enum: PRICE_UPDATE | PURCHASE_ORDER_DRAFT | INVENTORY_ADJUSTMENT)`, `payloadHash`, `snapshotHash`, `previewJson`, `status (enum: PENDING | CONSUMED | EXPIRED | CANCELLED)`, `idempotencyKey (nullable unique with userId, operationType)`, `resultJson`, `expiresAt (TIMESTAMPTZ > createdAt)`, `consumedAt`, `createdAt`.

### 2.2 Business Entities
5. **`Category`** (`categories`): `id (UUID PK)`, `slug (UNIQUE)`, `name`, `description`, `isPremium (Boolean)`, `isActive (Boolean)`, `createdAt`, `updatedAt`
6. **`Supplier`** (`suppliers`): `id (UUID PK)`, `code (UNIQUE)`, `name`, `contactName`, `contactEmail`, `contactPhone`, `leadTimeDays`, `isActive`, `createdAt`, `updatedAt`
7. **`Product`** (`products`): `id (UUID PK)`, `sku (UNIQUE)`, `name`, `description`, `categoryId (FK -> Category)`, `defaultSupplierId (FK -> Supplier)`, `priceInr (DECIMAL(12,2))`, `isPremium (Boolean)`, `isActive`, `version (Int)`, `createdAt`, `updatedAt`
8. **`Inventory`** (`inventory`): `id (UUID PK)`, `productId (UNIQUE FK -> Product)`, `quantityOnHand (Int >= 0)`, `reservedQuantity (Int, 0 <= reservedQuantity <= quantityOnHand)`, `reorderThreshold (Int)`, `targetStockLevel (Int)`, `version (Int)`, `updatedAt`
9. **`Customer`** (`customers`): `id (UUID PK)`, `code (UNIQUE)`, `fullName`, `email (UNIQUE)`, `city`, `segment`, `createdAt`, `updatedAt` *(synthetic fictional data only)*
10. **`Order`** (`orders`): `id (UUID PK)`, `orderNumber (UNIQUE)`, `customerId (FK -> Customer)`, `status (enum: PENDING | CONFIRMED | FULFILLED | CANCELLED | REFUNDED)`, `subtotalInr (DECIMAL(12,2))`, `discountInr (DECIMAL(12,2))`, `taxInr (DECIMAL(12,2))`, `totalInr (DECIMAL(12,2))`, `currency (VARCHAR(3) = 'INR')`, `placedAt (TIMESTAMPTZ)`, `createdAt`, `updatedAt`
11. **`OrderItem`** (`order_items`): `id (UUID PK)`, `orderId (FK -> Order)`, `productId (FK -> Product)`, `quantity (Int > 0)`, `unitPriceInr (DECIMAL(12,2))`, `discountInr (DECIMAL(12,2))`, `lineTotalInr (DECIMAL(12,2))`
12. **`Payment`** (`payments`): `id (UUID PK)`, `paymentRef (UNIQUE)`, `orderId (FK -> Order)`, `amountInr (DECIMAL(12,2))`, `currency (VARCHAR(3) = 'INR')`, `method (enum: UPI | CARD | NETBANKING | WALLET)`, `status (enum: SUCCEEDED | FAILED | PENDING | REFUNDED)`, `failureCode (nullable string)`, `failureReason (nullable string)`, `transactedAt (TIMESTAMPTZ)`, `createdAt`, `updatedAt`
13. **`PurchaseOrder`** (`purchase_orders`): `id (UUID PK)`, `poNumber (UNIQUE)`, `supplierId (FK -> Supplier)`, `createdByUserId (FK -> User)`, `workflowId (nullable FK -> Workflow)`, `status (enum: DRAFT | APPROVED_LOCAL | CANCELLED)`, `totalEstimatedInr (DECIMAL(12,2))`, `idempotencyKey (nullable string, unique with createdByUserId)`, `notes`, `createdAt`, `updatedAt`
14. **`PurchaseOrderItem`** (`purchase_order_items`): `id (UUID PK)`, `purchaseOrderId (FK -> PurchaseOrder)`, `productId (FK -> Product)`, `currentStockSnapshot (Int)`, `targetStockSnapshot (Int)`, `orderQuantity (Int > 0)`, `unitCostInr (DECIMAL(12,2))`, `lineTotalInr (DECIMAL(12,2))` — unique `(purchaseOrderId, productId)`
15. **`Report`** (`reports`): `id (UUID PK)`, `ownerUserId (FK -> User)`, `workflowId (nullable FK -> Workflow)`, `title`, `reportType (enum: FAILED_PAYMENTS | INVENTORY_REPLENISHMENT | SALES_SUMMARY | CUSTOM_QUERY)`, `format (enum: CSV | JSON)`, `status (enum: PENDING | GENERATED | FAILED)`, `fileName`, `mimeType`, `contentBytes (Text nullable)`, `rowCount (Int)`, `checksumSha256 (nullable string)`, `requiredPermissions (String[] default [])`, `filtersJson (JSONB)`, `expiresAt (nullable TIMESTAMPTZ)`, `createdAt`, `updatedAt`

### 2.3 Workflow & Audit Entities
16. **`Workflow`** (`workflows`): `id (UUID PK)`, `ownerUserId (FK -> User)`, `rawObjective (Text)`, `interpretedGoalJson (JSONB nullable)`, `intentType (nullable string)`, `status (WorkflowStatus enum)`, `clarificationPrompt (nullable Text)`, `clarificationMetaJson (JSONB nullable)`, `planJson (JSONB nullable)`, `totalPlannedCost (Int nullable)`, `resultDescriptorsJson (JSONB nullable)`, `verificationStatus (enum: PENDING | PASSED | MISMATCH | NOT_REQUIRED)`, `verificationEvidenceJson (JSONB nullable)`, `failureCategory (nullable string)`, `failureCode (nullable string)`, `failureMessage (nullable Text)`, `idempotencyKey (nullable string)`, `version (Int)`, `startedAt`, `completedAt`, `createdAt`, `updatedAt` — unique `(ownerUserId, idempotencyKey)`.
17. **`WorkflowStep`** (`workflow_steps`): `id (UUID PK)`, `workflowId (FK -> Workflow)`, `stepIndex (Int)`, `logicalStepId (String)`, `actionId (String)`, `dependsOnStepIndices (Int[])`, `status (StepStatus enum)`, `inputJson (JSONB)`, `outputJson (JSONB nullable)`, `checkpointJson (JSONB nullable)`, `verificationMetaJson (JSONB nullable)`, `attemptCount (Int)`, `maxRetries (Int)`, `cost (Int)`, `idempotencyKey (nullable string)`, `errorCategory (nullable string)`, `errorCode (nullable string)`, `errorMessage (nullable Text)`, `durationMs (Int nullable)`, `startedAt`, `completedAt`, `createdAt`, `updatedAt` — unique `(workflowId, stepIndex)`, `(workflowId, logicalStepId)`, `(workflowId, idempotencyKey)`.
18. **`WorkflowApproval`** (`workflow_approvals`): `id (UUID PK)`, `workflowId (FK -> Workflow)`, `requestedByUserId (FK -> User)`, `decidedByUserId (nullable FK -> User)`, `status (enum: PENDING | APPROVED | REJECTED | EXPIRED | CONSUMED)`, `actionId (String)`, `payloadJson (JSONB)`, `payloadHash (String)`, `snapshotHash (String)`, `expectedVersionsJson (JSONB)`, `previewJson (JSONB)`, `expiresAt (TIMESTAMPTZ)`, `decidedAt (nullable TIMESTAMPTZ)`, `consumedAt (nullable TIMESTAMPTZ)`, `decisionComment (nullable Text)`, `createdAt`, `updatedAt`.
19. **`AuditLog`** (`audit_logs`): `id (UUID PK)`, `workflowId (nullable FK -> Workflow)`, `actorUserId (nullable FK -> User)`, `correlationId (String)`, `eventType (String)`, `actorRole (nullable String)`, `actionId (nullable String)`, `targetEntity (nullable String)`, `targetId (nullable String)`, `outcome (enum: INFO | ALLOWED | DENIED | SUCCEEDED | FAILED | VERIFIED)`, `detailsJson (JSONB)`, `createdAt (TIMESTAMPTZ)`. *(Application-level append-only: no update/delete service methods exposed).*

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

## 6. Implemented Synthetic Seed Strategy (`backend/prisma/seed.ts`)

Implemented in Phase 02 using deterministic Mulberry32 PRNG (`SEED_PRNG_SEED = 20261202`), integer-paise arithmetic, and configurable `SEED_REFERENCE_DATE` (default `2026-12-02T12:00:00.000Z`). See [DEMO_DATASET.md](DEMO_DATASET.md) for exact verified entity counts and canonical fixture results:

- **3 Demo Accounts** (`passwordHash: null` until Phase 03 provisions credentials): `admin@intentflow.demo` (`ADMIN`), `manager@intentflow.demo` (`MANAGER`), `viewer@intentflow.demo` (`VIEWER`).
- **3 Roles & 16 Permissions** (`36` `RolePermission` mappings).
- **10 Categories** (`skincare`, `haircare`, `makeup`, `fragrance`, `bath-body`, `personal-care`, `mens-grooming`, `wellness`, `beauty-accessories`, `gift-sets`).
- **100 Products** across **15 Suppliers**, with **100 Inventory** records (`12` `< 10` units including `4` zero-stock, `3` at `10`, `16` at `11..49`, `69` `>= 50`; `6` active premium skincare products + `5` active serums).
- **200 Fictional Customers**, **500 Orders**, **501 OrderItems**, **500 Payments** across October 2026 (`180`), November 2026 (`210`), and the relative 7-day window (`110`, including `8` `FAILED > ₹5,000`, `2` exact `₹5,000`, `6` `FAILED < ₹5,000`, and `29` `SUCCEEDED > ₹5,000`).
