import { z } from "zod";
import {
  actionApprovalPolicySchema,
  actionIdSchema,
  actionRiskLevelSchema,
  actionSideEffectSchema,
  actionVerificationStrategySchema,
} from "../actions/action-identifiers.js";
import { ACTION_PORT_TYPES, actionCostSchema } from "../actions/action-metadata.schema.js";
import { intentObjectiveTypeSchema } from "../intents/intent-identifiers.js";
import { permissionCodeSchema } from "../permissions/permissions.js";
import { planningGoalSchema, scopedFactSchema } from "./planning-goal.schema.js";
import {
  PLANNING_SCHEMA_VERSION,
  optimalityClassificationSchema,
  planTerminationReasonSchema,
} from "./planning-identifiers.js";

export const symbolicBindingSchema = z
  .object({
    targetInput: z.string().min(1),
    sourceStepId: z.string().min(1),
    sourceActionId: actionIdSchema,
    sourceOutput: z.string().min(1),
    portType: z.enum(ACTION_PORT_TYPES),
    scopeId: z.string().min(1),
  })
  .strict();

export type SymbolicBinding = z.infer<typeof symbolicBindingSchema>;

export const planStepSchema = z
  .object({
    stepId: z.string().min(1),
    stepIndex: z.number().int().min(0),
    actionId: actionIdSchema,
    actionVersion: z.number().int().min(1),
    title: z.string().min(1),
    concreteInput: z.record(z.string(), z.unknown()),
    symbolicBindings: z.array(symbolicBindingSchema),
    dependsOnStepIds: z.array(z.string().min(1)),
    dependsOnStepIndices: z.array(z.number().int().min(0)),
    scopeId: z.string().min(1),
    requiredPermissions: z.array(permissionCodeSchema),
    sideEffect: actionSideEffectSchema,
    riskLevel: actionRiskLevelSchema,
    approvalPolicy: actionApprovalPolicySchema,
    requiresFutureApproval: z.boolean(),
    verificationStrategy: actionVerificationStrategySchema,
    cost: actionCostSchema,
    expectedEffects: z.array(scopedFactSchema),
  })
  .strict();

export type PlanStep = z.infer<typeof planStepSchema>;

export const planEdgeSchema = z
  .object({
    fromStepId: z.string().min(1),
    toStepId: z.string().min(1),
    edgeType: z.enum(["DATA_DEPENDENCY", "SEQUENCING", "SIDE_EFFECT_ORDER"]),
    portType: z.enum(ACTION_PORT_TYPES).optional(),
    sourceOutput: z.string().min(1).optional(),
    targetInput: z.string().min(1).optional(),
  })
  .strict();

export type PlanEdge = z.infer<typeof planEdgeSchema>;

export const alternativePlanSummarySchema = z
  .object({
    totalCost: z.number().nonnegative(),
    stepCount: z.number().int().min(1),
    actionIds: z.array(actionIdSchema),
    costDelta: z.number(),
    costReductionRatio: z.number().min(-1).max(1),
    differenceSummary: z.string().min(1),
  })
  .strict();

export type AlternativePlanSummary = z.infer<typeof alternativePlanSummarySchema>;

export const searchStatisticsSchema = z
  .object({
    algorithm: z.literal("DIJKSTRA"),
    optimality: optimalityClassificationSchema,
    terminationReason: planTerminationReasonSchema,
    expandedStates: z.number().int().min(0),
    generatedTransitions: z.number().int().min(0),
    prunedTransitions: z.number().int().min(0),
    groundedCandidatesCount: z.number().int().min(0),
    elapsedMs: z.number().nonnegative(),
    limits: z
      .object({
        maxExpandedStates: z.number().int().min(1),
        maxGeneratedTransitions: z.number().int().min(1),
        maxStepsPerPlan: z.number().int().min(1),
        maxCandidatesPerState: z.number().int().min(1),
        maxAlternatives: z.number().int().min(0),
        timeoutMs: z.number().int().min(1),
      })
      .strict(),
  })
  .strict();

export type SearchStatistics = z.infer<typeof searchStatisticsSchema>;

export const planExplanationSchema = z
  .object({
    summary: z.string().min(1),
    requiredGoalCount: z.number().int().min(1),
    selectedActionIds: z.array(actionIdSchema),
    totalHeuristicCost: z.number().nonnegative(),
    stepCount: z.number().int().min(1),
    reusedOutputs: z.array(z.string()),
    avoidedRedundantActions: z.array(z.string()),
    requiredApprovals: z.array(actionIdSchema),
    runtimeChecksRequired: z.array(z.string()),
    optimality: optimalityClassificationSchema,
  })
  .strict();

export type PlanExplanation = z.infer<typeof planExplanationSchema>;

export const approvalRequirementSchema = z
  .object({
    stepId: z.string().min(1),
    actionId: actionIdSchema,
    approvalPolicy: actionApprovalPolicySchema,
    reason: z.string().min(1),
    approvalStatus: z.literal("FUTURE_APPROVAL_REQUIRED"),
  })
  .strict();

export type ApprovalRequirement = z.infer<typeof approvalRequirementSchema>;

export const planValidationResultSchema = z
  .object({
    valid: z.boolean(),
    structurallyValid: z.boolean(),
    semanticallyValid: z.boolean(),
    currentlyAuthorized: z.boolean(),
    executionBlockedByPhase: z.boolean(),
    errors: z.array(z.string()),
  })
  .strict();

export type PlanValidationResult = z.infer<typeof planValidationResultSchema>;

export const workflowPlanSchema = z
  .object({
    schemaVersion: z.literal(PLANNING_SCHEMA_VERSION),
    workflowId: z.string().uuid(),
    ownerUserId: z.string().uuid(),
    intentFingerprint: z.string().min(16),
    objectiveType: intentObjectiveTypeSchema,
    referenceTimestampIso: z.iso.datetime(),
    registryVersion: z.string().min(1),
    costModelVersion: z.string().min(1),
    goals: z.array(planningGoalSchema).min(1),
    steps: z.array(planStepSchema).min(1),
    edges: z.array(planEdgeSchema),
    totalCost: z.number().nonnegative(),
    optimization: searchStatisticsSchema,
    alternatives: z.array(alternativePlanSummarySchema),
    explanation: planExplanationSchema,
    approvalRequirements: z.array(approvalRequirementSchema),
    executionConstraints: z.array(z.string()),
    validation: planValidationResultSchema,
    planHash: z.string().regex(/^[a-f0-9]{64}$/),
  })
  .strict();

export type WorkflowPlan = z.infer<typeof workflowPlanSchema>;
