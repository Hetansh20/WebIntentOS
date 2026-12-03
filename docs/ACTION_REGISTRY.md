# IntentFlow — Action Registry Specification (`ACTION_REGISTRY.md`)

**Phase**: `06` + `06-V` — Action Registry Engine & Independent Security Remediation  
**Status**: Implemented & Hardened (`14/14` canonical actions registered, deeply immutable, DB-revalidated, domain-aware ports)  
**Source Modules**: `packages/shared/src/actions/*`, `backend/src/engines/action-registry/*`

---

## 1. Architecture & Trust Boundaries

The **Action Registry Engine** (`backend/src/engines/action-registry/`) is the sole trusted catalog of executable business capabilities in IntentFlow. Neither the future Gemini AI Intent Engine (`Phase 07`) nor client requests can register, redefine, alias, or invoke unregistered actions.

### Registration Lifecycle
1. **Shared Contracts (`@intentflow/shared`)**: Defines `ACTION_IDS`, `ACTION_CATEGORIES`, `ACTION_SIDE_EFFECTS`, `ACTION_RISK_LEVELS`, `ACTION_APPROVAL_POLICIES`, `ACTION_FACT_TYPES`, `ACTION_ERROR_CODES`, `PublicActionMetadata`, `AiSafeActionCatalogueEntry`, and strict `.strict()` Zod I/O schemas for all 14 actions.
2. **Startup Factory (`createActionRegistry`)**: Instantiates `ActionRegistry`, registers all 8 domain definition bundles against `BusinessServicesBundle`, validates metadata/permissions/costs/policies (`validateActionDefinition`), asserts all 14 required `ACTION_IDS` are present, and calls `.freeze()`.
3. **Immutability & Fail-Closed Guarantees**:
   - Calling `.register()` after `.freeze()` throws `ACTION_DEFINITION_INVALID`.
   - Duplicate action IDs throw `ACTION_ALREADY_REGISTERED`.
   - Unknown action IDs throw `ACTION_NOT_FOUND`.
   - Unknown permissions, negative/non-finite costs, or unapproved `BUSINESS_MUTATION` `EXECUTE` calls fail closed.

### Discovery vs. Authorization vs. Execution
- **Registered**: Present in the private frozen `#definitions` `Map<ActionId, AnyActionDefinition>`.
- **Discoverable (`getCatalogueForActor` / `getAiSafeCatalogueForActor`)**: Filtered by static `requiredPermissions` and tagged with `AVAILABLE`, `CONDITIONAL_PERMISSION`, `OWNERSHIP_OR_DYNAMIC_CHECK_REQUIRED`, `APPROVAL_AND_PHASE_BLOCKED`, or `UNAVAILABLE` plus explicit `executionReadiness` flags. Discovery never authorizes execution.
- **Authorized (`ExecutionContextResolver` + `checkAuthorization` / `execute`)**: Reloads current `User`, `Role`, `RolePermission`, and `AuthSession` from PostgreSQL on every `execute()` (never trusting caller permission snapshots), then evaluates static + input-dependent `dynamicPermissionResolver` against `PermissionEngine`.
- **Approval-Gated (`assertApprovalPolicySatisfied`)**: Consequential `BUSINESS_MUTATION` actions separate `mode: "PREPARE"` (creates a scoped `OperationConfirmation` preview without mutating catalog/PO business state) from `mode: "EXECUTE"`, which remains **blocked (`403`)** until the Phase 10 `WorkflowApproval` engine is implemented. Unrestricted production capability minting (`createTrustedApprovalCapability`) is removed (`ADR-008`).

---

## 2. Registered Action Catalogue (`14/14`)

