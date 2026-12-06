import { z } from "zod";
import { paginationMetaSchema, uuidSchema } from "./common.schema.js";

export const planOptimalitySchema = z.enum(["OPTIMAL", "BOUNDED", "HEURISTIC", "NOT_OPTIMAL"]);
export type PlanOptimality = z.infer<typeof planOptimalitySchema>;

export const optimizationExplanationSchema = z.object({
  workflowId: uuidSchema,
  planVersion: z.number().int().nonnegative(),
  planHash: z.string().min(1),
  optimality: planOptimalitySchema,
  optimalityLabel: z.string().min(1),
  totalCostUnits: z.number().nonnegative(),
  totalDurationMs: z.number().nonnegative().nullable(),
  stepCount: z.number().int().nonnegative(),
  selectedActions: z.array(z.string()),
  rejectedAlternatives: z.array(
    z.object({
      actionId: z.string(),
      reason: z.string(),
      estimatedCostUnits: z.number().nonnegative().optional(),
    }),
  ),
  rationale: z.string().min(1),
});
export type OptimizationExplanationDto = z.infer<typeof optimizationExplanationSchema>;

export const savedObjectiveSchema = z.object({
  id: uuidSchema,
  ownerUserId: uuidSchema,
  name: z.string().min(1).max(120),
  description: z.string().max(500).nullable(),
  objectiveText: z.string().min(3).max(2000),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type SavedObjectiveDto = z.infer<typeof savedObjectiveSchema>;

export const createSavedObjectiveRequestSchema = z.object({
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().max(500).nullable().optional(),
  objectiveText: z.string().trim().min(5).max(2000),
});
export type CreateSavedObjectiveRequest = z.infer<typeof createSavedObjectiveRequestSchema>;

export const updateSavedObjectiveRequestSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  description: z.string().trim().max(500).nullable().optional(),
  objectiveText: z.string().trim().min(5).max(2000).optional(),
});
export type UpdateSavedObjectiveRequest = z.infer<typeof updateSavedObjectiveRequestSchema>;

export const savedObjectivesListDataSchema = z.object({
  items: z.array(savedObjectiveSchema),
  pagination: paginationMetaSchema,
});
export type SavedObjectivesListData = z.infer<typeof savedObjectivesListDataSchema>;

export const benchmarkMethodSchema = z.enum(["MANUAL", "INTENT"]);
export type BenchmarkMethod = z.infer<typeof benchmarkMethodSchema>;

export const benchmarkTrialSchema = z.object({
  scenarioId: z.string().min(1),
  scenarioName: z.string().min(1),
  method: benchmarkMethodSchema,
  trialNumber: z.number().int().positive(),
  elapsedMs: z.number().nonnegative(),
  interactionCount: z.number().int().nonnegative(),
  navigationCount: z.number().int().nonnegative(),
  passed: z.boolean(),
  verified: z.boolean(),
  recordedAt: z.string().datetime(),
});
export type BenchmarkTrialDto = z.infer<typeof benchmarkTrialSchema>;

export const benchmarkScenarioSummarySchema = z.object({
  scenarioId: z.string().min(1),
  scenarioName: z.string().min(1),
  trialsPerMethod: z.number().int().positive(),
  manualMedianMs: z.number().nonnegative(),
  intentMedianMs: z.number().nonnegative(),
  speedupFactor: z.number().nonnegative(),
  manualMedianInteractions: z.number().nonnegative(),
  intentMedianInteractions: z.number().nonnegative(),
  interactionReductionPct: z.number(),
  manualPassRate: z.number().min(0).max(1),
  intentPassRate: z.number().min(0).max(1),
});
export type BenchmarkScenarioSummaryDto = z.infer<typeof benchmarkScenarioSummarySchema>;

export const benchmarkReportSchema = z.object({
  generatedAt: z.string().datetime(),
  environment: z.object({
    browser: z.string(),
    database: z.string(),
    providerMode: z.string(),
    trialsPerMethod: z.number().int().positive(),
  }),
  scenarios: z.array(benchmarkScenarioSummarySchema),
  trials: z.array(benchmarkTrialSchema),
});
export type BenchmarkReportDto = z.infer<typeof benchmarkReportSchema>;
