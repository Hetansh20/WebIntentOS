import { readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import {
  actionIdSchema,
  intentInterpretationStatusSchema,
  intentObjectiveTypeSchema,
  intentOutputTypeSchema,
  normalizedIntentSchema,
  providerIntentOutputSchema,
  roleCodeSchema,
  type ProviderIntentOutput,
} from "@intentflow/shared";
import type { IntentValidationOutcome } from "./intent.validator.js";

export const EVALUATION_INSTANT = "2026-12-02T12:00:00.000Z";
const intervalExpectation = z
  .object({
    fromUtcIso: z.iso.datetime(),
    toExclusiveUtcIso: z.iso.datetime(),
    toExclusive: z.boolean(),
  })
  .strict();
const expectedIntentSchema = z
  .object({
    normalizedMoneyFilter: normalizedIntentSchema.shape.normalizedMoneyFilter
      .unwrap()
      .unwrap()
      .optional(),
    normalizedPriceAdjustment: normalizedIntentSchema.shape.normalizedPriceAdjustment
      .unwrap()
      .unwrap()
      .optional(),
    normalizedStockTarget: z
      .object({ threshold: z.number(), targetStock: z.number() })
      .strict()
      .optional(),
    normalizedFilters: z.record(z.string(), z.json()).optional(),
    resolvedDateRange: intervalExpectation.optional(),
    resolvedComparisonPeriodA: intervalExpectation.optional(),
    resolvedComparisonPeriodB: intervalExpectation.optional(),
    requestedOutputs: z.array(intentOutputTypeSchema),
    requiresHumanApproval: z.boolean(),
    autonomousExecutionBlockedByPhase: z.boolean(),
  })
  .strict();
const evaluationCaseSchema = z
  .object({
    id: z.string(),
    category: z.string(),
    objective: z.string(),
    role: roleCodeSchema,
    expectedObjectiveType: intentObjectiveTypeSchema,
    expectedStatus: z.union([intentInterpretationStatusSchema, z.literal("VALIDATION_ERROR")]),
    expectedIntent: expectedIntentSchema.optional(),
    expectedActions: z.array(actionIdSchema).optional(),
    expectedProductCount: z.number().int().optional(),
    expectedClarificationFields: z.array(z.string()).optional(),
    providerSample: providerIntentOutputSchema,
  })
  .strict()
  .refine(
    (c) =>
      c.expectedStatus !== "READY_FOR_PLANNING" || (c.expectedIntent && c.expectedActions?.length),
    {
      message:
        "Planning-ready cases require explicit output, action and normalized-parameter expectations.",
    },
  );
export type EvaluationCase = z.infer<typeof evaluationCaseSchema>;

export function loadEvaluationCases(): EvaluationCase[] {
  const file = new URL("../../../tests/fixtures/intent-evaluation/cases.json", import.meta.url);
  const rows = z.array(evaluationCaseSchema).parse(JSON.parse(readFileSync(file, "utf8")));
  if (new Set(rows.map((r) => r.id)).size !== rows.length)
    throw new Error("Duplicate evaluation case ID");
  return rows;
}

export function selectEvaluationCases(rows: EvaluationCase[], ids: string[]) {
  return ids.map((id) => {
    const found = rows.find((row) => row.id === id);
    if (!found) throw new Error("Missing evaluation case " + id);
    return found;
  });
}

function checkExpected(expected: unknown, actual: unknown, path: string, failures: string[]) {
  if (Array.isArray(expected)) {
    if (!Array.isArray(actual) || !isDeepStrictEqual([...expected].sort(), [...actual].sort())) {
      failures.push(path + " differs from expected set");
    }
  } else if (expected && typeof expected === "object") {
    for (const [key, value] of Object.entries(expected)) {
      checkExpected(
        value,
        actual && typeof actual === "object" ? Reflect.get(actual, key) : undefined,
        path + "." + key,
        failures,
      );
    }
  } else if (actual !== expected)
    failures.push(
      path + " expected " + JSON.stringify(expected) + "; observed " + JSON.stringify(actual),
    );
}

export function evaluateInterpretation(
  testCase: EvaluationCase,
  providerType: ProviderIntentOutput["objectiveType"] | undefined,
  outcome: IntentValidationOutcome,
): string[] {
  const failures: string[] = [];
  checkExpected(testCase.expectedObjectiveType, providerType, "provider.objectiveType", failures);
  checkExpected(
    testCase.expectedStatus,
    outcome.interpretationStatus,
    "interpretationStatus",
    failures,
  );
  if (testCase.expectedStatus === "READY_FOR_PLANNING") {
    checkExpected(
      testCase.expectedObjectiveType,
      outcome.intent?.objectiveType,
      "intent.objectiveType",
      failures,
    );
    checkExpected(
      EVALUATION_INSTANT,
      outcome.intent?.referenceTimestampIso,
      "referenceTimestampIso",
      failures,
    );
    checkExpected(testCase.expectedIntent, outcome.intent, "intent", failures);
    checkExpected(
      testCase.expectedActions,
      outcome.intent?.candidateActionIds,
      "candidateActionIds",
      failures,
    );
    if (testCase.expectedProductCount !== undefined)
      checkExpected(
        testCase.expectedProductCount,
        outcome.intent?.resolvedEntities.productIds.length,
        "productCount",
        failures,
      );
    if (outcome.clarifications.length)
      failures.push("Unexpected clarification for complete objective");
  } else if (outcome.intent !== null) failures.push("Unexpected normalized planning intent");
  if (testCase.expectedStatus !== "NEEDS_CLARIFICATION" && outcome.clarifications.length)
    failures.push(
      "Unexpected clarification details: " +
        outcome.clarifications.map((c) => `${c.field}(${c.kind})=${c.message}`).join("; "),
    );
  for (const field of testCase.expectedClarificationFields ?? []) {
    if (!outcome.clarifications.some((q) => q.field === field))
      failures.push("Missing clarification for " + field);
  }
  return failures;
}

export interface PersistedWorkflowSnapshot {
  id: string;
  ownerUserId: string;
  status: string;
  intentType: string | null;
  interpretedGoalJson: unknown;
  clarificationPrompt: string | null;
  clarificationMetaJson: unknown;
  planJson: unknown;
  totalPlannedCost: number | null;
  resultDescriptorsJson: unknown;
  completedAt: Date | null;
}

export function verifyPersistedInterpretation(params: {
  testCase: EvaluationCase;
  expectedOwnerUserId: string;
  outcome: IntentValidationOutcome;
  workflow: PersistedWorkflowSnapshot | null;
  workflowStepCount: number;
  auditLogs: ReadonlyArray<{ eventType: string; outcome: string; actorUserId: string | null }>;
}): string[] {
  const failures: string[] = [];
  const { testCase, expectedOwnerUserId, outcome, workflow, workflowStepCount, auditLogs } = params;
  if (!workflow) {
    failures.push("Workflow row was not persisted in intentflow_test");
    return failures;
  }
  if (workflow.ownerUserId !== expectedOwnerUserId) {
    failures.push(
      `persisted.ownerUserId expected ${expectedOwnerUserId}; observed ${workflow.ownerUserId}`,
    );
  }
  const expectedWorkflowStatus =
    testCase.expectedStatus === "READY_FOR_PLANNING"
      ? "PLANNING"
      : testCase.expectedStatus === "NEEDS_CLARIFICATION"
        ? "AWAITING_CLARIFICATION"
        : "BLOCKED";
  if (workflow.status !== expectedWorkflowStatus) {
    failures.push(
      `persisted.status expected ${expectedWorkflowStatus}; observed ${workflow.status}`,
    );
  }
  const expectedIntentType = outcome.intent?.objectiveType ?? outcome.interpretationStatus;
  if (workflow.intentType !== expectedIntentType) {
    failures.push(
      `persisted.intentType expected ${expectedIntentType}; observed ${String(workflow.intentType)}`,
    );
  }
  if (workflowStepCount !== 0) {
    failures.push(`Expected 0 workflow steps after interpretation; observed ${workflowStepCount}`);
  }
  if (
    workflow.planJson !== null ||
    workflow.totalPlannedCost !== null ||
    workflow.resultDescriptorsJson !== null ||
    workflow.completedAt !== null
  ) {
    failures.push("Persisted workflow contains fabricated planning or execution artifacts");
  }
  if (testCase.expectedStatus === "READY_FOR_PLANNING" && outcome.intent) {
    const persisted = workflow.interpretedGoalJson as Record<string, unknown> | null;
    if (!persisted || typeof persisted !== "object") {
      failures.push("Missing persisted interpretedGoalJson object");
    } else {
      for (const field of [
        "objectiveType",
        "referenceTimestampIso",
        "requestedOutputs",
        "resolvedDateRange",
        "resolvedComparisonPeriodA",
        "resolvedComparisonPeriodB",
        "normalizedMoneyFilter",
        "normalizedPriceAdjustment",
        "normalizedStockTarget",
        "normalizedFilters",
      ] as const) {
        if (!isDeepStrictEqual(persisted[field], outcome.intent[field])) {
          failures.push(`persisted.interpretedGoalJson.${field} differs from validated response`);
        }
      }
    }
  } else if (testCase.expectedStatus === "NEEDS_CLARIFICATION") {
    if (!workflow.clarificationPrompt || workflow.clarificationPrompt.trim().length === 0) {
      failures.push("Missing persisted clarificationPrompt");
    }
    if (!isDeepStrictEqual(workflow.clarificationMetaJson, outcome.clarifications)) {
      failures.push("persisted.clarificationMetaJson differs from validated clarifications");
    }
  } else {
    const persisted = workflow.interpretedGoalJson as Record<string, unknown> | null;
    if (!persisted || persisted.interpretationStatus !== testCase.expectedStatus) {
      failures.push(
        `persisted.interpretedGoalJson.interpretationStatus expected ${testCase.expectedStatus}`,
      );
    }
  }
  if (auditLogs.length === 0) {
    failures.push("No AuditLog entries persisted for interpreted workflow");
  } else if (!auditLogs.some((entry) => entry.actorUserId === expectedOwnerUserId)) {
    failures.push("AuditLog entries missing expected actorUserId");
  }
  return failures;
}
