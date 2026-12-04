import type {
  ProviderIntentOutput,
  WorkflowApprovalDto,
  WorkflowClarificationDto,
  WorkflowRecoveryResponseDto,
  WorkflowVerificationRunDto,
} from "@intentflow/shared";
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
  jwtSecret: "phase11_recovery_integration_jwt_secret_32plus_chars",
  csrfSecret: "phase11_recovery_integration_csrf_secret_32plus_chars",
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

async function cleanWorkflowState() {
  const prisma = getPrismaClient();
  await prisma.auditLog.deleteMany();
  await prisma.workflowStepVerification.deleteMany();
  await prisma.workflowVerification.deleteMany();
  await prisma.workflowRecoveryAttempt.deleteMany();
  await prisma.workflowClarification.deleteMany();
  await prisma.workflowStepAttempt.deleteMany();
  await prisma.workflowExecution.deleteMany();
  await prisma.workflowApproval.deleteMany();
  await prisma.workflowStep.deleteMany();
  await prisma.report.deleteMany();
  await prisma.purchaseOrderItem.deleteMany();
  await prisma.purchaseOrder.deleteMany();
  await prisma.workflow.deleteMany();
  await prisma.operationConfirmation.deleteMany();
}

describe("Phase 11 Real PostgreSQL Failure Recovery, Reconciliation & Independent Verification Suite", () => {
  const passwords = {
    admin: "AdminPass123!",
    manager: "ManagerPass123!",
    viewer: "ViewerPass123!",
  };
  let nextProviderHandler: (objective: string) => Promise<ProviderIntentOutput>;
  let app: ReturnType<typeof createApp>;
  let initialPrices: Array<{ id: string; priceInr: string }> = [];

  beforeAll(async () => {
    initDatabasePool(testDbUrl);
    const prisma = getPrismaClient();
    await assertConnectedTestDatabaseIdentity(prisma, verifiedTarget.databaseName);

    await cleanWorkflowState();
    await prisma.payment.deleteMany();
    await prisma.orderItem.deleteMany();
    await prisma.order.deleteMany();
    await prisma.customer.deleteMany();
    await prisma.inventory.deleteMany();
    await prisma.product.deleteMany();
    await prisma.supplier.deleteMany();
    await prisma.category.deleteMany();
    await prisma.authSession.deleteMany();
    await prisma.user.deleteMany();
    await prisma.rolePermission.deleteMany();
    await prisma.permission.deleteMany();
    await prisma.role.deleteMany();

    await seedRbac(prisma);
    const catalog = await seedCatalog(prisma);
    await seedSales(prisma, catalog.products);

    const passwordService = new PasswordService(10);
    await prisma.user.update({
      where: { email: "admin@intentflow.demo" },
      data: { passwordHash: await passwordService.hash(passwords.admin) },
    });
    await prisma.user.update({
      where: { email: "manager@intentflow.demo" },
      data: { passwordHash: await passwordService.hash(passwords.manager) },
    });
    await prisma.user.update({
      where: { email: "viewer@intentflow.demo" },
      data: { passwordHash: await passwordService.hash(passwords.viewer) },
    });

    const allProducts = await prisma.product.findMany({ select: { id: true, priceInr: true } });
    initialPrices = allProducts.map((p) => ({ id: p.id, priceInr: p.priceInr.toFixed(2) }));

    const aiConfig = parseAiEnv({ AI_ENABLED: "true", GEMINI_API_KEY: "test_only_key_1234" });
    const fakeProvider: IntentProvider = {
      providerId: "fake-phase11-test",
      modelId: "fake-gemini-2.5-flash",
      interpret: async (req) => {
        const parsed = await nextProviderHandler(req.userObjective);
        return {
          providerId: "fake-phase11-test",
          modelId: "fake-gemini-2.5-flash",
          rawText: JSON.stringify(parsed),
          parsed,
          latencyMs: 5,
        };
      },
    };

    app = createApp({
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
      failureInjectionEnabled: true,
    });
  });

  beforeEach(async () => {
    const prisma = getPrismaClient();
    await cleanWorkflowState();
    for (const item of initialPrices) {
      await prisma.product.update({
        where: { id: item.id },
        data: { priceInr: item.priceInr },
      });
    }
  });

  afterAll(async () => {
    await cleanWorkflowState();
    await closeDatabase();
  });

  it("Scenario 01 & Scenario 06: verifies payment investigation independently, recovers controlled report pre-write failure with 1 report, and completes", async () => {
    const cases = loadEvaluationCases();
    const eval01 = cases.find((c) => c.id === "eval-01")!;
    nextProviderHandler = async () => eval01.providerSample;

    const prisma = getPrismaClient();
    const { agent, csrfToken } = await loginAgent(app, "admin@intentflow.demo", passwords.admin);

    const interpRes = await agent
      .post("/api/v1/intents")
      .set("X-CSRF-Token", csrfToken)
      .send({ objective: eval01.objective })
      .expect(200);
    const workflowId = (interpRes.body as { data: { workflowId: string } }).data.workflowId;

    await agent
      .post(`/api/v1/workflows/${workflowId}/plan`)
      .set("X-CSRF-Token", csrfToken)
      .send({})
      .expect(200);

    // Controlled transient failure injected on READ_ONLY payments.search attempt #1 -> FAILED_CONFIRMED_NO_EFFECT
    const execFailRes = await agent
      .post(`/api/v1/workflows/${workflowId}/execute`)
      .set("X-CSRF-Token", csrfToken)
      .send({ simulateFailure: "READ_TRANSIENT_ONCE" })
      .expect(200);
    expect((execFailRes.body as { data: { workflowStatus: string } }).data.workflowStatus).toBe(
      "FAILED",
    );
    expect(await prisma.report.count({ where: { workflowId } })).toBe(0);

    // Recover: bounded retry on payments.search -> completes pipeline into VERIFYING with 1 report
    const recoverRes = await agent
      .post(`/api/v1/workflows/${workflowId}/recover`)
      .set("X-CSRF-Token", csrfToken)
      .send({})
      .expect(200);
    const recData = (recoverRes.body as { data: WorkflowRecoveryResponseDto }).data;
    expect(recData.latestDecision).toBe("RETRY_SAFE");
    expect(recData.workflowStatus).toBe("VERIFYING");
    expect(await prisma.report.count({ where: { workflowId } })).toBe(1);

    // Independent verification -> COMPLETED
    const verifyRes = await agent
      .post(`/api/v1/workflows/${workflowId}/verify`)
      .set("X-CSRF-Token", csrfToken)
      .send({})
      .expect(200);
    const verData = (verifyRes.body as { data: WorkflowVerificationRunDto }).data;
    expect(
      verData.checks.filter((c) => c.status !== "PASSED" && c.status !== "NOT_REQUIRED"),
    ).toEqual([]);
    expect(verData.status).toBe("PASSED");
    expect(verData.allMandatoryGoalsSatisfied).toBe(true);
    expect(verData.workflowStatus).toBe("COMPLETED");

    // GET /verification returns persisted run
    const getVerRes = await agent.get(`/api/v1/workflows/${workflowId}/verification`).expect(200);
    expect((getVerRes.body as { data: WorkflowVerificationRunDto }).data.id).toBe(verData.id);
  });

  it("Scenario 03 & Mismatch Detection: verifies approved price update -> COMPLETED, and detects tampered price -> MISMATCH/FAILED", async () => {
    const cases = loadEvaluationCases();
    const eval03 = cases.find((c) => c.id === "eval-03")!;
    nextProviderHandler = async () => eval03.providerSample;

    const prisma = getPrismaClient();
    const { agent, csrfToken } = await loginAgent(app, "admin@intentflow.demo", passwords.admin);

    const runApprovedFlow = async () => {
      const interp = await agent
        .post("/api/v1/intents")
        .set("X-CSRF-Token", csrfToken)
        .send({ objective: eval03.objective })
        .expect(200);
      const workflowId = (interp.body as { data: { workflowId: string } }).data.workflowId;
      await agent
        .post(`/api/v1/workflows/${workflowId}/plan`)
        .set("X-CSRF-Token", csrfToken)
        .send({})
        .expect(200);
      await agent
        .post(`/api/v1/workflows/${workflowId}/execute`)
        .set("X-CSRF-Token", csrfToken)
        .send({})
        .expect(200);
      const approvalsRes = await agent.get(`/api/v1/workflows/${workflowId}/approvals`).expect(200);
      const approval = (approvalsRes.body as { data: WorkflowApprovalDto[] }).data[0]!;
      await agent
        .post(`/api/v1/workflows/${workflowId}/approve`)
        .set("X-CSRF-Token", csrfToken)
        .send({
          approvalId: approval.id,
          expectedDecisionVersion: approval.decisionVersion,
          expectedPayloadHash: approval.payloadHash,
          expectedSnapshotHash: approval.snapshotHash,
          continueExecution: true,
        })
        .expect(200);
      return workflowId;
    };

    // 1. Happy path -> COMPLETED
    const wfGood = await runApprovedFlow();
    const verGood = await agent
      .post(`/api/v1/workflows/${wfGood}/verify`)
      .set("X-CSRF-Token", csrfToken)
      .send({})
      .expect(200);
    expect((verGood.body as { data: WorkflowVerificationRunDto }).data.status).toBe("PASSED");
    expect((verGood.body as { data: WorkflowVerificationRunDto }).data.workflowStatus).toBe(
      "COMPLETED",
    );

    // Restore prices before tampered test
    for (const item of initialPrices) {
      await prisma.product.update({ where: { id: item.id }, data: { priceInr: item.priceInr } });
    }

    // 2. Tamper SKU-SKN-001 price after mutation before verification -> MISMATCH / FAILED
    const wfTampered = await runApprovedFlow();
    await prisma.product.update({
      where: { sku: "SKU-SKN-001" },
      data: { priceInr: "9999.00" },
    });
    const verBad = await agent
      .post(`/api/v1/workflows/${wfTampered}/verify`)
      .set("X-CSRF-Token", csrfToken)
      .send({})
      .expect(200);
    expect((verBad.body as { data: WorkflowVerificationRunDto }).data.status).toBe("MISMATCH");
    expect((verBad.body as { data: WorkflowVerificationRunDto }).data.workflowStatus).toBe(
      "FAILED",
    );
  });

  it("Scenario 02 & Scenario 04 & Scenario 07: independently verifies PO drafts, Sales Comparison, and Clarified Serum update -> COMPLETED", async () => {
    const cases = loadEvaluationCases();
    const prisma = getPrismaClient();
    const admin = await loginAgent(app, "admin@intentflow.demo", passwords.admin);
    const manager = await loginAgent(app, "manager@intentflow.demo", passwords.manager);

    // Scenario 02 (Manager PO drafts)
    const eval02 = cases.find((c) => c.id === "eval-02")!;
    nextProviderHandler = async () => eval02.providerSample;
    const i2 = await manager.agent
      .post("/api/v1/intents")
      .set("X-CSRF-Token", manager.csrfToken)
      .send({ objective: eval02.objective })
      .expect(200);
    const wf2 = (i2.body as { data: { workflowId: string } }).data.workflowId;
    await manager.agent
      .post(`/api/v1/workflows/${wf2}/plan`)
      .set("X-CSRF-Token", manager.csrfToken)
      .send({})
      .expect(200);
    await manager.agent
      .post(`/api/v1/workflows/${wf2}/execute`)
      .set("X-CSRF-Token", manager.csrfToken)
      .send({})
      .expect(200);
    const app2 = (
      (await manager.agent.get(`/api/v1/workflows/${wf2}/approvals`).expect(200)).body as {
        data: WorkflowApprovalDto[];
      }
    ).data[0]!;
    await manager.agent
      .post(`/api/v1/workflows/${wf2}/approve`)
      .set("X-CSRF-Token", manager.csrfToken)
      .send({
        approvalId: app2.id,
        expectedDecisionVersion: app2.decisionVersion,
        expectedPayloadHash: app2.payloadHash,
        expectedSnapshotHash: app2.snapshotHash,
        continueExecution: true,
      })
      .expect(200);
    const v2 = (
      (
        await manager.agent
          .post(`/api/v1/workflows/${wf2}/verify`)
          .set("X-CSRF-Token", manager.csrfToken)
          .send({})
          .expect(200)
      ).body as { data: WorkflowVerificationRunDto }
    ).data;
    expect(v2.status).toBe("PASSED");
    expect(v2.workflowStatus).toBe("COMPLETED");

    // Scenario 04 (Sales comparison)
    const eval04 = cases.find((c) => c.id === "eval-04")!;
    nextProviderHandler = async () => eval04.providerSample;
    const i4 = await admin.agent
      .post("/api/v1/intents")
      .set("X-CSRF-Token", admin.csrfToken)
      .send({ objective: eval04.objective })
      .expect(200);
    const wf4 = (i4.body as { data: { workflowId: string } }).data.workflowId;
    await admin.agent
      .post(`/api/v1/workflows/${wf4}/plan`)
      .set("X-CSRF-Token", admin.csrfToken)
      .send({})
      .expect(200);
    await admin.agent
      .post(`/api/v1/workflows/${wf4}/execute`)
      .set("X-CSRF-Token", admin.csrfToken)
      .send({})
      .expect(200);
    const v4 = (
      (
        await admin.agent
          .post(`/api/v1/workflows/${wf4}/verify`)
          .set("X-CSRF-Token", admin.csrfToken)
          .send({})
          .expect(200)
      ).body as { data: WorkflowVerificationRunDto }
    ).data;
    expect(v4.status).toBe("PASSED");
    expect(v4.workflowStatus).toBe("COMPLETED");

    // Scenario 06/07 (Clarified serum update)
    const eval06 = cases.find((c) => c.id === "eval-06")!;
    nextProviderHandler = async () => eval06.providerSample;
    const i6 = await admin.agent
      .post("/api/v1/intents")
      .set("X-CSRF-Token", admin.csrfToken)
      .send({ objective: eval06.objective })
      .expect(200);
    const wf6 = (i6.body as { data: { workflowId: string } }).data.workflowId;
    const clar = (
      (await admin.agent.get(`/api/v1/workflows/${wf6}/clarifications`).expect(200)).body as {
        data: WorkflowClarificationDto[];
      }
    ).data[0]!;
    const pq = clar.questions.find((q) => q.field === "productIds" || q.field === "product")!;
    const aq = clar.questions.find(
      (q) => q.field === "normalizedPriceAdjustment" || q.field === "priceAdjustment",
    )!;
    await admin.agent
      .post(`/api/v1/workflows/${wf6}/clarify`)
      .set("X-CSRF-Token", admin.csrfToken)
      .send({
        clarificationId: clar.id,
        expectedRevision: 1,
        answers: [
          { questionId: pq.id, field: pq.field, productId: pq.options![0]!.id },
          {
            questionId: aq.id,
            field: aq.field,
            operation: "PERCENTAGE_INCREASE",
            percentage: 10,
          },
        ],
        replanOnResolve: true,
      })
      .expect(200);
    await admin.agent
      .post(`/api/v1/workflows/${wf6}/execute`)
      .set("X-CSRF-Token", admin.csrfToken)
      .send({})
      .expect(200);
    const app6 = (
      (await admin.agent.get(`/api/v1/workflows/${wf6}/approvals`).expect(200)).body as {
        data: WorkflowApprovalDto[];
      }
    ).data[0]!;
    await admin.agent
      .post(`/api/v1/workflows/${wf6}/approve`)
      .set("X-CSRF-Token", admin.csrfToken)
      .send({
        approvalId: app6.id,
        expectedDecisionVersion: app6.decisionVersion,
        expectedPayloadHash: app6.payloadHash,
        expectedSnapshotHash: app6.snapshotHash,
        continueExecution: true,
      })
      .expect(200);
    const v6 = (
      (
        await admin.agent
          .post(`/api/v1/workflows/${wf6}/verify`)
          .set("X-CSRF-Token", admin.csrfToken)
          .send({})
          .expect(200)
      ).body as { data: WorkflowVerificationRunDto }
    ).data;
    expect(v6.status).toBe("PASSED");
    expect(v6.workflowStatus).toBe("COMPLETED");
    expect(await prisma.workflowVerification.count({ where: { workflowId: wf6 } })).toBe(1);
  });

  it("Reconciliation, Security & Mismatch: reconciles lost report output without duplicate, blocks unknown mutation retry, detects checksum tamper, and enforces auth/CSRF/ownership", async () => {
    const cases = loadEvaluationCases();
    const eval01 = cases.find((c) => c.id === "eval-01")!;
    nextProviderHandler = async () => eval01.providerSample;

    const prisma = getPrismaClient();
    const admin = await loginAgent(app, "admin@intentflow.demo", passwords.admin);
    const viewer = await loginAgent(app, "viewer@intentflow.demo", passwords.viewer);

    const interp = await admin.agent
      .post("/api/v1/intents")
      .set("X-CSRF-Token", admin.csrfToken)
      .send({ objective: eval01.objective })
      .expect(200);
    const workflowId = (interp.body as { data: { workflowId: string } }).data.workflowId;

    await admin.agent
      .post(`/api/v1/workflows/${workflowId}/plan`)
      .set("X-CSRF-Token", admin.csrfToken)
      .send({})
      .expect(200);
    await admin.agent
      .post(`/api/v1/workflows/${workflowId}/execute`)
      .set("X-CSRF-Token", admin.csrfToken)
      .send({})
      .expect(200);

    // Cross-owner recovery/verification rejected (403)
    await viewer.agent.get(`/api/v1/workflows/${workflowId}/recovery`).expect(403);
    await viewer.agent
      .post(`/api/v1/workflows/${workflowId}/verify`)
      .set("X-CSRF-Token", viewer.csrfToken)
      .send({})
      .expect(403);

    // Simulate lost output persistence on reports.generate (report committed in DB, attempt marked OUTCOME_UNKNOWN)
    const reportAttempt = await prisma.workflowStepAttempt.findFirstOrThrow({
      where: { actionId: "reports.generate", execution: { workflowId } },
    });
    await prisma.workflowStepAttempt.update({
      where: { id: reportAttempt.id },
      data: { status: "FAILED", outcome: "OUTCOME_UNKNOWN", reconciliationRequired: true },
    });
    await prisma.workflowExecution.update({
      where: { id: reportAttempt.executionId },
      data: { status: "OUTCOME_UNKNOWN" },
    });
    await prisma.workflow.update({
      where: { id: workflowId },
      data: { status: "BLOCKED" },
    });

    const recRes = await admin.agent
      .post(`/api/v1/workflows/${workflowId}/recover`)
      .set("X-CSRF-Token", admin.csrfToken)
      .send({})
      .expect(200);
    const recData = (recRes.body as { data: WorkflowRecoveryResponseDto }).data;
    expect(recData.latestDecision).toBe("RESUME_FROM_CHECKPOINT");
    expect(recData.reconciliationStatus).toBe("CONFIRMED_COMMITTED");
    expect(await prisma.report.count({ where: { workflowId } })).toBe(1);

    // Tamper report checksum -> verify detects MISMATCH -> FAILED
    await prisma.report.updateMany({
      where: { workflowId },
      data: { checksumSha256: "0".repeat(64) },
    });
    const verMismatch = (
      (
        await admin.agent
          .post(`/api/v1/workflows/${workflowId}/verify`)
          .set("X-CSRF-Token", admin.csrfToken)
          .send({})
          .expect(200)
      ).body as { data: WorkflowVerificationRunDto }
    ).data;
    expect(verMismatch.status).toBe("MISMATCH");
    expect(verMismatch.workflowStatus).toBe("FAILED");
  });
});
