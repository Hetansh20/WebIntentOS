# IntentFlow Verification Strategies (`docs/VERIFICATION_STRATEGIES.md`)

Last Updated: 2026-12-04 (Phase 11)

All **14 registered actions** map deterministically to an independent verification strategy in [`verification-registry.ts`](../../backend/src/engines/verification/verification-registry.ts):

| Action ID | Strategy | Independent Verification Method |
|---|---|---|
| `products.search` | `PRODUCT_SEARCH_READBACK` | Verifies returned product IDs exist in PostgreSQL `products`. |
| `products.compare` | `PRODUCT_COMPARE_READBACK` | Verifies requested product IDs and selection cardinality in `products`. |
| `products.update_price` | `PRODUCT_PRICE_MUTATION_READBACK` | Verifies `CONSUMED` `WorkflowApproval` + `OperationConfirmation` + exact `Decimal` `priceInr` & `version` for every approved item (`PREPARE` marked `NOT_REQUIRED` when paired with `EXECUTE`). |
| `inventory.search` | `INVENTORY_SEARCH_READBACK` | Verifies returned inventory product IDs exist in `inventory`. |
| `inventory.calculate_reorder` | `INVENTORY_REORDER_READBACK` | Recomputes eligible low-stock products (`quantityOnHand - reservedQuantity < threshold`) and `totalUnitsToOrder` from live `inventory`. |
| `suppliers.resolve` | `SUPPLIER_RESOLVE_READBACK` | Verifies resolved supplier IDs exist in `suppliers`. |
| `orders.search` | `ORDER_SEARCH_READBACK` | Verifies returned order IDs exist in `orders`. |
| `payments.search` | `PAYMENT_SEARCH_READBACK` | Re-queries `payments` with exact `status`, `transactedAt`, and `amountInr` operator/boundary filters. |
| `payments.analyze_failures` | `PAYMENT_FAILURE_ANALYSIS_READBACK` | Re-queries `payments` (`FAILED`, exact date/amount filters) and verifies count, exact paise-summed total INR, and failure categories. |
| `sales.get_summary` | `SALES_SUMMARY_READBACK` | Re-queries `orders` (`CONFIRMED`/`FULFILLED` + `SUCCEEDED` payment) in exact date interval and compares count & net revenue INR. |
| `sales.compare` | `SALES_COMPARE_READBACK` | Re-queries `orders` for `periodA` and `periodB`, comparing both period revenues and signed `delta`. |
| `purchase_orders.create_draft` | `PURCHASE_ORDER_DRAFT_READBACK` | Verifies `CONSUMED` `WorkflowApproval` + `OperationConfirmation` + live `PurchaseOrder` (`DRAFT`) & `PurchaseOrderItem` supplier grouping, membership, quantities, and total units. |
| `reports.generate` | `REPORT_ARTIFACT_CHECK` | Verifies `Report` row (`GENERATED`), recomputes SHA-256 from `contentBytes`, and parses CSV rows to verify header & `rowCount`. |
| `reports.export` | `REPORT_EXPORT_CHECK` | Verifies `Report` exists, is unexpired, and current actor holds persisted `requiredPermissions` for `/api/v1/reports/:id/download`. |
