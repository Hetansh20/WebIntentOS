# ADR-007: Scoped Operation Confirmations, Purchase Order Ownership, and DB-Backed CSV Reports

**Date**: 2026-12-02  
**Status**: Accepted (Implemented in Phase 04)  
**Deciders**: IntentFlow Solo Developer (`SNH-WD-05`)

---

## 1. Context

Phase 04 implements reusable Layer 7 business services and REST APIs ahead of the Phase 10 general `ApprovalEngine` and `WorkflowApproval` pipeline. Consequential mutations—bulk/single product price updates and purchase order draft creation—require preview-then-confirm protection with stale-data rejection, single-use consumption, idempotent retry support, session binding, and current permission revalidation without exposing unsafe boolean flags (`approved: true`) or implementing the deferred Phase 10 workflow approval engine prematurely.

Additionally, Phase 04 must support purchase order draft listing/inspection without inventing new permission codes outside the seeded 16-permission vocabulary, and synchronous bounded CSV report exports that remain intact across restarts or multi-instance environments.

---

## 2. Decisions

### Decision A — Narrow Additive `OperationConfirmation` Model (`operation_confirmations`)

- Added Prisma enums `ConfirmationOperationType` (`PRICE_UPDATE | PURCHASE_ORDER_DRAFT | INVENTORY_ADJUSTMENT`) and `ConfirmationStatus` (`PENDING | CONSUMED | EXPIRED | CANCELLED`) and table `operation_confirmations` (migration `20261202180512_add_operation_confirmations`) with `CHECK ("expires_at" > "created_at")`.
- Preview endpoints (`POST /api/v1/products/prices/preview`, `POST /api/v1/purchase-orders/preview`) persist a `PENDING` confirmation bound to `(userId, sessionId, operationType, payloadHash, snapshotHash, expiresAt)` without mutating catalog prices or creating PO drafts.
- Confirm endpoints (`POST /api/v1/products/prices/confirm`, `POST /api/v1/purchase-orders/confirm`) claim `PENDING` rows atomically inside `prisma.$transaction`, verify live target versions/prices/stock/supplier activity against `snapshotHash`, handle `Idempotency-Key` safely via `(userId, operationType, idempotencyKey)` (`200` cached replay for matching request, `409 IDEMPOTENCY_CONFLICT` otherwise), and mark stale previews `409 CONFLICT_STALE_STATE` with full rollback.
- Public inventory stock mutation HTTP route remains **not exposed** in Phase 04; `InventoryService.adjustInventoryStock(...)` is implemented and tested as a protected Layer 7 service for Phase 05+/workflow actions.

### Decision B — Purchase Order Read Ownership Policy Using Existing Permissions

- Reading PO drafts (`GET /api/v1/purchase-orders`, `GET /api/v1/purchase-orders/:id`) requires `purchase_orders:create` AND `suppliers:read` (`VIEWER` blocked `403`).
- Because `MANAGER` lacks `workflows:read_all`, `PurchaseOrdersService` restricts `MANAGER` reads to drafts where `createdByUserId === actor.userId` (denying cross-user reads with `403 PERMISSION_DENIED`), while `ADMIN` (`workflows:read_all`) can read all drafts.

### Decision C — DB-Backed CSV Artifacts (`Report.contentBytes`)

- Reports (`FAILED_PAYMENTS`, `INVENTORY_REPLENISHMENT`, `SALES_SUMMARY`) persist sanitized RFC-4180 formula-neutralized CSV text directly in `reports.content_bytes` alongside `checksum_sha256`, `row_count <= 5000`, `expires_at`, and `status` (`PENDING` -> `GENERATED` | `FAILED`) inside PostgreSQL.
- `GET /api/v1/reports/:id/download` re-verifies `reports:export`, resource ownership, **current** underlying source-data permission (`payments:read` / `inventory:read` / `sales:read`), `status === "GENERATED"`, non-expiration, and SHA-256 checksum integrity before streaming `text/csv; charset=utf-8` with `Content-Disposition: attachment` and `X-Content-Type-Options: nosniff`.

### Decision D — Procurement Unit Cost Honesty

- Because `Product` records store retail `priceInr` rather than wholesale supplier unit costs, replenishment previews and PO drafts report `estimatedCostAvailable: false`, `estimatedUnitCostInr: null`, `estimatedTotalInr: null`, and persist `0.00` in non-null DB `Decimal(12,2)` columns rather than substituting retail selling prices.

---

## 3. Consequences

- **Positive**: Zero unconfirmed public write endpoints, atomic multi-row rollback, concurrency race safety verified (`Promise.all` confirm), zero filesystem path-traversal or orphaned report files, and zero premature Phase 05–10 scope creep.
- **Tradeoff**: `Report.contentBytes` stores CSV payloads in PostgreSQL (`<= 5,000` rows per export), which should be migrated to external object storage (S3/R2) if post-MVP exports grow significantly larger.
