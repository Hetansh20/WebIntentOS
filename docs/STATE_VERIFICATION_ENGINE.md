# IntentFlow Independent State Verification Engine (`docs/STATE_VERIFICATION_ENGINE.md`)

Last Updated: 2026-12-04 (Phase 11)

## 1. Purpose

Execution success (`SUCCEEDED` action handler return) is **not** equivalent to workflow completion. `StateVerificationEngine` (`backend/src/engines/verification/verification.engine.ts`) independently reads live PostgreSQL and artifact state and blocks `WorkflowStatus.COMPLETED` unless every mandatory goal is independently verified.

## 2. Verification Lifecycle

1. Derive mandatory workflow-level goals (`OUTPUT:*`, `OBJECTIVE:*`, `STEP:*`) from `NormalizedIntent` and `WorkflowPlan`.
2. Verify all planned steps have `status === "SUCCEEDED"` and zero steps remain `OUTCOME_UNKNOWN` or `COMMITTED_OUTPUT_INVALID`.
3. Map every action to its registered `VerificationStrategyName` via [`verification-registry.ts`](../../backend/src/engines/verification/verification-registry.ts) (unknown actions fail closed).
4. Execute independent PostgreSQL / SHA-256 / CSV readback checks without calling mutation handlers or trusting handler booleans alone.
5. Persist `WorkflowVerification` and `WorkflowStepVerification` rows in [`verification.repository.ts`](../../backend/src/modules/workflows/verification.repository.ts).
6. Transition `Workflow` to `COMPLETED` (`verificationStatus: PASSED`) **only** when `allMandatoryGoalsSatisfied === true`, zero `PENDING`/`APPROVED` approvals remain, zero `OPEN`/`PARTIALLY_ANSWERED` clarifications remain, and `workflow.status !== "CANCELLED"`. On mismatch, transitions to `FAILED` (`MISMATCH`); on blocked/inconclusive/unavailable, transitions to `BLOCKED`.

## 3. API Endpoints

- `GET /api/v1/workflows/:workflowId/verification`
- `POST /api/v1/workflows/:workflowId/verify`
