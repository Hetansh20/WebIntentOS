# ADR-012: Bounded Failure Recovery, Unknown-Outcome Reconciliation, and Independent State Verification

- **Status**: Accepted
- **Date**: 2026-12-04
- **Phase**: 11

## Context

Action handler completion (`SUCCEEDED`) does not prove that business postconditions or report artifacts are valid, and execution failures can leave operations in `OUTCOME_UNKNOWN`. Retrying unknown writes risks duplicate mutations or reports, while marking workflows `COMPLETED` without independent verification risks silent data drift.

## Decision

1. **Bounded, Policy-Driven Recovery (`backend/src/engines/recovery/`)**:
   - Classify all failures into 21 typed `FailureCategory` values.
   - Enforce `maxAttempts <= 3` total invocations (not additional retries), bounded exponential backoff (`250ms`–`2000ms`), and workflow deadline checks.
   - Never blindly retry `OUTCOME_UNKNOWN` or `COMMITTED_OUTPUT_INVALID`; always run `reconcileUnknownStepOutcome` against PostgreSQL first.
   - Gate `ControlledFailureInjector` behind `DEMO_FAILURE_INJECTION_ENABLED` (default `false`, rejected at startup in `NODE_ENV=production`, restricted to `ADMIN` attempt #1 allowlisted scenarios).
2. **Independent State Verification (`backend/src/engines/verification/`)**:
   - Map all 14 registered actions to explicit readback strategies (`verification-registry.ts`), failing closed on unknown actions.
   - Persist `WorkflowVerification` + `WorkflowStepVerification` runs and permit `WorkflowStatus.COMPLETED` **only** when `allMandatoryGoalsSatisfied === true` and zero pending approvals or open clarifications remain.

## Consequences

- Zero duplicate reports or duplicate consequential mutations under lost-response or retry scenarios.
- Tampered prices, PO quantities, or report checksums are caught as `MISMATCH -> FAILED` instead of false `COMPLETED`.
