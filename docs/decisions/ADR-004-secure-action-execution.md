# ADR-004: Allowlisted Action Execution, Hash-Bound Approval, and Post-Write Verification

- **Status**: Accepted (Planned for Phases 06, 10, 11)
- **Date**: 2026-12-02

## Context
Because IntentFlow modifies real PostgreSQL business state (product prices, draft purchase orders, inventory), an unchecked AI workflow or stale approval could cause unauthorized mutations, duplicate writes, or silent failures.

## Decision
1. Permit execution **only** of static allowlisted actions registered in `ActionRegistry` (no arbitrary SQL, `eval`, shell, or dynamic URLs).
2. Enforce RBAC at both planning time and immediately before each step execution.
3. Require explicit **human approval** (`WorkflowApproval`) for high-risk mutations, showing exact before/after diffs and binding approval to `(userId, payloadHash, snapshotHash, expiresAt)` with atomic `APPROVED -> CONSUMED` transition inside `prisma.$transaction`.
4. Gate `COMPLETED` on **`StateVerificationEngine`** performing independent PostgreSQL read-back or artifact checksum validation.

## Alternatives Considered
1. **Auto-executing Mutations Without Approval**: Unacceptable financial/operational risk for bulk price changes or PO creation.
2. **Trusting HTTP 200 / Service Return Value Without Readback**: Violates the challenge requirement for independent state verification.

## Rationale
- Directly protects against privilege escalation, replay attacks, concurrent modification drift, and false-positive completion claims.
- Ensures manual REST mutation endpoints follow the same policy and verification controls.

## Consequences
- Multi-step mutation workflows (`Scenarios 02, 03, 07`) introduce an intentional pause (`AWAITING_APPROVAL`) before PostgreSQL writes occur.
- Verification adds one lightweight read-back query after execution.

## Known Trade-Offs
- Slightly higher latency and one extra user confirmation click on mutating workflows, traded deliberately for verifiable safety and auditability.
