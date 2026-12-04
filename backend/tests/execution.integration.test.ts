import type { ProviderIntentOutput } from "@intentflow/shared";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { seedCatalog } from "../prisma/seed/catalog.seed.js";
import { seedRbac } from "../prisma/seed/rbac.seed.js";
import { seedSales } from "../prisma/seed/sales.seed.js";
import { createApp } from "../src/app.js";
import { parseAiEnv, type AuthEnvConfig } from "../src/config/env.js";
import { closeDatabase, getPrismaClient, initDatabasePool } from "../src/database/client.js";
import {
  assertConnectedTestDatabaseIdentity,
  assertSafeTestDatabaseUrl,
} from "../src/database/test-db-guard.js";
import { loadEvaluationCases } from "../src/engines/intent/evaluation.js";
import type { IntentProvider } from "../src/engines/intent/providers/intent-provider.js";
import { FixedReferenceClock } from "../src/engines/intent/reference-clock.js";
import { AuthRepository } from "../src/modules/auth/auth.repository.js";
import { PasswordService } from "../src/security/password.service.js";

const verifiedTarget = assertSafeTestDatabaseUrl({
  testDatabaseUrl: process.env.TEST_DATABASE_URL,
  devDatabaseUrl:
    process.env.INTENTFLOW_TEST_GUARD_VERIFIED === "1" ? undefined : process.env.DATABASE_URL,
});
const testDbUrl = verifiedTarget.url;

const AUTH_CFG: AuthEnvConfig = {
  jwtSecret: "phase09_execution_integration_jwt_secret_32plus_chars",
  csrfSecret: "phase09_execution_integration_csrf_secret_32plus_chars",
  jwtIssuer: "intentflow-api",
  jwtAudience: "intentflow-web",
  jwtExpiresInSeconds: 3600,
  sessionTtlSeconds: 3600,
  bcryptRounds: 10,
  cookieSecure: false,
  authRateLimitMax: 50,
  authRateLimitWindowMs: 60_000,
};

async function loginAgent(app: ReturnType<typeof createApp>, email: string, password: string) {
  const agent = request.agent(app);
  const csrfRes = await agent.get("/api/v1/auth/csrf").expect(200);
  const preauthCsrf = (csrfRes.body as { data: { csrfToken: string } }).data.csrfToken;
  await agent
    .post("/api/v1/auth/login")
    .set("X-CSRF-Token", preauthCsrf)
    .send({ email, password })
    .expect(200);
  const authedCsrf = await agent.get("/api/v1/auth/csrf").expect(200);
  return {
    agent,
    csrfToken: (authedCsrf.body as { data: { csrfToken: string } }).data.csrfToken,
  };
}

