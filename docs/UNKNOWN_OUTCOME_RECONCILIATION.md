# IntentFlow Unknown-Outcome Reconciliation (`docs/UNKNOWN_OUTCOME_RECONCILIATION.md`)

Last Updated: 2026-12-04 (Phase 11)

## 1. Core Principle

An `OUTCOME_UNKNOWN` or `COMMITTED_OUTPUT_INVALID` attempt is **never** retried blindly. `RecoveryService` invokes `reconcileUnknownStepOutcome` first to establish whether the original logical operation committed, rolled back, or remains uncertain.

## 2. Action-Specific Reconciliation Contracts

1. **`reports.generate`**:
   - Queries `Report` by `(ownerUserId, idempotencyKey, workflowId)`.
   - Verifies current actor still holds all `requiredPermissions`.
   - If `status === "GENERATED"` with `contentBytes` and `checksumSha256`, returns `CONFIRMED_COMMITTED` with `recoveredOutput` so downstream steps (`reports.export`) resume without generating a duplicate report.
2. **`products.update_price` & `purchase_orders.create_draft` (`PREPARE`)**:
   - Queries `OperationConfirmation` by `(workflowId, executionId, userId, status: "PENDING", expiresAt > now)`.
   - Recovers valid unexpired preview; never transfers old approvals onto new confirmations.
3. **`products.update_price` & `purchase_orders.create_draft` (`EXECUTE`)**:
   - Queries `WorkflowApproval` and `OperationConfirmation` by `(workflowId, executionId, logicalStepId, actionId, confirmationId)`.
   - If both are `CONSUMED` and `approval.resultJson` exists: returns `CONFIRMED_COMMITTED` with `recoveredOutput` (never re-executes the mutation).
   - If both are `CONSUMED` without `resultJson`: recovers persisted `PurchaseOrder` references where available (`COMMITTED_OUTPUT_UNAVAILABLE`) and never repeats the mutation.
   - If `approval.status === "APPROVED"` and `confirmation.status === "PENDING"`: classifies `CONFIRMED_ROLLED_BACK`.
   - Otherwise preserves `OUTCOME_UNKNOWN` (`STOP_OUTCOME_UNKNOWN`).
