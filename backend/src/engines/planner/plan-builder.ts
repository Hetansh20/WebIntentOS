import {
  PLANNING_COST_MODEL_VERSION,
  PLANNING_SCHEMA_VERSION,
  type AlternativePlanSummary,
  type ApprovalRequirement,
  type NormalizedIntent,
  type PlanningGoal,
  type SearchStatistics,
  type WorkflowPlan,
} from "@intentflow/shared";
import type { ActionRegistry } from "../action-registry/action-registry.js";
import type { PermissionEngine } from "../permissions/permission.engine.js";
import type { AuthenticatedUser } from "../permissions/permission.types.js";
import { buildDependencyGraphAndSteps } from "./dependency-graph.js";
import { buildPlanExplanation } from "./plan-explainer.js";
import { computeCanonicalPlanHash } from "./plan-hash.js";
import { validateWorkflowPlan } from "./plan-validator.js";
import type { GroundedActionCandidate, PlanningState } from "./planner.types.js";

export function buildValidatedWorkflowPlan(params: {
  workflowId: string;
  ownerUserId: string;
  intent: NormalizedIntent;
  goals: readonly PlanningGoal[];
  initialState: PlanningState;
  selectedPath: readonly GroundedActionCandidate[];
  totalCost: number;
  statistics: SearchStatistics;
  alternatives: readonly AlternativePlanSummary[];
  registryVersion: string;
  actor: AuthenticatedUser;
  registry: ActionRegistry;
  permissionEngine: PermissionEngine;
}): WorkflowPlan {
  const { steps, edges } = buildDependencyGraphAndSteps(params.selectedPath, params.initialState);

  const approvalRequirements: ApprovalRequirement[] = steps
    .filter((s) => s.requiresFutureApproval)
    .map((s) => ({
      stepId: s.stepId,
      actionId: s.actionId,
      approvalPolicy: s.approvalPolicy,
      reason: `Action '${s.actionId}' (${String(s.concreteInput.mode ?? "EXECUTE")}) performs '${s.sideEffect}' and requires explicit human approval before Phase 10 execution.`,
      approvalStatus: "FUTURE_APPROVAL_REQUIRED",
    }));

  const executionConstraints = [
    "EXECUTION_BLOCKED_UNTIL_PHASE_09",
    ...(approvalRequirements.length > 0 ? ["HUMAN_APPROVAL_REQUIRED_BEFORE_MUTATION"] : []),
    ...(steps.some((s) => s.actionId === "reports.generate")
      ? ["IF_010_REPORTS_GENERATE_NON_RETRYABLE_MAX_ATTEMPTS_1"]
      : []),
  ];

  const explanation = buildPlanExplanation({
    goals: params.goals,
    steps,
    totalCost: params.totalCost,
    optimality: params.statistics.optimality,
    alternatives: params.alternatives,
  });

  const planWithoutHashAndValidation: Omit<WorkflowPlan, "planHash" | "validation"> = {
    schemaVersion: PLANNING_SCHEMA_VERSION,
    workflowId: params.workflowId,
    ownerUserId: params.ownerUserId,
    intentFingerprint: params.intent.canonicalScopeFingerprint,
    objectiveType: params.intent.objectiveType,
    referenceTimestampIso: params.intent.referenceTimestampIso,
    registryVersion: params.registryVersion,
    costModelVersion: PLANNING_COST_MODEL_VERSION,
    goals: [...params.goals],
    steps,
    edges,
    totalCost: params.totalCost,
    optimization: params.statistics,
    alternatives: [...params.alternatives],
    explanation,
    approvalRequirements,
    executionConstraints,
  };

  const planHash = computeCanonicalPlanHash(planWithoutHashAndValidation);
  const draftPlan: WorkflowPlan = {
    ...planWithoutHashAndValidation,
    planHash,
    validation: {
      valid: false,
      structurallyValid: false,
      semanticallyValid: false,
      currentlyAuthorized: false,
      executionBlockedByPhase: true,
      errors: [],
    },
  };

  const validation = validateWorkflowPlan({
    plan: draftPlan,
    intent: params.intent,
    actor: params.actor,
    registry: params.registry,
    permissionEngine: params.permissionEngine,
  });

  return {
    ...draftPlan,
    validation,
  };
}