describe("Phase 09 Real PostgreSQL Workflow Execution, Concurrency, Approval Pause & Security Suite", () => {
  const passwords = {
    admin: "AdminPass123!",
    manager: "ManagerPass123!",
    viewer: "ViewerPass123!",
  };
  let nextProviderHandler: (objective: string) => Promise<ProviderIntentOutput>;

  beforeAll(async () => {
    initDatabasePool(testDbUrl);
    const prisma = getPrismaClient();
    await assertConnectedTestDatabaseIdentity(prisma, verifiedTarget.databaseName);

    await prisma.auditLog.deleteMany();
    await prisma.workflowStepAttempt.deleteMany();
    await prisma.workflowExecution.deleteMany();
    await prisma.workflowApproval.deleteMany();
    await prisma.workflowStep.deleteMany();
    await prisma.report.deleteMany();
    await prisma.purchaseOrderItem.deleteMany();
    await prisma.purchaseOrder.deleteMany();
    await prisma.workflowClarification.deleteMany();
    await prisma.workflow.deleteMany();
    await prisma.payment.deleteMany();
    await prisma.orderItem.deleteMany();
    await prisma.order.deleteMany();
    await prisma.customer.deleteMany();
    await prisma.inventory.deleteMany();
    await prisma.product.deleteMany();
    await prisma.supplier.deleteMany();
    await prisma.category.deleteMany();
    await prisma.operationConfirmation.deleteMany();
    await prisma.authSession.deleteMany();
    await prisma.user.deleteMany();
    await prisma.rolePermission.deleteMany();
    await prisma.permission.deleteMany();
    await prisma.role.deleteMany();

    await seedRbac(prisma);
    const catalog = await seedCatalog(prisma);
    await seedSales(prisma, catalog.products);

    const hasher = new PasswordService(10);
    await prisma.user.update({
      where: { email: "admin@intentflow.demo" },
      data: { passwordHash: await hasher.hash(passwords.admin) },
    });
    await prisma.user.update({
      where: { email: "manager@intentflow.demo" },
      data: { passwordHash: await hasher.hash(passwords.manager) },
    });
    await prisma.user.update({
      where: { email: "viewer@intentflow.demo" },
      data: { passwordHash: await hasher.hash(passwords.viewer) },
    });
  }, 30_000);

  beforeEach(async () => {
    const prisma = getPrismaClient();
    await prisma.auditLog.deleteMany();
    await prisma.workflowStepAttempt.deleteMany();
    await prisma.workflowExecution.deleteMany();
    await prisma.workflowApproval.deleteMany();
    await prisma.workflowStep.deleteMany();
    await prisma.report.deleteMany();
    await prisma.operationConfirmation.deleteMany();
    await prisma.workflowClarification.deleteMany();
    await prisma.workflow.deleteMany();
    await prisma.user.updateMany({ data: { isActive: true } });
    const eval01 = loadEvaluationCases().find((c) => c.id === "eval-01")!;
    nextProviderHandler = async () => eval01.providerSample;
  });

  afterAll(async () => {
    const prisma = getPrismaClient();
    await prisma.auditLog.deleteMany();
    await prisma.workflowStepAttempt.deleteMany();
    await prisma.workflowExecution.deleteMany();
    await prisma.workflowApproval.deleteMany();
    await prisma.workflowStep.deleteMany();
    await prisma.report.deleteMany();
    await prisma.operationConfirmation.deleteMany();
    await prisma.workflowClarification.deleteMany();
    await prisma.workflow.deleteMany();
    await closeDatabase();
  });

  function buildTestApp() {
    const prisma = getPrismaClient();
    const aiConfig = parseAiEnv({ AI_ENABLED: "true", GEMINI_API_KEY: "test_only_key_1234" });
    const fakeProvider: IntentProvider = {
      providerId: "fake-phase09-test",
      modelId: "fake-gemini-2.5-flash",
      interpret: async (req) => {
        const parsed = await nextProviderHandler(req.userObjective);
        return {
          providerId: "fake-phase09-test",
          modelId: "fake-gemini-2.5-flash",
          rawText: JSON.stringify(parsed),
          parsed,
          latencyMs: 5,
        };
      },
    };
    return createApp({
      auth: {
        authConfig: AUTH_CFG,
        authStore: new AuthRepository(prisma),
      },
      prisma,
      intent: {
        aiConfig,
        intentProvider: fakeProvider,
        referenceClock: new FixedReferenceClock(new Date("2026-12-02T12:00:00.000Z")),
      },
    });
  }

  it("executes Scenario 01 end-to-end into VERIFYING, persists attempts & Report, and replays idempotently", async () => {
    const app = buildTestApp();
    const prisma = getPrismaClient();
    const { agent, csrfToken } = await loginAgent(app, "admin@intentflow.demo", passwords.admin);

    const eval01 = loadEvaluationCases().find((c) => c.id === "eval-01")!;
    nextProviderHandler = async () => eval01.providerSample;

    const interpRes = await agent
      .post("/api/v1/intents")
      .set("X-CSRF-Token", csrfToken)
      .send({
        objective:
          "Find failed payments above ₹5,000 from the last 7 days, analyze failures, and generate CSV.",
      })
      .expect(200);
    const workflowId = (interpRes.body as { data: { workflowId: string } }).data.workflowId;

    await agent
      .post(`/api/v1/workflows/${workflowId}/plan`)
      .set("X-CSRF-Token", csrfToken)
      .send({})
      .expect(200);

    const execKey = "exec-idem-scenario01-001";
    const execRes = await agent
      .post(`/api/v1/workflows/${workflowId}/execute`)
      .set("X-CSRF-Token", csrfToken)
      .set("Idempotency-Key", execKey)
      .send({})
      .expect(200);

    const execData = (
      execRes.body as {
        data: {
          executionId: string;
          workflowStatus: string;
          executionStatus: string;
          readyForVerification: boolean;
          steps: Array<{ status: string; outcome: string }>;
        };
      }
    ).data;

    expect(execData.workflowStatus).toBe("VERIFYING");
    expect(execData.executionStatus).toBe("AWAITING_VERIFICATION");
    expect(execData.readyForVerification).toBe(true);
    expect(execData.steps.length).toBeGreaterThanOrEqual(2);
    expect(execData.steps.every((s) => s.status === "SUCCEEDED" && s.outcome === "SUCCEEDED")).toBe(
      true,
    );

    const wfRow = await prisma.workflow.findUniqueOrThrow({ where: { id: workflowId } });
    expect(wfRow.status).toBe("VERIFYING");

    const reportsCount = await prisma.report.count({ where: { workflowId } });
    expect(reportsCount).toBe(1);

    const attemptsCount = await prisma.workflowStepAttempt.count({
      where: { executionId: execData.executionId },
    });
    expect(attemptsCount).toBe(execData.steps.length);

    // Idempotent replay returns same executionId without creating duplicate Report
    const replayRes = await agent
      .post(`/api/v1/workflows/${workflowId}/execute`)
      .set("X-CSRF-Token", csrfToken)
      .set("Idempotency-Key", execKey)
      .send({})
      .expect(200);
    const replayData = (replayRes.body as { data: { executionId: string; replayed?: boolean } })
      .data;
    expect(replayData.executionId).toBe(execData.executionId);
    expect(replayData.replayed).toBe(true);
    expect(await prisma.report.count({ where: { workflowId } })).toBe(1);

    // Same-key conflicting expectedPlanVersion or deadlineMs rejected with 409
    await agent
      .post(`/api/v1/workflows/${workflowId}/execute`)
      .set("X-CSRF-Token", csrfToken)
      .set("Idempotency-Key", execKey)
      .send({ deadlineMs: 12_345 })
      .expect(409);

    // Authorized report download succeeds for owner
    const reportRow = await prisma.report.findFirstOrThrow({ where: { workflowId } });
    const dlRes = await agent.get(`/api/v1/reports/${reportRow.id}/download`).expect(200);
    expect(dlRes.text).toContain("Payment");

    // Revoking user permission blocks idempotent replay with 403
    const adminUser = await prisma.user.findUniqueOrThrow({
      where: { email: "admin@intentflow.demo" },
      include: { role: true },
    });
    const viewerRole = await prisma.role.findUniqueOrThrow({ where: { name: "VIEWER" } });
    await prisma.user.update({
      where: { id: adminUser.id },
      data: { roleId: viewerRole.id },
    });
    await agent
      .post(`/api/v1/workflows/${workflowId}/execute`)
      .set("X-CSRF-Token", csrfToken)
      .set("Idempotency-Key", execKey)
      .send({})
      .expect(403);
    await prisma.user.update({
      where: { id: adminUser.id },
      data: { roleId: adminUser.roleId },
    });
  });

  it("executes PREPARE and safely pauses in AWAITING_APPROVAL before EXECUTE on Scenario 03 and Scenario 02, reusing paused execution identity", async () => {
    const app = buildTestApp();
    const prisma = getPrismaClient();
    const { agent, csrfToken } = await loginAgent(app, "admin@intentflow.demo", passwords.admin);

    const eval03 = loadEvaluationCases().find((c) => c.id === "eval-03")!;
    nextProviderHandler = async () => eval03.providerSample;

    const beforePrices = await prisma.product.findMany({
      select: { id: true, priceInr: true },
      orderBy: { id: "asc" },
    });

    const interpRes = await agent
      .post("/api/v1/intents")
      .set("X-CSRF-Token", csrfToken)
      .send({
        objective: "Increase prices of all active premium skincare products by 10%.",
      })
      .expect(200);
    const workflowId = (interpRes.body as { data: { workflowId: string } }).data.workflowId;

    await agent
      .post(`/api/v1/workflows/${workflowId}/plan`)
      .set("X-CSRF-Token", csrfToken)
      .send({})
      .expect(200);

    const execRes = await agent
      .post(`/api/v1/workflows/${workflowId}/execute`)
      .set("X-CSRF-Token", csrfToken)
      .send({})
      .expect(200);

    const execData = (
      execRes.body as {
        data: {
          executionId: string;
          workflowStatus: string;
          executionStatus: string;
          requiresApproval: boolean;
          pausedAtStepId: string | null;
        };
      }
    ).data;

    expect(execData.workflowStatus).toBe("AWAITING_APPROVAL");
    expect(execData.executionStatus).toBe("PAUSED_FOR_APPROVAL");
    expect(execData.requiresApproval).toBe(true);
    expect(execData.pausedAtStepId).not.toBeNull();

    // IF-058: Repeated/concurrent requests on paused workflow reuse same executionId without creating new execution
    const [pauseRetry1, pauseRetry2] = await Promise.all([
      agent.post(`/api/v1/workflows/${workflowId}/execute`).set("X-CSRF-Token", csrfToken).send({}),
      agent.post(`/api/v1/workflows/${workflowId}/execute`).set("X-CSRF-Token", csrfToken).send({}),
    ]);
    expect(pauseRetry1.status).toBe(200);
    expect(pauseRetry2.status).toBe(200);
    expect((pauseRetry1.body as { data: { executionId: string } }).data.executionId).toBe(
      execData.executionId,
    );
    expect(await prisma.workflowExecution.count({ where: { workflowId } })).toBe(1);

    const afterPrices = await prisma.product.findMany({
      select: { id: true, priceInr: true },
      orderBy: { id: "asc" },
    });
    expect(afterPrices.map((p) => p.priceInr.toString())).toEqual(
      beforePrices.map((p) => p.priceInr.toString()),
    );

    // Scenario 02: Purchase Order preparation pauses before EXECUTE with 0 PurchaseOrder rows created
    const eval02 = loadEvaluationCases().find((c) => c.id === "eval-02")!;
    nextProviderHandler = async () => eval02.providerSample;
    const interp2 = await agent
      .post("/api/v1/intents")
      .set("X-CSRF-Token", csrfToken)
      .send({
        objective:
          "Identify low-stock products below 10 units and prepare supplier-grouped draft purchase orders to restock to 50 units.",
      })
      .expect(200);
    const wf2Id = (interp2.body as { data: { workflowId: string } }).data.workflowId;

    await agent
      .post(`/api/v1/workflows/${wf2Id}/plan`)
      .set("X-CSRF-Token", csrfToken)
      .send({})
      .expect(200);

    const poExec = await agent
      .post(`/api/v1/workflows/${wf2Id}/execute`)
      .set("X-CSRF-Token", csrfToken)
      .send({})
      .expect(200);
    const poExecData = (
      poExec.body as {
        data: { workflowStatus: string; executionStatus: string; requiresApproval: boolean };
      }
    ).data;
    expect(poExecData.workflowStatus).toBe("AWAITING_APPROVAL");
    expect(poExecData.executionStatus).toBe("PAUSED_FOR_APPROVAL");
    expect(poExecData.requiresApproval).toBe(true);
    expect(await prisma.purchaseOrder.count()).toBe(0);
    expect(await prisma.operationConfirmation.count()).toBeGreaterThanOrEqual(2);
  });

  it("enforces atomic claim under concurrency, rejects non-owners (403), and blocks tampered planHash (409)", async () => {
    const app = buildTestApp();
    const prisma = getPrismaClient();
    const { agent: adminAgent, csrfToken: adminCsrf } = await loginAgent(
      app,
      "admin@intentflow.demo",
      passwords.admin,
    );
    const { agent: managerAgent, csrfToken: managerCsrf } = await loginAgent(
      app,
      "manager@intentflow.demo",
      passwords.manager,
    );

    const eval01 = loadEvaluationCases().find((c) => c.id === "eval-01")!;
    nextProviderHandler = async () => eval01.providerSample;

    const interpRes = await adminAgent
      .post("/api/v1/intents")
      .set("X-CSRF-Token", adminCsrf)
      .send({
        objective:
          "Find failed payments above ₹5,000 from the last 7 days, analyze failures, and generate CSV.",
      })
      .expect(200);
    const workflowId = (interpRes.body as { data: { workflowId: string } }).data.workflowId;

    await adminAgent
      .post(`/api/v1/workflows/${workflowId}/plan`)
      .set("X-CSRF-Token", adminCsrf)
      .send({})
      .expect(200);

    // Non-owner blocked with 403
    await managerAgent
      .post(`/api/v1/workflows/${workflowId}/execute`)
      .set("X-CSRF-Token", managerCsrf)
      .send({})
      .expect(403);

    // Concurrent claim race: 1 wins (200), 1 gets 409 conflict
    const [r1, r2] = await Promise.all([
      adminAgent
        .post(`/api/v1/workflows/${workflowId}/execute`)
        .set("X-CSRF-Token", adminCsrf)
        .send({}),
      adminAgent
        .post(`/api/v1/workflows/${workflowId}/execute`)
        .set("X-CSRF-Token", adminCsrf)
        .send({}),
    ]);
    const statuses = [r1.status, r2.status].sort((a, b) => a - b);
    expect(statuses).toEqual([200, 409]);

    // Tampered planHash on a fresh workflow blocked with 409
    const interpRes2 = await adminAgent
      .post("/api/v1/intents")
      .set("X-CSRF-Token", adminCsrf)
      .send({
        objective:
          "Find failed payments above ₹5,000 from the last 7 days, analyze failures, and generate CSV.",
      })
      .expect(200);
    const wf2Id = (interpRes2.body as { data: { workflowId: string } }).data.workflowId;
    await adminAgent
      .post(`/api/v1/workflows/${wf2Id}/plan`)
      .set("X-CSRF-Token", adminCsrf)
      .send({})
      .expect(200);

    const wf2 = await prisma.workflow.findUniqueOrThrow({ where: { id: wf2Id } });
    const tamperedPlan = { ...(wf2.planJson as Record<string, unknown>), planHash: "0".repeat(64) };
    await prisma.workflow.update({
      where: { id: wf2Id },
      data: { planJson: tamperedPlan },
    });

    await adminAgent
      .post(`/api/v1/workflows/${wf2Id}/execute`)
      .set("X-CSRF-Token", adminCsrf)
      .send({})
      .expect(409);
  });
});
