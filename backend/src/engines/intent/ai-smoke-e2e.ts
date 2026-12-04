import "dotenv/config";
import request from "supertest";
import { createApp } from "../../app.js";
import { parseAiEnv, type AuthEnvConfig } from "../../config/env.js";
import { closeDatabase, getPrismaClient, initDatabasePool } from "../../database/client.js";
import {
  assertConnectedTestDatabaseIdentity,
  assertSafeTestDatabaseUrl,
} from "../../database/test-db-guard.js";
import { AuthRepository } from "../../modules/auth/auth.repository.js";
import { PasswordService } from "../../security/password.service.js";
import {
  EVALUATION_INSTANT,
  evaluateInterpretation,
  loadEvaluationCases,
  selectEvaluationCases,
  verifyPersistedInterpretation,
} from "./evaluation.js";
import { observeLiveProvider, runLiveCases } from "./live-evaluation.js";
import { createIntentProviderFromEnv } from "./providers/provider.factory.js";
import { FixedReferenceClock } from "./reference-clock.js";
import type { IntentValidationOutcome } from "./intent.validator.js";

const E2E_AUTH_CONFIG: AuthEnvConfig = {
  jwtSecret: "phase07_live_e2e_smoke_jwt_secret_32plus_chars_01",
  csrfSecret: "phase07_live_e2e_smoke_csrf_secret_32plus_chars_02",
  jwtIssuer: "intentflow-api",
  jwtAudience: "intentflow-web",
  jwtExpiresInSeconds: 3600,
  sessionTtlSeconds: 3600,
  bcryptRounds: 10,
  cookieSecure: false,
  authRateLimitMax: 50,
  authRateLimitWindowMs: 60_000,
};

interface AuthenticatedSession {
  agent: ReturnType<typeof request.agent>;
  csrfToken: string;
}

async function loginRoleSession(
  app: ReturnType<typeof createApp>,
  email: string,
  password: string,
): Promise<AuthenticatedSession> {
  const agent = request.agent(app);
  const preauthCsrfRes = await agent.get("/api/v1/auth/csrf").expect(200);
  const preauthCsrf = (preauthCsrfRes.body as { data: { csrfToken: string } }).data.csrfToken;

  await agent
    .post("/api/v1/auth/login")
    .set("X-CSRF-Token", preauthCsrf)
    .send({ email, password })
    .expect(200);

  const authCsrfRes = await agent.get("/api/v1/auth/csrf").expect(200);
  const csrfToken = (authCsrfRes.body as { data: { csrfToken: string } }).data.csrfToken;
  return { agent, csrfToken };
}

