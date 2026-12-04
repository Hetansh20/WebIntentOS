# IntentFlow Clarification Engine (`docs/CLARIFICATION_ENGINE.md`)

Last Updated: 2026-12-04 (Phase 10)

## 1. Overview

IntentFlow's Clarification Engine resolves ambiguous or under-specified user objectives (such as Scenario 06: `"Change the price of the serum."`) deterministically without re-invoking Gemini or mutating business data.

## 2. State Machine & Persistence

- Model: `WorkflowClarification` (`OPEN`, `PARTIALLY_ANSWERED`, `RESOLVED`, `EXPIRED`, `CANCELLED`, `INVALIDATED`).
- Implemented in [`clarification-state-machine.ts`](../../backend/src/engines/clarification/clarification-state-machine.ts):
  - `OPEN -> PARTIALLY_ANSWERED | RESOLVED | EXPIRED | CANCELLED | INVALIDATED`
  - `PARTIALLY_ANSWERED -> PARTIALLY_ANSWERED | RESOLVED | EXPIRED | CANCELLED | INVALIDATED`
  - Terminal states (`RESOLVED`, `EXPIRED`, `CANCELLED`, `INVALIDATED`): immutable.
- Created automatically in `IntentsService.interpretIntent` whenever `workflowStatus === "AWAITING_CLARIFICATION"`.

## 3. Deterministic Answer Merging (`clarification-merger.ts`)

- Validates each answer against the persisted `ClarificationQuestion` (`questionId`, `field`, allowed `options` for `ENTITY_SELECTION`, numeric bounds, and `targetStock > threshold`).
- Supports **multi-turn partial answers**: answering 1 of N questions transitions `OPEN -> PARTIALLY_ANSWERED` and increments `revision` (optimistic concurrency via `expectedRevision`).
- **IF-025 Preservation**: Preserves the original `referenceTimestampIso` across all partial merges so relative date windows remain deterministic.
- When all required questions are answered, validates the merged object against `normalizedIntentSchema`, transitions `WorkflowClarification` to `RESOLVED`, updates `Workflow.interpretedGoalJson`, and (when `replanOnResolve: true`) invokes `PlanningService.planWorkflow` to generate a deterministic plan ready for execution/approval.

## 4. API Endpoints

- `GET /api/v1/workflows/:workflowId/clarifications`
- `POST /api/v1/workflows/:workflowId/clarify`
