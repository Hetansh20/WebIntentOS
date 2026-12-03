import {
  INTENT_OBJECTIVE_TYPES,
  normalizedIntentSchema,
  providerIntentOutputSchema,
} from "@intentflow/shared";
import type { PrismaClient } from "../../generated/prisma/client.js";
import { buildBusinessServices } from "../../modules/business.wiring.js";
import { createActionRegistry } from "../action-registry/action-registry.factory.js";
import { PermissionEngine } from "../permissions/permission.engine.js";
import {
  normalizeDateRangeWithClock,
  normalizeInrMoneyExpression,
  normalizePercentageValue,
} from "./intent.normalizer.js";
import {
  buildIntentSystemInstruction,
  INTENT_PROMPT_VERSION,
} from "./prompts/intent-interpreter.v1.js";
import { PROVIDER_OUTPUT_JSON_SCHEMA } from "./providers/intent-provider.js";
import { captureReferenceInstant, FixedReferenceClock } from "./reference-clock.js";

function main(): void {
  const permissionEngine = new PermissionEngine();
  const dummyPrisma = {} as PrismaClient;
  const services = buildBusinessServices(dummyPrisma, {
    permissionEngine,
  } as unknown as Parameters<typeof buildBusinessServices>[1]);
  const registry = createActionRegistry(services, permissionEngine);

  const sampleActor = {
    userId: "00000000-0000-4000-8000-000000000001",
    email: "verify@intentflow.local",
    name: "Intent Verifier",
    role: "ADMIN" as const,
    permissions: [
      "workflows:create" as const,
      "payments:read" as const,
      "reports:generate" as const,
    ],
    sessionId: "00000000-0000-4000-8000-000000000002",
    sessionVersion: 1,
  };

  const clock = new FixedReferenceClock("2026-12-02T12:00:00.000Z");
  const refInstant = captureReferenceInstant(clock);
  const catalogue = registry.getAiSafeCatalogueForActor(sampleActor, { includeUnavailable: true });
  const systemInstruction = buildIntentSystemInstruction({
    referenceTimestampIso: refInstant.iso,
    businessTimezone: refInstant.timezone,
    catalogue,
  });

  // Verify money, percentage, and date normalizers
  const money5k = normalizeInrMoneyExpression("5k", "INR");
  const moneyLakh = normalizeInrMoneyExpression("1.5 lakh", "INR");
  if (
    !money5k.ok ||
    money5k.inrString !== "5000.00" ||
    !moneyLakh.ok ||
    moneyLakh.inrString !== "150000.00"
  ) {
    throw new Error("Money normalization verification failed.");
  }

  if (normalizePercentageValue("10%") !== 10) {
    throw new Error("Percentage normalization verification failed.");
  }

  const dateRes = normalizeDateRangeWithClock(
    { kind: "RELATIVE_DAYS", days: 7 },
    refInstant.instant,
  );
  if (!dateRes.ok || dateRes.interval.fromUtcIso !== "2026-11-25T12:00:00.000Z") {
    throw new Error("Fixed reference-clock date normalization verification failed.");
  }

  // Verify provider & normalized intent schemas
  const sampleProviderParsed = providerIntentOutputSchema.parse({
    schemaVersion: "1.0",
    objectiveType: "PAYMENT_INVESTIGATION",
    entity: "PAYMENTS",
    subObjectives: [],
    parameters: {
      status: "FAILED",
      amountFilter: { operator: "GT", amountRaw: "₹5,000", currency: "INR" },
      dateRange: { kind: "RELATIVE_DAYS", days: 7 },
    },
    requestedOutputs: ["MATCHING_RECORDS", "FAILURE_ANALYSIS", "CSV_REPORT"],
    missingParameters: [],
    ambiguities: [],
  });

  normalizedIntentSchema.parse({
    schemaVersion: "1.0",
    interpretationId: "00000000-0000-4000-8000-000000000010",
    workflowId: "00000000-0000-4000-8000-000000000011",
    referenceTimestampIso: refInstant.iso,
    businessTimezone: refInstant.timezone,
    objectiveType: sampleProviderParsed.objectiveType,
    entity: sampleProviderParsed.entity,
    subObjectives: [],
    resolvedDateRange: dateRes.interval,
    normalizedMoneyFilter: { operator: "GT", amountInr: "5000.00", currency: "INR" },
    normalizedFilters: { status: "FAILED" },
    resolvedEntities: { productIds: [], supplierIds: [] },
    canonicalScopeFingerprint: "0123456789abcdef0123456789abcdef",
    requestedOutputs: sampleProviderParsed.requestedOutputs,
    requiredPermissions: ["workflows:create", "payments:read"],
    requiresHumanApproval: false,
    autonomousExecutionBlockedByPhase: false,
    candidateActionIds: ["payments.analyze_failures"],
    promptVersion: INTENT_PROMPT_VERSION,
    providerId: "gemini",
    modelId: "gemini-2.5-flash",
  });

  console.log(
    JSON.stringify(
      {
        verified: true,
        promptVersion: INTENT_PROMPT_VERSION,
        objectiveTypesCount: INTENT_OBJECTIVE_TYPES.length,
        providerSchemaProperties: Object.keys(PROVIDER_OUTPUT_JSON_SCHEMA.properties as object)
          .length,
        systemInstructionLength: systemInstruction.length,
        referenceTimestampIso: refInstant.iso,
      },
      null,
      2,
    ),
  );
}

main();
