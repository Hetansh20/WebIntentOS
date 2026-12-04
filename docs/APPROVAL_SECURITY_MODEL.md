# IntentFlow Approval Security Model (`docs/APPROVAL_SECURITY_MODEL.md`)

Last Updated: 2026-12-04 (Phase 10)

## Security Guarantees

1. **Zero Autonomous Mutation (`DatabaseApprovalAuthority`)**:
   - Wired into `createDefaultActionRegistry({ prisma })`.
   - `EXECUTE` mode fails closed (`403 ACTION_APPROVAL_REQUIRED`) unless `workflowId`, `executionId`, `claimToken`, `planHash`, `planVersion`, `stepId`, `workflowStepId`, `confirmationId`, and `approvalEvidenceId` are all present and match a valid `APPROVED`, non-expired `WorkflowApproval` owned by `ctx.actor.userId`.
2. **Exact Parameter & Snapshot Binding**:
   - `computeApprovalPayloadHash` SHA-256 hashes canonicalized `(workflowId, executionId, logicalStepId, planHash, planVersion, actionId, actionVersion, confirmationId, confirmationPayloadHash)` and rejects prototype-pollution keys (`__proto__`, `constructor`, `prototype`).
   - Both `expectedPayloadHash` and `expectedSnapshotHash` must match at `POST /approve`; live DB `snapshotHash` is re-verified inside the atomic `EXECUTE` transaction.
3. **Cross-Channel Confirmation Isolation**:
   - `OperationConfirmation` records created by workflow `PREPARE` steps store `workflowId` and `executionId`.
   - Manual REST confirmation endpoints (`POST /api/v1/products/prices/confirm`, `POST /api/v1/purchase-orders/confirm`) pass `expectedWorkflowId: null`, rejecting any workflow-owned `OperationConfirmation` with `403`.
4. **Concurrency & Replay Protection**:
   - `WorkflowApproval` uses `updateMany` guarded by `status`, `decisionVersion`, `consumedAt: null`, and `expiresAt > now`.
   - Concurrent `/approve` or `/approve` vs `/reject` races allow at most one winner (`409` for losers).
   - `WorkflowExecution` uses fenced `claimToken` rotation across pause and continuation.
5. **Fresh DB Permission Revalidation**:
   - `POST /approve` re-checks action permissions via `ActionRegistry.checkAuthorization`, and `ActionRegistry.execute` re-evaluates fresh database user/role permissions immediately before `EXECUTE`.
6. **Rejection Lock**:
   - `POST /reject` transitions `WorkflowApproval` to `REJECTED` and `Workflow` to `CANCELLED`, blocking any subsequent `/execute` (`409`).
