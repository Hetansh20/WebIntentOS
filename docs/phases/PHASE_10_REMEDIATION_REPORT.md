# Phase 10-V Corrective Audit & Remediation Report (`P10-A01`–`P10-A12`)

Date: 2026-12-04  
Internal Gate A: **PASS**

## Audit Findings & Dispositions

| ID | Area | Source Inspected | Disposition | Notes / Evidence |
|---|---|---|---|---|
| `P10-A01` | Trusted Approval Authority | `approval-authority.ts`, `action-registry.ts`, `action-registry.factory.ts`, `action-policy.ts` | **VERIFIED** | `DatabaseApprovalAuthority` wired when `prisma` provided; raw approval IDs / forged objects fail closed (`403 ACTION_APPROVAL_REQUIRED`). |
| `P10-A02` | Atomic Transaction Propagation | `tx-bridge.ts`, `approval-authority.ts`, `confirmation.service.ts`, `products.service.ts`, `purchase-orders.service.ts` | **FIXED** | Added `revokeInternalTxToken(txToken)` in a `finally` block inside `executeWithinApprovedTransaction` so expired transaction handles cannot be resolved after transaction exit (`recovery-verification.unit.test.ts`). |
| `P10-A03` | Approval & Snapshot Integrity | `approval.repository.ts`, `approval-payload-hash.ts`, `products.service.ts`, `purchase-orders.service.ts` | **VERIFIED** | Exact SHA-256 `payloadHash`, `snapshotHash`, product versions/prices, and supplier/item groupings revalidated inside transaction. |
| `P10-A04` | Current Authorization & Concurrency | `approval.repository.ts`, `approval-authority.ts`, `action-context.ts` | **FIXED** | Added `cancelRequestedAt: null` and `workflow: { status: { not: "CANCELLED" } }` in `executeWithinApprovedTransaction` and `workflow.status === "AWAITING_APPROVAL"` guard in `approvePendingApproval` / `rejectPendingApproval` to block cancellation vs consumption races. |
| `P10-A05` | Cross-Channel Confirmation Isolation | `confirmation.service.ts`, `products.service.ts`, `purchase-orders.service.ts` | **VERIFIED** | Manual endpoints pass `expectedWorkflowId: null`, rejecting workflow-owned `OperationConfirmation` with `403`. |
| `P10-A06` | Approval Consumption & Replay | `approval-authority.ts`, `approval.repository.ts` | **VERIFIED** | Conditional `updateMany` (`status: "APPROVED"`, `consumedAt: null`, `decisionVersion`) prevents replay under concurrency. |
| `P10-A07` | Execution Fencing (`IF-062`) | `execution.repository.ts`, `execution.engine.ts`, `step-executor.ts`, `approval-authority.ts` | **VERIFIED** | `claimToken` propagated across initial claim, continuation, attempt reservation, invocation, completion, and approval consumption. |
| `P10-A08` | Evidence-Based Outcomes (`IF-061`) | `action-registry.ts` | **FIXED** | Removed unused generic `obj.__commitConfirmed === true` shortcut in `hasCommitEvidence` so commit evidence is strictly action-specific (`ARTIFACT_CREATION` / `BUSINESS_MUTATION`). |
| `P10-A09` | Runtime Completeness (`IF-060`) | `execution.engine.ts`, `runtime-binding-resolver.ts` | **VERIFIED** | `deriveActualOutputCompleteness` derives completeness from runtime output semantics and `CONFIRMATION_ID` extracts string ID safely. |
| `P10-A10` | Clarification Semantic Integrity | `clarification-merger.ts`, `clarification.service.ts` | **VERIFIED** | Validates question IDs, option allowlists, `targetStock > threshold`, preserves `IF-025` reference clock, recomputes `canonicalScopeFingerprint`. |
| `P10-A11` | Clarification Concurrency | `clarification.repository.ts` | **VERIFIED** | Optimistic `revision` locking (`updateMany` guarded by `expectedRevision` and `status: { in: ["OPEN", "PARTIALLY_ANSWERED"] }`). |
| `P10-A12` | Acceptance Evidence | `approval-clarification.unit.test.ts`, `approval-clarification.integration.test.ts` | **VERIFIED** | Verified real PostgreSQL DB mutations (6 prices, 9 POs/12 items/556 units, serum clarification, stale snapshot rollback, RBAC, concurrent races). |
