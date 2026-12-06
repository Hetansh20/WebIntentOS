# Phase 12-V Remediation Report (`IF-079`, `IF-080`, `IF-086`)

Date: 2026-12-06  
Status: **COMPLETE — INTERNAL GATE B PASSED**

---

## 1. Remediated Findings

| Finding | Root Cause | Corrective Implementation | Verification |
|---|---|---|---|
| `IF-079` Historical Business-Data Authorization | `history.service.ts` and `audit.service.ts` applied only secret-key redaction (`redactAuditValue`), allowing revoked source permissions (`payments:read`, `suppliers:read`, etc.) to be bypassed via workflow detail, report metadata, or `audit:read_all`. | Added [historical-data-auth.ts](../../backend/src/engines/audit/historical-data-auth.ts) enforcing current action/domain-specific permissions and supplier sensitivity across [history.service.ts](../../backend/src/modules/workflows/history.service.ts) and [audit.service.ts](../../backend/src/modules/audit/audit.service.ts), returning `RESTRICTED_BY_CURRENT_PERMISSIONS` placeholders when lacking source permissions. | `history-sse-security.integration.test.ts` (real PostgreSQL) |
| `IF-080` SSE Lifecycle Auth, Composite Cursors & Resource Limits | SSE only checked auth at connection open, used `createdAt > cursor` (skipping same-timestamp events), and lacked global stream caps and exact-once cleanup. | Upgraded [workflow-events.service.ts](../../backend/src/modules/workflows/workflow-events.service.ts) and [workflow-events.controller.ts](../../backend/src/modules/workflows/workflow-events.controller.ts) with per-poll `revalidateStreamAccess` (session, `sessionVersion`, `isActive`, live DB permissions), composite `(createdAt, id)` cursor replay + cross-workflow validation, `MAX_USER_STREAMS=4` / `MAX_TOTAL_STREAMS=50`, and exact-once `cleanup()`. | `history-sse-security.integration.test.ts` (`same-timestamp` replay + session revocation + stream count) |
| `IF-086` History Filtering & Bounded Detail | `history.service.ts` always forced `ownerUserId: actor.userId` even for `workflows:read_all`; `history.controller.ts` lacked strict status/date range validation; `history.repository.ts` `findDetail` had unbounded relations. | Fixed `ownerUserId: canReadAll ? params.ownerUserId : params.actor.userId`, enforced `403` on unauthorized cross-owner filter, added strict Zod enum/date-range validation in [history.controller.ts](../../backend/src/modules/workflows/history.controller.ts), and bounded `findDetail` relations in [history.repository.ts](../../backend/src/modules/workflows/history.repository.ts). | `history-sse-security.integration.test.ts` + [WorkflowHistoryPage.tsx](../../frontend/src/features/workflows/pages/WorkflowHistoryPage.tsx) |
