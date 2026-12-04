import { z } from "zod";
import { actionFactTypeSchema, actionIdSchema } from "../actions/action-identifiers.js";
import {
  intentObjectiveTypeSchema,
  intentOutputTypeSchema,
} from "../intents/intent-identifiers.js";
import { datasetCompletenessSchema } from "./planning-identifiers.js";

export const scopedFactSchema = z
  .object({
    predicate: actionFactTypeSchema,
    domain: z.string().min(1),
    scopeId: z.string().min(1),
    completeness: datasetCompletenessSchema,
    qualifiers: z.record(z.string(), z.string()).default({}),
    sourceActionId: actionIdSchema.optional(),
  })
  .strict();

export type ScopedFact = z.infer<typeof scopedFactSchema>;

export const planningGoalSchema = z
  .object({
    goalId: z.string().min(1),
    objectiveType: intentObjectiveTypeSchema,
    description: z.string().min(1),
    requiredFacts: z.array(scopedFactSchema).min(1),
    requestedOutputs: z.array(intentOutputTypeSchema),
  })
  .strict();

export type PlanningGoal = z.infer<typeof planningGoalSchema>;
