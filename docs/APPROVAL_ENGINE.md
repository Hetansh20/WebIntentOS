# IntentFlow Approval Engine (`docs/APPROVAL_ENGINE.md`)

Last Updated: 2026-12-04 (Phase 10)

## 1. Overview

IntentFlow's Approval Engine provides **Human-in-the-Loop (HITL) governance** for every consequential business mutation (`products.update_price`, `purchase_orders.create_draft`). No mutation can execute autonomously, and no approved decision can be replayed, hijacked across workflows, or applied to stale database state.

## 2. Lifecycle & State Machine

Implemented in [`approval-state-machine.ts`](../../backend/src/engines/approval/approval-state-machine.ts):

- `PENDING -> APPROVED | REJECTED | EXPIRED | INVALIDATED`
- `APPROVED -> CONSUMED | EXPIRED | INVALIDATED`
- Terminal states (`REJECTED`, `EXPIRED`, `CONSUMED`, `INVALIDATED`): **no outgoing transitions**.

Workflow & Execution coupling:
1. During `POST /api/v1/workflows/:workflowId/execute`, `PREPARE` runs and creates a parameter-bound `OperationConfirmation` with a `snapshotHash`.
2. Before `EXECUTE`, `WorkflowExecutionEngine` detects `isStepApprovalGated(...)` and checks `findApprovedApprovalForStep(...)`.
3. If no valid `APPROVED` `WorkflowApproval` exists for `(workflowId, executionId, planHash, planVersion, logicalStepId, workflowStepId, confirmationId)`:
   - Creates a `PENDING` `WorkflowApproval` bound to `payloadHash` (`computeApprovalPayloadHash`), `snapshotHash`, `confirmationId`, `workflowStepId`, `expiresAt`, and `previewJson`.
   - Transitions `Workflow` to `AWAITING_APPROVAL` and `WorkflowExecution` to `PAUSED_FOR_APPROVAL`.
4. When `POST /api/v1/workflows/:workflowId/approve` is called:
   - Verifies workflow ownership (`ownerUserId`), RBAC/action permission (`assertActionAuthorized`), `expectedDecisionVersion`, `expectedPayloadHash`, `expectedSnapshotHash`, and non-expiry.
   - Atomically transitions `WorkflowApproval` `PENDING -> APPROVED` (`decisionVersion + 1`) and `Workflow` `AWAITING_APPROVAL -> EXECUTING`.
   - Optionally (`continueExecution: true`) resumes the **same** `executionId` with a newly rotated `claimToken`.
5. During `EXECUTE`, `DatabaseApprovalAuthority.executeWithinApprovedTransaction(...)`:
   - Opens a single PostgreSQL transaction (`prisma.$transaction`).
   - Re-verifies active fenced `WorkflowExecution` `(id, claimToken)` and `WorkflowApproval` `(status: "APPROVED", expiresAt > now)`.
   - Atomically consumes `WorkflowApproval` (`APPROVED -> CONSUMED`, `consumedByExecutionId`, `consumedByAttemptId`).
   - Bridges the `Prisma.TransactionClient` via [`tx-bridge.ts`](../../backend/src/business/tx-bridge.ts) (`WeakMap`) into `ProductsService` / `PurchaseOrdersService` and `OperationConfirmationService`.
   - `OperationConfirmationService.executeWithConfirmation(...)` verifies `workflowId` ownership (`IF` cross-channel isolation), single-use `OperationConfirmation` consumption, and live database `snapshotHash` before committing mutations.
   - If any check or mutation throws (e.g., `CONFLICT_STALE_STATE`), the entire transaction rolls back cleanly (`WorkflowApproval` is not `CONSUMED` and zero business rows change).

## 3. API Endpoints

- `GET /api/v1/workflows/:workflowId/approvals`
- `GET /api/v1/workflows/:workflowId/approvals/:approvalId`
- `POST /api/v1/workflows/:workflowId/approve`
- `POST /api/v1/workflows/:workflowId/reject`
