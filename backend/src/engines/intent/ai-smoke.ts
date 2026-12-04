import "dotenv/config";
import { randomUUID } from "node:crypto";
import { permissionCodeSchema } from "@intentflow/shared";
import { parseAiEnv } from "../../config/env.js";
import { getPrismaClient, initDatabasePool, closeDatabase } from "../../database/client.js";
import {
  assertSafeTestDatabaseUrl,
  assertConnectedTestDatabaseIdentity,
} from "../../database/test-db-guard.js";
import { buildBusinessServices } from "../../modules/business.wiring.js";
import { createActionRegistry } from "../action-registry/action-registry.factory.js";
import { PermissionEngine } from "../permissions/permission.engine.js";
import { IntentEntityResolver } from "./entity-resolver.js";
import {
  EVALUATION_INSTANT,
  evaluateInterpretation,
  loadEvaluationCases,
  selectEvaluationCases,
} from "./evaluation.js";
import { observeLiveProvider, runLiveCases } from "./live-evaluation.js";
import {
  buildIntentSystemInstruction,
  INTENT_PROMPT_VERSION,
} from "./prompts/intent-interpreter.v1.js";
import { PROVIDER_OUTPUT_JSON_SCHEMA } from "./providers/intent-provider.js";
import { createIntentProviderFromEnv } from "./providers/provider.factory.js";
import { captureReferenceInstant, FixedReferenceClock } from "./reference-clock.js";
import { validateAndNormalizeIntent } from "./intent.validator.js";

async function main() {
  const config = parseAiEnv(process.env);
  if (!config.aiEnabled || !config.geminiApiKey) {
    throw new Error("Set AI_ENABLED=true and configure GEMINI_API_KEY in ignored backend/.env");
  }
  const cases = selectEvaluationCases(loadEvaluationCases(), [
    "eval-01",
    "eval-02",
    "eval-03",
    "eval-04",
    "eval-06",
    "eval-29",
    "eval-32",
    "eval-08",
  ]);
  const target = assertSafeTestDatabaseUrl({
    testDatabaseUrl: process.env.TEST_DATABASE_URL,
    devDatabaseUrl: process.env.DATABASE_URL,
  });
  initDatabasePool(target.url);
  try {
    const prisma = getPrismaClient();
    await assertConnectedTestDatabaseIdentity(prisma);
    const permissionEngine = new PermissionEngine();
    const services = buildBusinessServices(prisma, { permissionEngine });
    const registry = createActionRegistry(services, permissionEngine, { prisma });
    const resolver = new IntentEntityResolver(services, permissionEngine);
    const referenceInstant = captureReferenceInstant(new FixedReferenceClock(EVALUATION_INSTANT));
    const { provider, metrics } = observeLiveProvider(createIntentProviderFromEnv(config));
    const result = await runLiveCases({
      mode: "provider-only",
      model: config.geminiModel,
      cases,
      metrics,
      async execute(row) {
        await new Promise((resolve) => setTimeout(resolve, 600));
        const user = await prisma.user.findUniqueOrThrow({
          where: { email: row.role.toLowerCase() + "@intentflow.demo" },
          include: { role: { include: { rolePermissions: { include: { permission: true } } } } },
        });
        // This diagnostic supplies role catalogue context. No API session is used or claimed here.
        const actor = {
          userId: user.id,
          email: user.email,
          name: user.name,
          role: user.role.name,
          permissions: user.role.rolePermissions.map((p) =>
            permissionCodeSchema.parse(p.permission.code),
          ),
          sessionId: randomUUID(),
          sessionVersion: 1,
        };
        const response = await provider.interpret(
          {
            systemInstruction: buildIntentSystemInstruction({
              referenceTimestampIso: referenceInstant.iso,
              businessTimezone: referenceInstant.timezone,
              catalogue: registry.getAiSafeCatalogueForActor(actor, { includeUnavailable: true }),
            }),
            userObjective: row.objective,
            responseJsonSchema: PROVIDER_OUTPUT_JSON_SCHEMA,
          },
          {
            timeoutMs: config.aiRequestTimeoutMs,
            maxOutputTokens: config.aiMaxOutputTokens,
            maxRetries: 0,
          },
        );
        const outcome = await validateAndNormalizeIntent({
          providerOutput: response.parsed,
          referenceInstant,
          actor,
          businessCtx: { actor, correlationId: randomUUID() },
          workflowId: randomUUID(),
          registry,
          permissionEngine,
          entityResolver: resolver,
          promptVersion: INTENT_PROMPT_VERSION,
          providerId: response.providerId,
          modelId: response.modelId,
        });
        return {
          status: outcome.interpretationStatus,
          failures: evaluateInterpretation(row, response.parsed.objectiveType, outcome),
        };
      },
    });
    console.log(JSON.stringify(result, null, 2));
    if (!result.verified) process.exitCode = 1;
  } finally {
    await closeDatabase();
  }
}
main().catch((error: unknown) => {
  console.error(
    JSON.stringify({
      mode: "provider-only",
      verified: false,
      reason:
        error instanceof Error && /AI_ENABLED|GEMINI_API_KEY/.test(error.message)
          ? "AI_ENABLED=true and a configured GEMINI_API_KEY are required (0 provider calls)"
          : "Unable to initialize guarded evaluation. Check test DB, seeded accounts and provider configuration.",
    }),
  );
  process.exitCode = 1;
});
