import { z } from "zod";
import { clarificationQuestionSchema } from "../intents/clarification.schema.js";
import { uuidSchema } from "../schemas/common.schema.js";
import { workflowPlanSchema } from "../planning/workflow-plan.schema.js";

export const CLARIFICATION_STATUS_VALUES = [
  "OPEN",
  "PARTIALLY_ANSWERED",
  "RESOLVED",
  "EXPIRED",
  "CANCELLED",
  "INVALIDATED",
] as const;

export const clarificationStatusSchema = z.enum(CLARIFICATION_STATUS_VALUES);
export type ClarificationStatusDto = z.infer<typeof clarificationStatusSchema>;

export const CLARIFICATION_ERROR_CODES = {
  CLARIFICATION_REQUIRED: "CLARIFICATION_REQUIRED",
  CLARIFICATION_NOT_FOUND: "CLARIFICATION_NOT_FOUND",
  CLARIFICATION_VERSION_CONFLICT: "CLARIFICATION_VERSION_CONFLICT",
  CLARIFICATION_ANSWER_INVALID: "CLARIFICATION_ANSWER_INVALID",
  CLARIFICATION_ENTITY_FORBIDDEN: "CLARIFICATION_ENTITY_FORBIDDEN",
  CLARIFICATION_ALREADY_RESOLVED: "CLARIFICATION_ALREADY_RESOLVED",
  CLARIFICATION_INCOMPLETE: "CLARIFICATION_INCOMPLETE",
} as const;

export const clarificationAnswerInputSchema = z
  .object({
    questionId: z.string().trim().min(1).max(80),
    field: z.string().trim().min(1).max(80),
    productId: uuidSchema.optional(),
    productIds: z.array(uuidSchema).min(1).max(20).optional(),
    supplierId: uuidSchema.optional(),
    supplierIds: z.array(uuidSchema).min(1).max(20).optional(),
    operation: z.enum(["PERCENTAGE_INCREASE", "PERCENTAGE_DECREASE", "SET_EXACT_PRICE"]).optional(),
    percentage: z.number().finite().positive().max(100).optional(),
    targetPriceInr: z
      .string()
      .regex(/^\d+(\.\d{1,2})?$/)
      .optional(),
    threshold: z.number().int().min(0).max(100_000).optional(),
    targetStock: z.number().int().min(1).max(100_000).optional(),
    reportId: uuidSchema.optional(),
    from: z.string().trim().min(1).max(40).optional(),
    to: z.string().trim().min(1).max(40).optional(),
  })
  .strict();

export type ClarificationAnswerInput = z.infer<typeof clarificationAnswerInputSchema>;

export const submitClarificationRequestSchema = z
  .object({
    clarificationId: uuidSchema.optional(),
    expectedRevision: z.number().int().min(1),
    answers: z.array(clarificationAnswerInputSchema).min(1).max(10),
    replanOnResolve: z.boolean().default(true),
  })
  .strict();

export type SubmitClarificationRequest = z.infer<typeof submitClarificationRequestSchema>;

export const workflowClarificationDtoSchema = z
  .object({
    id: uuidSchema,
    workflowId: uuidSchema,
    revision: z.number().int().min(1),
    status: clarificationStatusSchema,
    originalObjective: z.string(),
    referenceTimestampIso: z.string(),
    missingFields: z.array(z.string()),
    questions: z.array(clarificationQuestionSchema),
    answers: z.array(clarificationAnswerInputSchema),
    expiresAt: z.string(),
    resolvedAt: z.string().nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .strict();

export type WorkflowClarificationDto = z.infer<typeof workflowClarificationDtoSchema>;

export const submitClarificationResponseSchema = z
  .object({
    clarification: workflowClarificationDtoSchema,
    workflowStatus: z.string(),
    resolvedIntentReady: z.boolean(),
    plan: workflowPlanSchema.nullable(),
  })
  .strict();

export type SubmitClarificationResponse = z.infer<typeof submitClarificationResponseSchema>;