| Action ID | Category | Static Permissions | Dynamic Permissions | Side Effect | Risk | Approval | Cost (`totalCost`) | Timeout | Retryable | Idempotency | Verification | Layer 7 Service |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `products.search` | `PRODUCTS` | `products:read` | `+suppliers:read` if `supplierId` | `READ_ONLY` | `LOW` | `NOT_REQUIRED` | `2` | `8s` | Yes (`2`, fixed `250ms`) | `NOT_REQUIRED` | `FILTER_SCHEMA_CHECK` | `ProductsService.listProducts` |
| `products.compare` | `PRODUCTS` | `products:read` | — | `READ_ONLY` | `LOW` | `NOT_REQUIRED` | `3` | `8s` | Yes (`2`, fixed `250ms`) | `NOT_REQUIRED` | `FILTER_SCHEMA_CHECK` | `ProductsService.compareProducts` |
| `products.update_price` | `PRODUCTS` | `products:read`, `products:update_price` | — | `BUSINESS_MUTATION` | `HIGH` | `REQUIRED` | `5` | `12s` | Conditional (`2`, state check + key) | `REQUIRED` | `RECORD_READBACK` | `ProductsService.previewPriceAdjustment` / `confirmPriceAdjustment` |
| `inventory.search` | `INVENTORY` | `inventory:read` | `+suppliers:read` if `supplierId` | `READ_ONLY` | `LOW` | `NOT_REQUIRED` | `2` | `8s` | Yes (`2`, fixed `250ms`) | `NOT_REQUIRED` | `FILTER_SCHEMA_CHECK` | `InventoryService.listInventory` |
| `inventory.calculate_reorder` | `INVENTORY` | `inventory:read` | `+suppliers:read` if `supplierIds` | `READ_ONLY` | `LOW` | `NOT_REQUIRED` | `2` | `8s` | Yes (`2`, fixed `250ms`) | `NOT_REQUIRED` | `FILTER_SCHEMA_CHECK` | `InventoryService.previewReplenishment` |
| `suppliers.resolve` | `SUPPLIERS` | `suppliers:read` | `+products:read` if `productIds` / `categorySlug` | `READ_ONLY` | `LOW` | `NOT_REQUIRED` | `2` | `8s` | Yes (`2`, fixed `250ms`) | `NOT_REQUIRED` | `FILTER_SCHEMA_CHECK` | `SuppliersService.resolveSuppliersForProducts` / `getSupplierById` |
| `purchase_orders.create_draft` | `PURCHASE_ORDERS` | `purchase_orders:create`, `inventory:read`, `suppliers:read` | — | `BUSINESS_MUTATION` | `HIGH` | `REQUIRED` | `5` | `12s` | Conditional (`2`, state check + key) | `REQUIRED` | `RECORD_READBACK` | `PurchaseOrdersService.previewPurchaseOrderDrafts` / `confirmPurchaseOrderDrafts` |
| `orders.search` | `ORDERS` | `orders:read` | — | `READ_ONLY` | `LOW` | `NOT_REQUIRED` | `2` | `8s` | Yes (`2`, fixed `250ms`) | `NOT_REQUIRED` | `FILTER_SCHEMA_CHECK` | `OrdersService.listOrders` |
| `payments.search` | `PAYMENTS` | `payments:read` | — | `READ_ONLY` | `MEDIUM` | `NOT_REQUIRED` | `2` | `8s` | Yes (`2`, fixed `250ms`) | `NOT_REQUIRED` | `FILTER_SCHEMA_CHECK` | `PaymentsService.listPayments` |
| `payments.analyze_failures` | `PAYMENTS` | `payments:read` | — | `READ_ONLY` | `MEDIUM` | `NOT_REQUIRED` | `3` | `10s` | Yes (`2`, fixed `250ms`) | `NOT_REQUIRED` | `FILTER_SCHEMA_CHECK` | `PaymentsService.analyzePaymentFailures` |
| `sales.get_summary` | `SALES` | `sales:read` | — | `READ_ONLY` | `LOW` | `NOT_REQUIRED` | `3` | `10s` | Yes (`2`, fixed `250ms`) | `NOT_REQUIRED` | `FILTER_SCHEMA_CHECK` | `SalesService.getSalesSummary` / `getSalesTrends` / `getTopProducts` |
| `sales.compare` | `SALES` | `sales:read` | — | `READ_ONLY` | `LOW` | `NOT_REQUIRED` | `5` | `12s` | Yes (`2`, fixed `250ms`) | `NOT_REQUIRED` | `FILTER_SCHEMA_CHECK` | `SalesService.compareSalesPeriods` |
| `reports.generate` | `REPORTS` | `reports:generate` | `+payments:read` / `+inventory:read` / `+sales:read` per `reportType` | `ARTIFACT_CREATION` | `MEDIUM` | `NOT_REQUIRED` | `4` | `15s` | **No** (`1`, non-idempotent) | `NOT_REQUIRED` *(Phase 09/11)* | `REPORT_ARTIFACT_CHECK` | `ReportsService.generateReport` |
| `reports.export` | `REPORTS` | `reports:export` | Owner / `workflows:read_all` + current source permission | `ARTIFACT_ACCESS` | `MEDIUM` | `NOT_REQUIRED` | `1` | `8s` | Yes (`2`, fixed `250ms`) | `NOT_REQUIRED` | `REPORT_ARTIFACT_CHECK` | `ReportsService.getReportById` / `downloadReportCsv` |

---

## 3. Planner & AI Integration Contracts

- **Typed Preconditions & Effects**: Every fact (`PRODUCTS_RESOLVED`, `REPLENISHMENT_CALCULATED`, `BUSINESS_CHANGE_APPROVED`, etc.) carries `scopeKeys` so Phase 08 planning never conflates results from different filter scopes.
- **Typed Output Bindings (`action-bindings.ts`)**: `validateActionBinding` and `resolveActionInputBindings` resolve named output ports to compatible input ports while enforcing `maxItems` bounds without `eval`, JS expressions, or arbitrary JSONPath.
- **Heuristic Cost Model (`action-cost.ts`)**: Deterministic sum of `(baseCost + databaseCost + computationCost + mutationCost + interactionCost)`. Security gates and approvals are mandatory constraints, never prunable cost terms.
- **AI-Safe Catalogue (`getAiSafeCatalogueForActor`)**: Projects serializable `AiSafeActionCatalogueEntry[]` sorted deterministically by `id`, excluding handlers, stack traces, credentials, and raw business rows.

---

## 4. Known Limitations & Phase 07–11 Prerequisites

- `reports.generate` does not yet implement persistent `Idempotency-Key` deduplication in `ReportsService`, so automatic retries remain disabled (`retryable: false, maxAttempts: 1`) until Phase 09/11. `SALES_SUMMARY` is explicitly a bounded Top-25 products summary report; `INVENTORY_REPLENISHMENT` and `FAILED_PAYMENTS` reject exports exceeding `5,000` rows (`422`) instead of silently truncating.
- Autonomous workflow `EXECUTE` execution for `products.update_price` and `purchase_orders.create_draft` remains blocked (`403`) until `Phase 10` (`WorkflowApproval` engine); manual Phase 04 confirmation endpoints remain operational.
- No public generic `/actions/execute` endpoint is exposed, and the registry is not yet mounted on HTTP startup (internal consumer begins in Phases 07–09).
