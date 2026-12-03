# ADR-008: Execution-Time DB Authorization Revalidation, Approval Isolation, and Artifact-Specific Report Permissions

**Status**: Accepted  
**Date**: 2026-12-03  
**Phase**: `06-V` — Independent Review Remediation  

---

## Context

An independent source-level review of Phase 06 identified trust-boundary gaps across the Action Registry Engine, Report Authorization, Confirmation Replay, and Test Database Safety:
1. `ActionRegistry.execute` previously evaluated permissions from `ctx.actor` without reloading user, role, permission grants, and `AuthSession` state from PostgreSQL (`IF-001`, `IF-016`, `IF-020`).
2. `createTrustedApprovalCapability` and `TRUSTED_APPROVAL_BRAND` were exported in production modules (`IF-014`, `IF-021`).
3. `ActionRegistry.get()` exposed internal executable definitions with handlers and shallowly frozen metadata (`IF-015`).
4. `ReportsService` did not persist per-artifact sensitivity permissions (e.g., `suppliers:read` when inventory CSVs include supplier columns) or filter `listReports` by current permissions before pagination (`IF-004`, `IF-005`).

---

## Decisions

1. **Execution-Time DB Revalidation (`ExecutionContextResolver`)**:
   - Every `ActionRegistry.execute` call resolves a fresh `AuthenticatedUser` from PostgreSQL via `SessionService.validateSessionDetailed` (`AuthSession` existence, ownership, `sessionVersion`, non-revoked, non-expired, `user.isActive`, current `Role`, and current `RolePermission` grants).
   - Default `ExecutionContextResolver` when no DB-backed resolver is supplied fails closed (`503`).
2. **Removal of Unrestricted Production Capability Issuance**:
   - Removed `createTrustedApprovalCapability` and `TRUSTED_APPROVAL_BRAND` exports.
   - Autonomous `EXECUTE` mode for `products.update_price` and `purchase_orders.create_draft` remains blocked (`403`) until the Phase 10 `WorkflowApproval` engine is implemented; `PREPARE` previews and existing manual Phase 04 confirmation endpoints remain operational.
3. **Deep Registry Encapsulation**:
   - `ActionRegistry` stores definitions in a private `#definitions` map, deep-clones and deep-freezes plain metadata on registration, and removes public `get()` in favor of `getPublicMetadata()` and `getAiSafeCatalogueForActor()` returning defensive clones without handlers or Zod internals.
4. **Persisted Report Sensitivity (`Report.requiredPermissions`)**:
   - Added `required_permissions TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[]` on `reports` (`20261203060940_add_report_required_permissions`).
   - `ReportsService.generateReport` derives and persists required permissions server-side (e.g. `["inventory:read", "suppliers:read"]` when supplier columns are included).
   - `ReportsService.listReports` enforces ownership, source-data permissions, and artifact sensitivity permissions in PostgreSQL **before** `count()` and `findMany()`.
   - Legacy `INVENTORY_REPLENISHMENT` reports with empty `requiredPermissions` conservatively require `["inventory:read", "suppliers:read"]`.

---

## Consequences

- **Positive**: Eliminates stale-snapshot privilege escalation, handler leakage, and post-revocation report/supplier exposure.
- **Deferred**: General `WorkflowApproval` engine remains Phase 10; persistent report `Idempotency-Key` deduplication remains Phase 09/11 (`reports.generate` keeps `retryable: false, maxAttempts: 1`).
