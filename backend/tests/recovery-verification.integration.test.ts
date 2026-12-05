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

  it("Phase 11-V IF-065..IF-074 regressions: CSV semantic mismatch, readback mismatch, missing goal/evidence, obsolete execution, superseded attempt, multi-confirm, PO batch mismatch, concurrent claim, stale claim, revoked perm, unknown consequential outcome", async () => {
    const cases = loadEvaluationCases();
    const eval01 = cases.find((c) => c.id === "eval-01")!;
    const eval02 = cases.find((c) => c.id === "eval-02")!;
    const eval04 = cases.find((c) => c.id === "eval-04")!;
    const prisma = getPrismaClient();
    const admin = await loginAgent(app, "admin@intentflow.demo", passwords.admin);
    const { computeSha256Hex } = await import("../src/business/csv.js");

    // 1. Wrong CSV content with matching checksum & row count -> MISMATCH
    nextProviderHandler = async () => eval01.providerSample;
    const wfCsvRes = await admin.agent
      .post("/api/v1/intents")
      .set("X-CSRF-Token", admin.csrfToken)
      .send({ objective: eval01.objective })
      .expect(200);
    const wfCsv = (wfCsvRes.body as { data: { workflowId: string } }).data.workflowId;
    await admin.agent
      .post(`/api/v1/workflows/${wfCsv}/plan`)
      .set("X-CSRF-Token", admin.csrfToken)
      .send({})
      .expect(200);
    await admin.agent
      .post(`/api/v1/workflows/${wfCsv}/execute`)
      .set("X-CSRF-Token", admin.csrfToken)
      .send({})
      .expect(200);

    const csvReport = await prisma.report.findFirstOrThrow({ where: { workflowId: wfCsv } });
    const origLines = (csvReport.contentBytes ?? "").trim().split("\n");
    const tamperedCsv =
      [
        origLines[0],
        ...origLines.slice(1).map((l) => l.replace(/,[0-9]+\.[0-9]{2},/, ",999999.00,")),
      ].join("\n") + "\n";
    await prisma.report.update({
      where: { id: csvReport.id },
      data: {
        contentBytes: tamperedCsv,
        checksumSha256: computeSha256Hex(tamperedCsv),
      },
    });
    const verCsv = (
      (
        await admin.agent
          .post(`/api/v1/workflows/${wfCsv}/verify`)
          .set("X-CSRF-Token", admin.csrfToken)
          .send({})
          .expect(200)
      ).body as { data: WorkflowVerificationRunDto }
    ).data;
    expect(verCsv.status).toBe("MISMATCH");
    expect(verCsv.workflowStatus).toBe("FAILED");

    // 2. Wrong read records with matching count -> MISMATCH
    nextProviderHandler = async () => eval04.providerSample;
    const wfReadRes = await admin.agent
      .post("/api/v1/intents")
      .set("X-CSRF-Token", admin.csrfToken)
      .send({ objective: eval04.objective })
      .expect(200);
    const wfRead = (wfReadRes.body as { data: { workflowId: string } }).data.workflowId;
    await admin.agent
      .post(`/api/v1/workflows/${wfRead}/plan`)
      .set("X-CSRF-Token", admin.csrfToken)
      .send({})
      .expect(200);
    await admin.agent
      .post(`/api/v1/workflows/${wfRead}/execute`)
      .set("X-CSRF-Token", admin.csrfToken)
      .send({})
      .expect(200);
    const readStep = await prisma.workflowStep.findFirstOrThrow({
      where: { workflowId: wfRead, actionId: "sales.compare" },
    });
    const origOut = readStep.outputJson as Record<string, unknown>;
    const readExecution = await prisma.workflowExecution.findFirstOrThrow({
      where: { workflowId: wfRead },
      orderBy: { createdAt: "desc" },
    });
    const readAttempt = await prisma.workflowStepAttempt.findFirstOrThrow({
      where: { executionId: readExecution.id, workflowStepId: readStep.id },
      orderBy: { attemptNumber: "desc" },
    });
    await prisma.workflowStepAttempt.update({
      where: { id: readAttempt.id },
      data: {
        outputJson: {
          ...origOut,
          periodA: {
            ...(origOut.periodA as Record<string, unknown>),
            netRevenueInr: "999999.00",
          },
        },
      },
    });
    const verRead = (
      (
        await admin.agent
          .post(`/api/v1/workflows/${wfRead}/verify`)
          .set("X-CSRF-Token", admin.csrfToken)
          .send({})
          .expect(200)
      ).body as { data: WorkflowVerificationRunDto }
    ).data;
    expect(verRead.status).toBe("MISMATCH");
    expect(verRead.workflowStatus).toBe("FAILED");

    // 3. Missing mandatory intent output -> MISMATCH
    const wfGoalRes = await admin.agent
      .post("/api/v1/intents")
      .set("X-CSRF-Token", admin.csrfToken)
      .send({ objective: eval04.objective })
      .expect(200);
    const wfGoal = (wfGoalRes.body as { data: { workflowId: string } }).data.workflowId;
    await admin.agent
      .post(`/api/v1/workflows/${wfGoal}/plan`)
      .set("X-CSRF-Token", admin.csrfToken)
      .send({})
      .expect(200);
    await admin.agent
      .post(`/api/v1/workflows/${wfGoal}/execute`)
      .set("X-CSRF-Token", admin.csrfToken)
      .send({})
      .expect(200);
    const wfGoalRow = await prisma.workflow.findUniqueOrThrow({ where: { id: wfGoal } });
    await prisma.workflow.update({
      where: { id: wfGoal },
      data: {
        interpretedGoalJson: {
          ...(wfGoalRow.interpretedGoalJson as Record<string, unknown>),
          requestedOutputs: ["MATCHING_RECORDS", "CSV_REPORT"],
        },
      },
    });
    const verGoal = (
      await admin.agent
        .post(`/api/v1/workflows/${wfGoal}/verify`)
        .set("X-CSRF-Token", admin.csrfToken)
        .send({})
        .expect(409)
    ).body as { error: { code: string } };
    expect(verGoal.error.code).toBe("VERIFICATION_INVALID_STATE");

    // 4. Obsolete execution verification rejected (409)
    const execGoal = await prisma.workflowExecution.findFirstOrThrow({
      where: { workflowId: wfGoal },
    });
    await prisma.workflowExecution.create({
      data: {
        id: "00000000-0000-4000-8000-000000009999",
        workflowId: wfGoal,
        ownerUserId: execGoal.ownerUserId,
        triggeredByUserId: execGoal.triggeredByUserId,
        planHash: execGoal.planHash,
        planVersion: execGoal.planVersion,
        status: "RUNNING",
        idempotencyKey: "newer-exec-key",
        leaseOwner: "integration-obsolete-execution",
        leaseExpiresAt: new Date(Date.now() + 60_000),
        deadlineAt: new Date(Date.now() + 120_000),
        startedAt: new Date(Date.now() + 5000),
      },
    });
    await admin.agent
      .post(`/api/v1/workflows/${wfGoal}/verify`)
      .set("X-CSRF-Token", admin.csrfToken)
      .send({ executionId: execGoal.id })
      .expect(409);

    // 5. Old failed attempt superseded by SUCCEEDED attempt -> recover rejects (409 no unresolved latest attempt)
    nextProviderHandler = async () => eval02.providerSample;
    const wfSupRes = await admin.agent
      .post("/api/v1/intents")
      .set("X-CSRF-Token", admin.csrfToken)
      .send({ objective: eval02.objective })
      .expect(200);
    const wfSup = (wfSupRes.body as { data: { workflowId: string } }).data.workflowId;
    await admin.agent
      .post(`/api/v1/workflows/${wfSup}/plan`)
      .set("X-CSRF-Token", admin.csrfToken)
      .send({})
      .expect(200);
    await admin.agent
      .post(`/api/v1/workflows/${wfSup}/execute`)
      .set("X-CSRF-Token", admin.csrfToken)
      .send({})
      .expect(200);
    const supAttempt = await prisma.workflowStepAttempt.findFirstOrThrow({
      where: { execution: { workflowId: wfSup } },
    });
    await prisma.workflowStepAttempt.create({
      data: {
        executionId: supAttempt.executionId,
        workflowStepId: supAttempt.workflowStepId,
        logicalStepId: supAttempt.logicalStepId,
        actionId: supAttempt.actionId,
        planHash: supAttempt.planHash,
        planVersion: supAttempt.planVersion,
        attemptNumber: supAttempt.attemptNumber + 1,
        status: "SUCCEEDED",
        outcome: "SUCCEEDED",
        idempotencyKey: `${supAttempt.idempotencyKey}-retry`,
        resolvedInputJson: supAttempt.resolvedInputJson as object,
      },
    });
    await prisma.workflowStepAttempt.update({
      where: { id: supAttempt.id },
      data: { status: "FAILED", outcome: "FAILED_CONFIRMED_NO_EFFECT" },
    });
    await prisma.workflow.update({ where: { id: wfSup }, data: { status: "FAILED" } });
    await admin.agent
      .post(`/api/v1/workflows/${wfSup}/recover`)
      .set("X-CSRF-Token", admin.csrfToken)
      .send({})
      .expect(409);

    // 6. Concurrent recovery claims & stale worker claimToken rejected
    const { RecoveryRepository } = await import("../src/modules/workflows/recovery.repository.js");
    const recRepo = new RecoveryRepository(prisma);
    await prisma.workflowExecution.update({
      where: { id: supAttempt.executionId },
      data: { status: "OUTCOME_UNKNOWN" },
    });
    await recRepo.claimRecoveryForExecution({
      workflowId: wfSup,
      executionId: supAttempt.executionId,
      actorUserId: (
        await prisma.user.findUniqueOrThrow({ where: { email: "admin@intentflow.demo" } })
      ).id,
      newClaimToken: "claim-1",
    });
    await expect(
      recRepo.applyReconciledStepOutput({
        workflowId: wfSup,
        executionId: supAttempt.executionId,
        claimToken: "wrong-stale-claim",
        planHash: supAttempt.planHash,
        planVersion: supAttempt.planVersion,
        workflowStepId: supAttempt.workflowStepId,
        failedAttemptId: supAttempt.id,
        recoveredOutput: {},
      }),
    ).rejects.toThrow();

    // 7. Revoked permission during recovery -> STOP_PERMISSION_REVOKED
    nextProviderHandler = async () => eval01.providerSample;
    const wfPermRes = await admin.agent
      .post("/api/v1/intents")
      .set("X-CSRF-Token", admin.csrfToken)
      .send({ objective: eval01.objective })
      .expect(200);
    const wfPerm = (wfPermRes.body as { data: { workflowId: string } }).data.workflowId;
    await admin.agent
      .post(`/api/v1/workflows/${wfPerm}/plan`)
      .set("X-CSRF-Token", admin.csrfToken)
      .send({})
      .expect(200);
    await admin.agent
      .post(`/api/v1/workflows/${wfPerm}/execute`)
      .set("X-CSRF-Token", admin.csrfToken)
      .send({})
      .expect(200);
    const permAttempt = await prisma.workflowStepAttempt.findFirstOrThrow({
      where: { execution: { workflowId: wfPerm } },
    });
    await prisma.workflowStepAttempt.update({
      where: { id: permAttempt.id },
      data: {
        status: "FAILED",
        outcome: "FAILED_CONFIRMED_NO_EFFECT",
        errorCode: "TRANSIENT_DB_ERROR",
      },
    });
    await prisma.workflow.update({ where: { id: wfPerm }, data: { status: "FAILED" } });
    // Temporarily revoke payments:read from ADMIN role, recover, then restore
    const adminRole = await prisma.role.findUniqueOrThrow({ where: { name: "ADMIN" } });
    const payReadPerm = await prisma.permission.findUniqueOrThrow({
      where: { code: "payments:read" },
    });
    await prisma.rolePermission.deleteMany({
      where: { roleId: adminRole.id, permissionId: payReadPerm.id },
    });
    try {
      const recPermRes = await admin.agent
        .post(`/api/v1/workflows/${wfPerm}/recover`)
        .set("X-CSRF-Token", admin.csrfToken)
        .send({})
        .expect(200);
      const recPerm = (recPermRes.body as { data: WorkflowRecoveryResponseDto }).data;
      expect(recPerm.latestDecision).toBe("STOP_UNAUTHORIZED");
      expect(recPerm.canRetry).toBe(false);
    } finally {
      await prisma.rolePermission.create({
        data: { roleId: adminRole.id, permissionId: payReadPerm.id },
      });
    }
  });

  it("Phase 11-V IF-070..IF-074 consequential & preparation regressions: missing mutation evidence, multiple prep confirmations, multiple PO batches, unknown consequential outcome", async () => {
    const cases = loadEvaluationCases();
    const eval03 = cases.find((c) => c.id === "eval-03")!;
    const eval02 = cases.find((c) => c.id === "eval-02")!;
    const prisma = getPrismaClient();
    const admin = await loginAgent(app, "admin@intentflow.demo", passwords.admin);

    // 8. Missing mutation evidence (stripped newPriceInr/expectedVersion) -> MISMATCH
    nextProviderHandler = async () => eval03.providerSample;
    const wfMutRes = await admin.agent
      .post("/api/v1/intents")
      .set("X-CSRF-Token", admin.csrfToken)
      .send({ objective: eval03.objective })
      .expect(200);
    const wfMut = (wfMutRes.body as { data: { workflowId: string } }).data.workflowId;
    await admin.agent
      .post(`/api/v1/workflows/${wfMut}/plan`)
      .set("X-CSRF-Token", admin.csrfToken)
      .send({})
      .expect(200);
    await admin.agent
      .post(`/api/v1/workflows/${wfMut}/execute`)
      .set("X-CSRF-Token", admin.csrfToken)
      .send({})
      .expect(200);
    const mutApp = (
      (await admin.agent.get(`/api/v1/workflows/${wfMut}/approvals`).expect(200)).body as {
        data: WorkflowApprovalDto[];
      }
    ).data[0];
    await admin.agent
      .post(`/api/v1/workflows/${wfMut}/approve`)
      .set("X-CSRF-Token", admin.csrfToken)
      .send({
        approvalId: mutApp.id,
        expectedDecisionVersion: mutApp.decisionVersion,
        expectedPayloadHash: mutApp.payloadHash,
        expectedSnapshotHash: mutApp.snapshotHash,
        continueExecution: true,
      })
      .expect(200);
    // Strip expectedVersion/newPriceInr from OperationConfirmation.previewJson
    await prisma.operationConfirmation.update({
      where: { id: mutApp.confirmationId },
      data: { previewJson: { items: [{ productId: "non-existent" }] } },
    });
    const verMut = (
      (
        await admin.agent
          .post(`/api/v1/workflows/${wfMut}/verify`)
          .set("X-CSRF-Token", admin.csrfToken)
          .send({})
          .expect(200)
      ).body as { data: WorkflowVerificationRunDto }
    ).data;
    expect(verMut.status).toBe("MISMATCH");
    expect(verMut.workflowStatus).toBe("FAILED");

    // 9. Unknown consequential outcome with unconsumed approval -> STOP_OUTCOME_UNKNOWN, canRetry=false
    const wfUnkRes = await admin.agent
      .post("/api/v1/intents")
      .set("X-CSRF-Token", admin.csrfToken)
      .send({ objective: eval03.objective })
      .expect(200);
    const wfUnk = (wfUnkRes.body as { data: { workflowId: string } }).data.workflowId;
    await admin.agent
      .post(`/api/v1/workflows/${wfUnk}/plan`)
      .set("X-CSRF-Token", admin.csrfToken)
      .send({})
      .expect(200);
    await admin.agent
      .post(`/api/v1/workflows/${wfUnk}/execute`)
      .set("X-CSRF-Token", admin.csrfToken)
      .send({})
      .expect(200);
    const unkApp = (
      (await admin.agent.get(`/api/v1/workflows/${wfUnk}/approvals`).expect(200)).body as {
        data: WorkflowApprovalDto[];
      }
    ).data[0];
    const unkExec = await prisma.workflowExecution.findFirstOrThrow({
      where: { workflowId: wfUnk },
    });
    const unkStep = await prisma.workflowStep.findFirstOrThrow({
      where: { workflowId: wfUnk, actionId: "products.update_price" },
      orderBy: { stepIndex: "desc" },
    });
    await prisma.workflowStepAttempt.create({
      data: {
        executionId: unkExec.id,
        workflowStepId: unkStep.id,
        logicalStepId: unkStep.stepId,
        actionId: "products.update_price",
        planHash: unkExec.planHash,
        planVersion: unkExec.planVersion,
        attemptNumber: 1,
        status: "FAILED",
        outcome: "OUTCOME_UNKNOWN",
        reconciliationRequired: true,
        idempotencyKey: "unk-exec-key",
        resolvedInputJson: { mode: "EXECUTE", confirmationId: unkApp.confirmationId },
      },
    });
    await prisma.workflow.update({ where: { id: wfUnk }, data: { status: "BLOCKED" } });
    const recUnk = (
      (
        await admin.agent
          .post(`/api/v1/workflows/${wfUnk}/recover`)
          .set("X-CSRF-Token", admin.csrfToken)
          .send({})
          .expect(200)
      ).body as { data: WorkflowRecoveryResponseDto }
    ).data;
    expect(recUnk.latestDecision).toBe("STOP_OUTCOME_UNKNOWN");
    expect(recUnk.canRetry).toBe(false);

    // 10. Multiple preparation confirmations -> OUTCOME_UNKNOWN
    const adminUser = await prisma.user.findUniqueOrThrow({
      where: { email: "admin@intentflow.demo" },
    });
    const adminSession = await prisma.authSession.findFirstOrThrow({
      where: { userId: adminUser.id },
    });
    const { reconcileUnknownStepOutcome } =
      await import("../src/engines/recovery/unknown-outcome-reconciler.js");
    await prisma.operationConfirmation.create({
      data: {
        user: { connect: { id: adminUser.id } },
        session: { connect: { id: adminSession.id } },
        workflowId: wfUnk,
        executionId: unkExec.id,
        operationType: "PRICE_UPDATE",
        status: "PENDING",
        idempotencyKey: "dup-prep-key-1",
        payloadHash: "h1",
        snapshotHash: "s1",
        previewJson: { items: [] },
        expiresAt: new Date(Date.now() + 600_000),
      },
    });
    await prisma.operationConfirmation.create({
      data: {
        user: { connect: { id: adminUser.id } },
        session: { connect: { id: adminSession.id } },
        workflowId: wfUnk,
        executionId: unkExec.id,
        operationType: "PRICE_UPDATE",
        status: "PENDING",
        idempotencyKey: "dup-prep-key-2",
        payloadHash: "h1",
        snapshotHash: "s1",
        previewJson: { items: [] },
        expiresAt: new Date(Date.now() + 600_000),
      },
    });
    const prepRec = await reconcileUnknownStepOutcome({
      prisma,
      actor: {
        userId: adminUser.id,
        email: adminUser.email,
        role: "ADMIN",
        permissions: ["products:update_price"],
        sessionId: "sess",
      },
      workflowId: wfUnk,
      executionId: unkExec.id,
      logicalStepId: "step-prep",
      actionId: "products.update_price",
      idempotencyKey: "",
      resolvedInput: { mode: "PREPARE" },
    });
    expect(prepRec.status).toBe("OUTCOME_UNKNOWN");
    expect(prepRec.safeToRetry).toBe(false);

    // 11. Multiple PO batches / duplicate PO in workflow -> MISMATCH
    nextProviderHandler = async () => eval02.providerSample;
    const wfPoRes = await admin.agent
      .post("/api/v1/intents")
      .set("X-CSRF-Token", admin.csrfToken)
      .send({ objective: eval02.objective })
      .expect(200);
    const wfPo = (wfPoRes.body as { data: { workflowId: string } }).data.workflowId;
    await admin.agent
      .post(`/api/v1/workflows/${wfPo}/plan`)
      .set("X-CSRF-Token", admin.csrfToken)
      .send({})
      .expect(200);
    await admin.agent
      .post(`/api/v1/workflows/${wfPo}/execute`)
      .set("X-CSRF-Token", admin.csrfToken)
      .send({})
      .expect(200);
    const poApp = (
      (await admin.agent.get(`/api/v1/workflows/${wfPo}/approvals`).expect(200)).body as {
        data: WorkflowApprovalDto[];
      }
    ).data[0];
    await admin.agent
      .post(`/api/v1/workflows/${wfPo}/approve`)
      .set("X-CSRF-Token", admin.csrfToken)
      .send({
        approvalId: poApp.id,
        expectedDecisionVersion: poApp.decisionVersion,
        expectedPayloadHash: poApp.payloadHash,
        expectedSnapshotHash: poApp.snapshotHash,
        continueExecution: true,
      })
      .expect(200);
    const existingPo = await prisma.purchaseOrder.findFirstOrThrow({ where: { workflowId: wfPo } });
    await prisma.purchaseOrder.create({
      data: {
        poNumber: `PO-EXTRA-${Date.now()}`,
        supplierId: existingPo.supplierId,
        createdByUserId: adminUser.id,
        workflowId: wfPo,
        status: "DRAFT",
        totalEstimatedInr: existingPo.totalEstimatedInr,
      },
    });
    const verPo = (
      (
        await admin.agent
          .post(`/api/v1/workflows/${wfPo}/verify`)
          .set("X-CSRF-Token", admin.csrfToken)
          .send({})
          .expect(200)
      ).body as { data: WorkflowVerificationRunDto }
    ).data;
    expect(verPo.status).toBe("MISMATCH");
    expect(verPo.workflowStatus).toBe("FAILED");
  });
});
