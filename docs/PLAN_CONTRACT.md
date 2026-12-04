# WORKFLOW PLAN CONTRACT (`packages/shared/src/planning/`)

Version: `1.0` (`PLANNING_SCHEMA_VERSION = "1.0"`, `PLANNING_COST_MODEL_VERSION = "registry-cost-v1"`)

## 1. Shared Schemas

- `planningGoalSchema`: `goalId`, `objectiveType`, `description`, `requiredFacts[]` (`predicate`, `domain`, `scopeId`, `completeness`, `qualifiers`), `requestedOutputs[]`.
- `planStepSchema`: `stepId`, `stepIndex`, `actionId`, `actionVersion`, `title`, `concreteInput`, `symbolicBindings[]` (`targetInput`, `sourceStepId`, `sourceActionId`, `sourceOutput`, `portType`, `scopeId`), `dependsOnStepIds[]`, `dependsOnStepIndices[]`, `scopeId`, `requiredPermissions[]`, `sideEffect`, `riskLevel`, `approvalPolicy`, `requiresFutureApproval`, `verificationStrategy`, `cost`, `expectedEffects[]`.
- `planEdgeSchema`: `fromStepId`, `toStepId`, `edgeType` (`DATA_DEPENDENCY` | `SEQUENCING` | `SIDE_EFFECT_ORDER`), optional `portType`, `sourceOutput`, `targetInput`.
- `workflowPlanSchema`: Strict `.strict()` Zod schema containing `schemaVersion`, `workflowId`, `objectiveType`, `referenceTimestampIso`, `registryVersion`, `costModelVersion`, `goals`, `steps`, `edges`, `totalCost`, `optimization` (`SearchStatistics`), `alternatives` (`AlternativePlanSummary[]`), `explanation` (`PlanExplanation`), `approvalRequirements`, `executionConstraints`, `validation` (`PlanValidationResult`), and `planHash` (64-hex SHA-256).
- `planWorkflowRequestSchema` & `planWorkflowResponseDataSchema`: Request (`{ forceReplan?: boolean }`) and response contract for `POST /api/v1/workflows/:workflowId/plan`.

## 2. Canonical Plan Hash (`plan-hash.ts`)

`computeCanonicalPlanHash` computes SHA-256 over canonicalized JSON containing:
- `schemaVersion`, `workflowId`, `objectiveType`, `referenceTimestampIso`, `registryVersion`, `costModelVersion`
- `goals`
- `steps` (`stepId`, `stepIndex`, `actionId`, `actionVersion`, `concreteInput`, `symbolicBindings`, `dependsOnStepIndices`, `scopeId`, `requiredPermissions`, `approvalPolicy`, `requiresFutureApproval`)
- `edges`, `totalCost`, `approvalRequirements`

Transient metadata such as `elapsedMs` is excluded so repeated runs on identical inputs produce identical `planHash` values.
