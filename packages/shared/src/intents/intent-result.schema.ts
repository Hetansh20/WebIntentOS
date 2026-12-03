import { z } from "zod";
import { uuidSchema } from "../schemas/common.schema.js";
import { createApiSuccessSchema } from "../schemas/system.schema.js";
import { clarificationQuestionSchema } from "./clarification.schema.js";
import { intentInterpretationStatusSchema } from "./intent-identifiers.js";
import { normalizedIntentSchema } from "./intent.schema.js";

export const interpretIntentRequestSchema = z
  .object({
    objective: z
      .string()
      .trim()
      .min(3, "Objective must be at least 3 characters.")
      .max(2000, "Objective cannot exceed 2000 characters."),
  })
  .strict();

export type InterpretIntentRequest = z.infer<typeof interpretIntentRequestSchema>;

export const intentProviderMetaSchema = z
  .object({
    providerId: z.string().min(1),
    modelId: z.string().min(1),
    promptVersion: z.string().min(1),
    latencyMs: z.number().int().min(0),
    tokenUsage: z
      .object({
        promptTokens: z.number().int().min(0).optional(),
        outputTokens: z.number().int().min(0).optional(),
        totalTokens: z.number().int().min(0).optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

export type IntentProviderMeta = z.infer<typeof intentProviderMetaSchema>;

export const interpretIntentDataSchema = z
  .object({
    workflowId: uuidSchema,
    interpretationStatus: intentInterpretationStatusSchema,
    workflowStatus: z.string().min(1),
    intent: normalizedIntentSchema.nullable(),
    clarifications: z.array(clarificationQuestionSchema),
    unsupportedReason: z.string().nullable().optional(),
    suggestedAlternative: z.string().nullable().optional(),
    planningReady: z.boolean(),
    executionStarted: z.literal(false),
    providerMeta: intentProviderMetaSchema,
  })
  .strict();

export type InterpretIntentData = z.infer<typeof interpretIntentDataSchema>;

export const interpretIntentResponseSchema = createApiSuccessSchema(interpretIntentDataSchema);
export type InterpretIntentResponse = z.infer<typeof interpretIntentResponseSchema>;
