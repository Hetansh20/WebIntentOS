import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import type { ClarificationQuestion } from "@intentflow/shared";
import { mergeClarificationAnswers } from "./clarification-merger.js";
import { assertValidClarificationTransition } from "./clarification-state-machine.js";

export async function runClarificationVerification(): Promise<Record<string, unknown>> {
  assertValidClarificationTransition("OPEN", "PARTIALLY_ANSWERED");
  assertValidClarificationTransition("PARTIALLY_ANSWERED", "RESOLVED");

  const serumId = randomUUID();
  const refIso = "2026-12-02T12:00:00.000Z";
  const questions: ClarificationQuestion[] = [
    {
      id: "q-product",
      kind: "ENTITY_SELECTION",
      field: "productIds",
      message: "Which serum would you like to update?",
      options: [{ id: serumId, label: "Night Repair Serum" }],
    },
    {
      id: "q-price",
      kind: "MISSING_PARAMETER",
      field: "normalizedPriceAdjustment",
      message: "How should the selected product price change?",
    },
  ];

  const partialIntent = {
    schemaVersion: "1.0",
    interpretationId: randomUUID(),
    workflowId: randomUUID(),
    referenceTimestampIso: refIso,
    businessTimezone: "Asia/Kolkata",
    objectiveType: "PRODUCT_PRICE_UPDATE",
    entity: "PRODUCTS",
    subObjectives: [],
    resolvedDateRange: null,
    resolvedComparisonPeriodA: null,
    resolvedComparisonPeriodB: null,
    normalizedMoneyFilter: null,
    normalizedPriceAdjustment: null,
    normalizedStockTarget: null,
    normalizedFilters: { isActive: true },
    resolvedEntities: { productIds: [], supplierIds: [] },
    canonicalScopeFingerprint: "0123456789abcdef0123456789abcdef",
    requestedOutputs: ["PRICE_PREVIEW"],
    requiredPermissions: ["products:read", "products:update_price"],
    requiresHumanApproval: true,
    autonomousExecutionBlockedByPhase: false,
    candidateActionIds: ["products.update_price"],
    promptVersion: "intent-interpreter.v2",
    providerId: "gemini",
    modelId: "gemini-2.5-flash",
  };

  // Step 1: Partial answer leaves 1 question open
  const partialRes = mergeClarificationAnswers({
    partialIntentRaw: partialIntent,
    questions,
    previousAnswers: [],
    newAnswers: [{ questionId: "q-product", field: "productIds", productId: serumId }],
    referenceTimestampIso: refIso,
  });
  if (partialRes.isResolved || partialRes.remainingQuestions.length !== 1) {
    throw new Error("Expected partial clarification to remain unresolved.");
  }

  // Step 2: Second answer resolves complete intent & preserves referenceTimestampIso
  const fullRes = mergeClarificationAnswers({
    partialIntentRaw: partialRes.partialIntentJson,
    questions,
    previousAnswers: partialRes.mergedAnswers,
    newAnswers: [
      {
        questionId: "q-price",
        field: "normalizedPriceAdjustment",
        operation: "PERCENTAGE_INCREASE",
        percentage: 10,
      },
    ],
    referenceTimestampIso: refIso,
  });
  if (!fullRes.isResolved || !fullRes.resolvedIntent) {
    throw new Error("Expected full clarification to resolve NormalizedIntent.");
  }
  if (fullRes.resolvedIntent.referenceTimestampIso !== refIso) {
    throw new Error("Clarification must preserve original IF-025 referenceTimestampIso.");
  }

  return {
    verified: true,
    mode: "OFFLINE_CLARIFICATION_STATE_MACHINE_AND_MERGE",
    partialHandled: true,
    resolvedProductId: fullRes.resolvedIntent.resolvedEntities.productIds[0],
    referenceClockPreserved: fullRes.resolvedIntent.referenceTimestampIso === refIso,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runClarificationVerification()
    .then((summary) => {
      console.log(JSON.stringify(summary, null, 2));
    })
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
