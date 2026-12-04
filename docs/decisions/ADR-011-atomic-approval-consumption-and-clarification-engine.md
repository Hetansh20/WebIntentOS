# ADR-011: Atomic Approval Consumption and Persistent Clarification Engine

- **Status**: Accepted
- **Date**: 2026-12-04
- **Phase**: 10

## Context

Phase 10 requires human-in-the-loop approval before any consequential business mutation (`products.update_price`, `purchase_orders.create_draft`) and multi-turn clarification resolution for ambiguous intents (`AWAITING_CLARIFICATION`). Because `WorkflowApproval`, `OperationConfirmation`, business tables (`Product`, `PurchaseOrder`), and `AuditLog` must never diverge under crashes, stale snapshots, or concurrent requests, approval consumption and business mutation must share a single ACID PostgreSQL transaction.

## Decision

1. **Internal `WeakMap` Transaction Bridge (`backend/src/business/tx-bridge.ts`)**:
   - `DatabaseApprovalAuthority.executeWithinApprovedTransaction` opens `prisma.$transaction(...)`, verifies fenced `WorkflowExecution.claimToken`, atomically consumes `WorkflowApproval` (`APPROVED -> CONSUMED`), creates a `txToken` backed by a private `WeakMap<object, Prisma.TransactionClient>`, and passes it in `ActionExecutionContext`.
   - `ProductsService`, `PurchaseOrdersService`, and `OperationConfirmationService` resolve `txToken` internally so the `OperationConfirmation` consumption, business writes, and `AuditLog` entries execute inside the same PostgreSQL transaction without exposing raw Prisma transaction handles in public DTOs or action schemas.
2. **Cross-Channel Confirmation Isolation**:
   - `OperationConfirmation` records store `workflowId` and `executionId`. Manual REST endpoints pass `expectedWorkflowId: null`, preventing manual confirmation endpoints from consuming workflow-owned confirmations.
3. **Persistent `WorkflowClarification` + Deterministic Merger**:
   - Ambiguous interpretations persist `WorkflowClarification` with optimistic `revision` locking, option allowlist validation, `IF-025` reference-clock preservation, and optional automatic deterministic replanning on resolution.

## Consequences

- Zero split-brain between `WorkflowApproval`, `OperationConfirmation`, and business mutations.
- Stale snapshot conflicts (`CONFLICT_STALE_STATE`) automatically roll back approval consumption.
- Clarification resolution requires zero additional LLM calls.
