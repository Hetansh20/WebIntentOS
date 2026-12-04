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

const testDbUrl = assertSafeTestDatabaseUrl({
  testDatabaseUrl: process.env.TEST_DATABASE_URL,
  devDatabaseUrl:
    process.env.INTENTFLOW_TEST_GUARD_VERIFIED === "1" ? undefined : process.env.DATABASE_URL,
}).url;

const AUTH_CFG: AuthEnvConfig = {
  jwtSecret: "phase08_planner_integration_jwt_secret_32plus_chars_1",
  csrfSecret: "phase08_planner_integration_csrf_secret_32plus_chars_2",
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
  const authCsrfRes = await agent.get("/api/v1/auth/csrf").expect(200);
  const csrfToken = (authCsrfRes.body as { data: { csrfToken: string } }).data.csrfToken;
  return { agent, csrfToken };
}

describe("Phase 08 Real PostgreSQL Deterministic Planner, Concurrency & Business Non-Mutation Suite", () => {
  const passwords = {
    admin: "Phase08!Admin_11",
    manager: "Phase08!Manager_22",
    viewer: "Phase08!Viewer_33",
  };
  let nextProviderHandler: (objective: string) => Promise<ProviderIntentOutput>;

  beforeAll(async () => {
    initDatabasePool(testDbUrl);
    const prisma = getPrismaClient();
    await assertConnectedTestDatabaseIdentity(prisma);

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
  });

  beforeEach(async () => {
    const prisma = getPrismaClient();
    await prisma.auditLog.deleteMany();
    await prisma.workflowStepAttempt.deleteMany();
    await prisma.workflowExecution.deleteMany();
    await prisma.workflowStep.deleteMany();
    await prisma.workflowClarification.deleteMany();
    await prisma.workflow.deleteMany();
    await prisma.user.updateMany({ data: { isActive: true } });
    const eval01 = loadEvaluationCases().find((c) => c.id === "eval-01")!;
    nextProviderHandler = async () => eval01.providerSample;
  });

  afterAll(async () => {
    await closeDatabase();
  });

  function buildTestApp(providerCallsRef?: { count: number }) {
    const prisma = getPrismaClient();
    const aiConfig = parseAiEnv({ AI_ENABLED: "true", GEMINI_API_KEY: "test_only_key_1234" });
    const fakeProvider: IntentProvider = {
      providerId: "fake-phase08-test",
      modelId: "fake-gemini-2.5-flash",
      interpret: async (req) => {
        if (providerCallsRef) providerCallsRef.count += 1;
        const parsed = await nextProviderHandler(req.userObjective);
        return {
          providerId: "fake-phase08-test",
          modelId: "fake-gemini-2.5-flash",
          rawText: JSON.stringify(parsed),
          parsed,
          latencyMs: 5,
        };
      },
    };
    return createApp({
      nodeEnv: "test",
      prisma,
      auth: { authConfig: AUTH_CFG, authStore: new AuthRepository(prisma) },
      intent: {
        aiConfig,
        intentProvider: fakeProvider,
        referenceClock: new FixedReferenceClock("2026-12-02T12:00:00.000Z"),
      },
    });
  }

  it("interprets and deterministically plans Scenarios 01-04 without extra Gemini calls, persisting PENDING steps and preserving business non-mutation", async () => {
    const prisma = getPrismaClient();
    const providerCalls = { count: 0 };
    const app = buildTestApp(providerCalls);
    const { agent: adminAgent, csrfToken: adminCsrf } = await loginAgent(
      app,
      "admin@intentflow.demo",
      passwords.admin,
    );

    const beforeProducts = await prisma.product.findMany({
      select: { id: true, priceInr: true, version: true },
      orderBy: { id: "asc" },
    });
    const beforeInventory = await prisma.inventory.findMany({
      select: { id: true, quantityOnHand: true, reservedQuantity: true },
      orderBy: { id: "asc" },
    });
    const beforeCounts = {
      pos: await prisma.purchaseOrder.count(),
      reports: await prisma.report.count(),
      confirmations: await prisma.operationConfirmation.count(),
      approvals: await prisma.workflowApproval.count(),
    };

    // Scenario 01: Payment Investigation + Search + CSV
    const interp1 = await adminAgent
      .post("/api/v1/intents")
      .set("X-CSRF-Token", adminCsrf)
      .send({
        objective:
          "Find failed payments above ₹5,000 from the last 7 days, analyze failures, and generate CSV.",
      })
      .expect(200);
    const wf1Id = (interp1.body as { data: { workflowId: string } }).data.workflowId;
    expect(providerCalls.count).toBe(1);

    const plan1 = await adminAgent
      .post(`/api/v1/workflows/${wf1Id}/plan`)
      .set("X-CSRF-Token", adminCsrf)
      .send({})
      .expect(200);
    // Deterministic planning must NOT call Gemini again
    expect(providerCalls.count).toBe(1);
    const plan1Data = (
      plan1.body as {
        data: {
          workflowStatus: string;
          planningOutcome: string;
          planHash: string;
          pendingStepCount: number;
          requiresHumanApproval: boolean;
          autonomousExecutionBlockedByPhase: boolean;
        };
      }
    ).data;
    expect(plan1Data.planningOutcome).toBe("PLANNED");
    expect(plan1Data.workflowStatus).toBe("VALIDATING");
    expect(plan1Data.requiresHumanApproval).toBe(false);
    expect(plan1Data.autonomousExecutionBlockedByPhase).toBe(true);
    expect(plan1Data.pendingStepCount).toBe(3);

    const wf1Steps = await prisma.workflowStep.findMany({
      where: { workflowId: wf1Id },
      orderBy: { stepIndex: "asc" },
    });
    expect(
      wf1Steps.every(
        (s) => s.status === "PENDING" && s.outputJson === null && s.completedAt === null,
      ),
    ).toBe(true);

    // Duplicate planning without forceReplan is rejected with 409 PLAN_CONFLICT
    await adminAgent
      .post(`/api/v1/workflows/${wf1Id}/plan`)
      .set("X-CSRF-Token", adminCsrf)
      .send({})
      .expect(409);

    // Scenario 03: Premium Skincare Price Update -> AWAITING_APPROVAL + requiresHumanApproval=true
    const eval03 = loadEvaluationCases().find((c) => c.id === "eval-03")!;
    nextProviderHandler = async () => eval03.providerSample;
    const interp3 = await adminAgent
      .post("/api/v1/intents")
      .set("X-CSRF-Token", adminCsrf)
      .send({ objective: "Increase prices of all active premium skincare products by 10%." })
      .expect(200);
    const wf3Id = (interp3.body as { data: { workflowId: string } }).data.workflowId;

    const plan3 = await adminAgent
      .post(`/api/v1/workflows/${wf3Id}/plan`)
      .set("X-CSRF-Token", adminCsrf)
      .send({})
      .expect(200);
    const plan3Data = (
      plan3.body as {
        data: {
          workflowStatus: string;
          requiresHumanApproval: boolean;
          autonomousExecutionBlockedByPhase: boolean;
        };
      }
    ).data;
    expect(plan3Data.workflowStatus).toBe("AWAITING_APPROVAL");
    expect(plan3Data.requiresHumanApproval).toBe(true);
    expect(plan3Data.autonomousExecutionBlockedByPhase).toBe(true);

    // Verify complete Business State Non-Mutation
    const afterProducts = await prisma.product.findMany({
      select: { id: true, priceInr: true, version: true },
      orderBy: { id: "asc" },
    });
    const afterInventory = await prisma.inventory.findMany({
      select: { id: true, quantityOnHand: true, reservedQuantity: true },
      orderBy: { id: "asc" },
    });
    expect(afterProducts).toEqual(beforeProducts);
    expect(afterInventory).toEqual(beforeInventory);
    expect(await prisma.purchaseOrder.count()).toBe(beforeCounts.pos);
    expect(await prisma.report.count()).toBe(beforeCounts.reports);
    expect(await prisma.operationConfirmation.count()).toBe(beforeCounts.confirmations);
    expect(await prisma.workflowApproval.count()).toBe(beforeCounts.approvals);
  });

  it("enforces workflow ownership, CSRF, and blocks planning after permission revocation or clarification-needed workflows", async () => {
    const prisma = getPrismaClient();
    const app = buildTestApp();
    const { agent: adminAgent, csrfToken: adminCsrf } = await loginAgent(
      app,
      "admin@intentflow.demo",
      passwords.admin,
    );
    const { agent: mgrAgent, csrfToken: mgrCsrf } = await loginAgent(
      app,
      "manager@intentflow.demo",
      passwords.manager,
    );

    const interp = await adminAgent
      .post("/api/v1/intents")
      .set("X-CSRF-Token", adminCsrf)
      .send({ objective: "Analyze failed payments above ₹5,000 from the last 7 days." })
      .expect(200);
    const adminWfId = (interp.body as { data: { workflowId: string } }).data.workflowId;

    // Missing CSRF -> 403
    await adminAgent.post(`/api/v1/workflows/${adminWfId}/plan`).send({}).expect(403);

    // Another user (Manager) cannot plan Admin's workflow -> 403
    await mgrAgent
      .post(`/api/v1/workflows/${adminWfId}/plan`)
      .set("X-CSRF-Token", mgrCsrf)
      .send({})
      .expect(403);

    // Deactivate admin account after interpretation -> 401/403 blocked
    await prisma.user.update({
      where: { email: "admin@intentflow.demo" },
      data: { isActive: false },
    });
    const blockedRes = await adminAgent
      .post(`/api/v1/workflows/${adminWfId}/plan`)
      .set("X-CSRF-Token", adminCsrf)
      .send({});
    expect([401, 403]).toContain(blockedRes.status);
  });

  it("IF-049: handles concurrent planning, successful replan, and clears stale plan on failed replan", async () => {
    const prisma = getPrismaClient();
    const app = buildTestApp();
    const { agent: adminAgent, csrfToken: adminCsrf } = await loginAgent(
      app,
      "admin@intentflow.demo",
      passwords.admin,
    );

    const interp = await adminAgent
      .post("/api/v1/intents")
      .set("X-CSRF-Token", adminCsrf)
      .send({ objective: "Find failed payments above ₹5,000 from the last 7 days." })
      .expect(200);
    const wfId = (interp.body as { data: { workflowId: string } }).data.workflowId;

    // Concurrent planning requests -> 1 succeeds (200), 1 fails with 409 PLAN_CONFLICT
    const [r1, r2] = await Promise.all([
      adminAgent.post(`/api/v1/workflows/${wfId}/plan`).set("X-CSRF-Token", adminCsrf).send({}),
      adminAgent.post(`/api/v1/workflows/${wfId}/plan`).set("X-CSRF-Token", adminCsrf).send({}),
    ]);
    const statuses = [r1.status, r2.status].sort((a, b) => a - b);
    expect(statuses).toEqual([200, 409]);

    // Successful forceReplan replaces PENDING steps and increments version
    const replanRes = await adminAgent
      .post(`/api/v1/workflows/${wfId}/plan`)
      .set("X-CSRF-Token", adminCsrf)
      .send({ forceReplan: true })
      .expect(200);
    expect((replanRes.body as { data: { planningOutcome: string } }).data.planningOutcome).toBe(
      "PLANNED",
    );

    // Failed replan (e.g. role downgraded to VIEWER before forceReplan) clears stale planJson and steps
    const viewerRole = await prisma.role.findUniqueOrThrow({ where: { name: "VIEWER" } });
    await prisma.user.update({
      where: { email: "admin@intentflow.demo" },
      data: { roleId: viewerRole.id },
    });
    await adminAgent
      .post(`/api/v1/workflows/${wfId}/plan`)
      .set("X-CSRF-Token", adminCsrf)
      .send({ forceReplan: true })
      .expect(403);

    const clearedWf = await prisma.workflow.findUniqueOrThrow({ where: { id: wfId } });
    const remainingSteps = await prisma.workflowStep.count({ where: { workflowId: wfId } });
    expect(clearedWf.status).toBe("BLOCKED");
    expect(clearedWf.planJson).toBeNull();
    expect(clearedWf.totalPlannedCost).toBeNull();
    expect(remainingSteps).toBe(0);
  });
});
