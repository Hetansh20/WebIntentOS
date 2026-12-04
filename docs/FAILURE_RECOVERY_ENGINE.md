# IntentFlow Failure Recovery Engine (`docs/FAILURE_RECOVERY_ENGINE.md`)

Last Updated: 2026-12-04 (Phase 11)

## 1. Overview

The Failure Recovery Engine (`backend/src/engines/recovery/`) provides deterministic, bounded, authorization-preserving recovery from runtime execution failures, transient infrastructure faults, and unknown transaction outcomes.

## 2. Architecture & Components

- **Failure Classifier** ([`failure-classifier.ts`](../../backend/src/engines/recovery/failure-classifier.ts)): Maps runtime error codes, HTTP statuses, and `ExecutionOutcome` values into 21 typed `FailureCategory` values (`INVALID_PLAN`, `INVALID_ACTION_INPUT`, `MISSING_RUNTIME_BINDING`, `AUTHORIZATION_REVOKED`, `APPROVAL_MISSING`, `APPROVAL_EXPIRED`, `APPROVAL_REJECTED`, `STALE_RESOURCE_SNAPSHOT`, `DEPENDENCY_UNAVAILABLE`, `TRANSIENT_DATABASE_ERROR`, `CONFIRMED_TRANSACTION_ROLLBACK`, `NETWORK_INTERRUPTION`, `ACTION_TIMEOUT`, `INVALID_OUTPUT`, `OUTPUT_PERSISTENCE_FAILURE`, `UNKNOWN_TRANSACTION_OUTCOME`, `ARTIFACT_MISSING`, `ARTIFACT_INTEGRITY_MISMATCH`, `BUSINESS_POSTCONDITION_MISMATCH`, `VERIFICATION_UNAVAILABLE`, `CANCELLATION`).
- **Bounded Retry Policy** ([`retry-policy.ts`](../../backend/src/engines/recovery/retry-policy.ts)): Enforces `maxAttempts` (total invocations including the original attempt, capped at `3`), exponential backoff (`250ms` initial, `2000ms` max), and overall workflow deadline checks.
- **Recovery Policy Evaluator** ([`recovery-policy.ts`](../../backend/src/engines/recovery/recovery-policy.ts)): Evaluates `ActionDefinition` metadata, side-effect classification, outcome classification, current RBAC authorization, approval/snapshot validity, and cancellation status to emit one of 12 `RecoveryDecision` values.
- **Unknown-Outcome Reconciler** ([`unknown-outcome-reconciler.ts`](../../backend/src/engines/recovery/unknown-outcome-reconciler.ts)): Reconciles `OUTCOME_UNKNOWN` and `COMMITTED_OUTPUT_INVALID` attempts against persisted PostgreSQL records (`Report`, `OperationConfirmation`, `WorkflowApproval`, `PurchaseOrder`) before any retry.
- **Durable Persistence & Fencing** ([`recovery.repository.ts`](../../backend/src/modules/workflows/recovery.repository.ts), [`recovery.service.ts`](../../backend/src/modules/workflows/recovery.service.ts)): Persists `WorkflowRecoveryAttempt` rows, atomically claims execution recovery with rotated `claimToken` fencing, and resumes from the last `SUCCEEDED` step checkpoint.
- **Controlled Failure Injection** ([`failure-injector.ts`](../../backend/src/engines/recovery/failure-injector.ts)): Disabled by default (`DEMO_FAILURE_INJECTION_ENABLED=false`), strictly rejected in `NODE_ENV=production`, and restricted to `ADMIN` attempt #1 allowlisted scenarios (`READ_TRANSIENT_ONCE`, `REPORT_TRANSIENT_PRE_WRITE`).

## 3. API Endpoints

- `GET /api/v1/workflows/:workflowId/recovery`
- `POST /api/v1/workflows/:workflowId/recover`