async function main() {
  const config = parseAiEnv(process.env);
  if (!config.aiEnabled || !config.geminiApiKey) {
    throw new Error("Set AI_ENABLED=true and configure GEMINI_API_KEY in ignored backend/.env");
  }

  const cases = selectEvaluationCases(loadEvaluationCases(), [
    "eval-01",
    "eval-02",
    "eval-03",
    "eval-05",
    "eval-06",
    "eval-08",
    "eval-13",
    "eval-32",
  ]);

  const target = assertSafeTestDatabaseUrl({
    testDatabaseUrl: process.env.TEST_DATABASE_URL,
    devDatabaseUrl: process.env.DATABASE_URL,
  });
  initDatabasePool(target.url);

  try {
    const prisma = getPrismaClient();
    await assertConnectedTestDatabaseIdentity(prisma);

    const passwordService = new PasswordService(E2E_AUTH_CONFIG.bcryptRounds);
    const e2ePasswords: Record<"ADMIN" | "MANAGER" | "VIEWER", string> = {
      ADMIN: "E2eSmoke!Admin_11",
      MANAGER: "E2eSmoke!Manager_22",
      VIEWER: "E2eSmoke!Viewer_33",
    };

    const roleUserIds: Record<"ADMIN" | "MANAGER" | "VIEWER", string> = {
      ADMIN: "",
      MANAGER: "",
      VIEWER: "",
    };
    for (const role of ["ADMIN", "MANAGER", "VIEWER"] as const) {
      const email = `${role.toLowerCase()}@intentflow.demo`;
      const hash = await passwordService.hash(e2ePasswords[role]);
      const updated = await prisma.user.update({
        where: { email },
        data: { passwordHash: hash, isActive: true },
        select: { id: true },
      });
      roleUserIds[role] = updated.id;
    }

    const { provider, metrics } = observeLiveProvider(createIntentProviderFromEnv(config));
    const app = createApp({
      nodeEnv: "test",
      prisma,
      auth: {
        authConfig: E2E_AUTH_CONFIG,
        authStore: new AuthRepository(prisma),
      },
      intent: {
        aiConfig: config,
        intentProvider: provider,
        referenceClock: new FixedReferenceClock(EVALUATION_INSTANT),
      },
    });

    const sessions: Record<"ADMIN" | "MANAGER" | "VIEWER", AuthenticatedSession> = {
      ADMIN: await loginRoleSession(app, "admin@intentflow.demo", e2ePasswords.ADMIN),
      MANAGER: await loginRoleSession(app, "manager@intentflow.demo", e2ePasswords.MANAGER),
      VIEWER: await loginRoleSession(app, "viewer@intentflow.demo", e2ePasswords.VIEWER),
    };

    const result = await runLiveCases({
      mode: "authenticated-api",
      model: config.geminiModel,
      cases,
      metrics,
      async execute(row) {
        await new Promise((resolve) => setTimeout(resolve, 600));
        const session = sessions[row.role];
        const res = await session.agent
          .post("/api/v1/intents")
          .set("X-CSRF-Token", session.csrfToken)
          .send({ objective: row.objective });

        const body = res.body as {
          error?: { code?: string };
          data?: {
            workflowId: string;
            workflowStatus: string;
            interpretationStatus: IntentValidationOutcome["interpretationStatus"];
            intent: IntentValidationOutcome["intent"];
            clarifications: IntentValidationOutcome["clarifications"];
            unsupportedReason?: string | null;
            suggestedAlternative?: string | null;
          };
        };
        if (res.status !== 200) {
          return {
            status: "ERROR",
            failures: [`HTTP ${res.status}: ${body.error?.code ?? "UNKNOWN_ERROR"}`],
          };
        }
        if (!body.data?.workflowId) {
          return { status: "ERROR", failures: ["Missing workflowId in /api/v1/intents response"] };
        }

        const [workflow, workflowStepCount, auditLogs] = await Promise.all([
          prisma.workflow.findUnique({
            where: { id: body.data.workflowId },
            select: {
              id: true,
              ownerUserId: true,
              status: true,
              intentType: true,
              interpretedGoalJson: true,
              clarificationPrompt: true,
              clarificationMetaJson: true,
              planJson: true,
              totalPlannedCost: true,
              resultDescriptorsJson: true,
              completedAt: true,
            },
          }),
          prisma.workflowStep.count({
            where: { workflowId: body.data.workflowId },
          }),
          prisma.auditLog.findMany({
            where: { workflowId: body.data.workflowId },
            select: { eventType: true, outcome: true, actorUserId: true },
          }),
        ]);

        const outcome: IntentValidationOutcome = {
          interpretationStatus: body.data.interpretationStatus,
          intent: body.data.intent,
          clarifications: body.data.clarifications,
          unsupportedReason: body.data.unsupportedReason ?? null,
          suggestedAlternative: body.data.suggestedAlternative ?? null,
        };

        const failures = [
          ...evaluateInterpretation(row, metrics.last?.parsed.objectiveType, outcome),
          ...verifyPersistedInterpretation({
            testCase: row,
            expectedOwnerUserId: roleUserIds[row.role],
            outcome,
            workflow,
            workflowStepCount,
            auditLogs,
          }),
        ];
        return { status: outcome.interpretationStatus, failures };
      },
    });

    console.log(JSON.stringify(result, null, 2));
    if (!result.verified) {
      process.exitCode = 1;
    }
  } finally {
    await closeDatabase();
  }
}

main().catch((error: unknown) => {
  console.error(
    JSON.stringify({
      mode: "authenticated-api",
      verified: false,
      reason:
        error instanceof Error && /AI_ENABLED|GEMINI_API_KEY/.test(error.message)
          ? "AI_ENABLED=true and a configured GEMINI_API_KEY are required (0 provider calls)"
          : "Unable to initialize authenticated E2E evaluation. Check test DB, seeded accounts and provider configuration.",
    }),
  );
  process.exitCode = 1;
});
