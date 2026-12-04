import { z } from "zod";
import { planningOutcomeStatusSchema } from "./planning-identifiers.js";
import { searchStatisticsSchema, workflowPlanSchema } from "./workflow-plan.schema.js";

export const planWorkflowRequestSchema = z
  .object({
    forceReplan: z.boolean().optional(),
  })
  .strict();

export type PlanWorkflowRequest = z.infer<typeof planWorkflowRequestSchema>;

export const planWorkflowResponseDataSchema = z
  .object({
    workflowId: z.string().uuid(),
    workflowStatus: z.string().min(1),
    planningOutcome: planningOutcomeStatusSchema,
    plan: workflowPlanSchema.nullable(),
    planHash: z.string().nullable(),
    totalPlannedCost: z.number().int().nullable(),
    pendingStepCount: z.number().int().min(0),
    requiresHumanApproval: z.boolean(),
    autonomousExecutionBlockedByPhase: z.boolean(),
    diagnostics: searchStatisticsSchema.nullable(),
    message: z.string().nullable().optional(),
  })
  .strict();

export type PlanWorkflowResponseData = z.infer<typeof planWorkflowResponseDataSchema>;
