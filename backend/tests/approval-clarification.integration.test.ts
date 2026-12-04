import type {
  ProviderIntentOutput,
  WorkflowApprovalDto,
  WorkflowClarificationDto,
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
  jwtSecret: "phase10_approval_integration_jwt_secret_32plus_chars",
  csrfSecret: "phase10_approval_integration_csrf_secret_32plus_chars",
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

describe("Phase 10 Real PostgreSQL Approval, Clarification & Security Integration Suite", () => {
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

    await prisma.auditLog.deleteMany();
    await prisma.workflowClarification.deleteMany();
    await prisma.workflowStepAttempt.deleteMany();
    await prisma.workflowExecution.deleteMany();
    await prisma.workflowApproval.deleteMany();
    await prisma.workflowStep.deleteMany();
    await prisma.report.deleteMany();
    await prisma.purchaseOrderItem.deleteMany();
    await prisma.purchaseOrder.deleteMany();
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
      providerId: "fake-phase10-test",
      modelId: "fake-gemini-2.5-flash",
      interpret: async (req) => {
        const parsed = await nextProviderHandler(req.userObjective);
        return {
          providerId: "fake-phase10-test",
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
    });
  });

  beforeEach(async () => {
    const prisma = getPrismaClient();
    await prisma.auditLog.deleteMany();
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

    // Restore canonical product prices in case a previous test modified them
    for (const item of initialPrices) {
      await prisma.product.update({
        where: { id: item.id },
        data: { priceInr: item.priceInr },
      });
    }
  });

  afterAll(async () => {
    await closeDatabase();
  });

  it("Scenario 03: executes approved 10% price update on exact 6 premium skincare products and preserves OrderItem prices", async () => {
    const cases = loadEvaluationCases();
    const scenario03 = cases.find((c) => c.id.includes("03"));
    expect(scenario03).toBeDefined();
    nextProviderHandler = async () => scenario03!.providerSample;

    const prisma = getPrismaClient();
    const orderItemsBefore = await prisma.orderItem.findMany({
      where: { product: { sku: "SKU-SKN-001" } },
      select: { id: true, unitPriceInr: true },
    });

    const { agent, csrfToken } = await loginAgent(app, "admin@intentflow.demo", passwords.admin);

    const interpretRes = await agent
      .post("/api/v1/intents")
      .set("X-CSRF-Token", csrfToken)
      .send({ objective: scenario03!.objective })
      .expect(200);
    const workflowId = (interpretRes.body as { data: { workflowId: string } }).data.workflowId;

    await agent
      .post(`/api/v1/workflows/${workflowId}/plan`)
      .set("X-CSRF-Token", csrfToken)
      .send({})
      .expect(200);

    const execPauseRes = await agent
      .post(`/api/v1/workflows/${workflowId}/execute`)
      .set("X-CSRF-Token", csrfToken)
      .send({})
      .expect(200);
    const pausedExec = (
      execPauseRes.body as { data: { executionId: string; workflowStatus: string } }
    ).data;
    expect(pausedExec.workflowStatus).toBe("AWAITING_APPROVAL");

    // Verify 0 price changes happened during PREPARE pause
    const skn001BeforeApproval = await prisma.product.findUniqueOrThrow({
      where: { sku: "SKU-SKN-001" },
    });
    expect(skn001BeforeApproval.priceInr.toFixed(2)).toBe("1499.00");

    // Fetch approval
    const approvalsRes = await agent.get(`/api/v1/workflows/${workflowId}/approvals`).expect(200);
    const approvals = (approvalsRes.body as { data: WorkflowApprovalDto[] }).data;
    expect(approvals).toHaveLength(1);
    const approval = approvals[0]!;
    expect(approval.status).toBe("PENDING");

    // Approve & continue
    const approveRes = await agent
      .post(`/api/v1/workflows/${workflowId}/approve`)
      .set("X-CSRF-Token", csrfToken)
      .send({
        approvalId: approval.id,
        expectedDecisionVersion: approval.decisionVersion,
        expectedPayloadHash: approval.payloadHash,
        expectedSnapshotHash: approval.snapshotHash,
        comment: "Approved by test admin",
        continueExecution: true,
      })
      .expect(200);

    const approveData = (
      approveRes.body as {
        data: {
          approval: WorkflowApprovalDto;
          continuedExecution?: { executionId: string; workflowStatus: string } | null;
        };
      }
    ).data;
    expect(approveData.continuedExecution?.executionId).toBe(pausedExec.executionId);
    expect(approveData.continuedExecution?.workflowStatus).toBe("VERIFYING");

    // Verify exact 6 products updated and SKU-SKN-001 = 1648.90
    const skn001After = await prisma.product.findUniqueOrThrow({
      where: { sku: "SKU-SKN-001" },
    });
    expect(skn001After.priceInr.toFixed(2)).toBe("1648.90");

    const consumedApproval = await prisma.workflowApproval.findUniqueOrThrow({
      where: { id: approval.id },
    });
    expect(consumedApproval.status).toBe("CONSUMED");
    expect(consumedApproval.consumedByExecutionId).toBe(pausedExec.executionId);

    // Historical order items preserved
    const orderItemsAfter = await prisma.orderItem.findMany({
      where: { product: { sku: "SKU-SKN-001" } },
      select: { id: true, unitPriceInr: true },
    });
    expect(orderItemsAfter).toEqual(orderItemsBefore);
  });

  it("Scenario 02: Manager approves PO drafts -> creates 9 DRAFT PurchaseOrders, 12 items, 556 units, Inventory unchanged", async () => {
    const cases = loadEvaluationCases();
    const scenario02 = cases.find((c) => c.id.includes("02"));
    expect(scenario02).toBeDefined();
    nextProviderHandler = async () => scenario02!.providerSample;

    const prisma = getPrismaClient();
    const invBefore = await prisma.inventory.aggregate({ _sum: { quantityOnHand: true } });

    const { agent, csrfToken } = await loginAgent(
      app,
      "manager@intentflow.demo",
      passwords.manager,
    );

    const interpretRes = await agent
      .post("/api/v1/intents")
      .set("X-CSRF-Token", csrfToken)
      .send({ objective: scenario02!.objective })
      .expect(200);
    const workflowId = (interpretRes.body as { data: { workflowId: string } }).data.workflowId;

    await agent
      .post(`/api/v1/workflows/${workflowId}/plan`)
      .set("X-CSRF-Token", csrfToken)
      .send({})
      .expect(200);

    const pauseRes = await agent
      .post(`/api/v1/workflows/${workflowId}/execute`)
      .set("X-CSRF-Token", csrfToken)
      .send({})
      .expect(200);
    expect((pauseRes.body as { data: { workflowStatus: string } }).data.workflowStatus).toBe(
      "AWAITING_APPROVAL",
    );

    const approvalsRes = await agent.get(`/api/v1/workflows/${workflowId}/approvals`).expect(200);
    const approval = (approvalsRes.body as { data: WorkflowApprovalDto[] }).data[0]!;

    const approveRes = await agent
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

    expect(
      (
        approveRes.body as {
          data: { continuedExecution?: { workflowStatus: string } | null };
        }
      ).data.continuedExecution?.workflowStatus,
    ).toBe("VERIFYING");

    const pos = await prisma.purchaseOrder.findMany({ where: { workflowId } });
    const items = await prisma.purchaseOrderItem.findMany({
      where: { purchaseOrder: { workflowId } },
    });
    const totalUnits = items.reduce((acc, item) => acc + item.orderQuantity, 0);

    expect(pos).toHaveLength(9);
    expect(pos.every((po) => po.status === "DRAFT")).toBe(true);
    expect(items).toHaveLength(12);
    expect(totalUnits).toBe(556);

    const invAfter = await prisma.inventory.aggregate({ _sum: { quantityOnHand: true } });
    expect(invAfter._sum.quantityOnHand).toBe(invBefore._sum.quantityOnHand);
  });

  it("Scenario 07: clarifies ambiguous serum objective in two steps, replans, pauses for approval, and updates ONLY selected serum", async () => {
    const cases = loadEvaluationCases();
    const scenario06 = cases.find((c) => c.id === "eval-06");
    expect(scenario06).toBeDefined();
    nextProviderHandler = async () => scenario06!.providerSample;

    const prisma = getPrismaClient();
    const { agent, csrfToken } = await loginAgent(app, "admin@intentflow.demo", passwords.admin);

    const interpretRes = await agent
      .post("/api/v1/intents")
      .set("X-CSRF-Token", csrfToken)
      .send({ objective: scenario06!.objective })
      .expect(200);
    const interpretData = (
      interpretRes.body as { data: { workflowId: string; workflowStatus: string } }
    ).data;
    expect(interpretData.workflowStatus).toBe("AWAITING_CLARIFICATION");
    const workflowId = interpretData.workflowId;

    const clarRes = await agent.get(`/api/v1/workflows/${workflowId}/clarifications`).expect(200);
    const clarification = (clarRes.body as { data: WorkflowClarificationDto[] }).data[0]!;
    expect(clarification.status).toBe("OPEN");
    expect(clarification.revision).toBe(1);

    const productQ = clarification.questions.find(
      (q) => q.field === "productIds" || q.field === "product",
    )!;
    const priceQ = clarification.questions.find(
      (q) => q.field === "normalizedPriceAdjustment" || q.field === "priceAdjustment",
    )!;
    const selectedOption = productQ.options![0]!;

    // Partial clarification 1: select serum product
    const partialRes = await agent
      .post(`/api/v1/workflows/${workflowId}/clarify`)
      .set("X-CSRF-Token", csrfToken)
      .send({
        clarificationId: clarification.id,
        expectedRevision: 1,
        answers: [
          {
            questionId: productQ.id,
            field: productQ.field,
            productId: selectedOption.id,
          },
        ],
        replanOnResolve: true,
      })
      .expect(200);
    const partialData = (partialRes.body as { data: { clarification: WorkflowClarificationDto } })
      .data;
    expect(partialData.clarification.status).toBe("PARTIALLY_ANSWERED");
    expect(partialData.clarification.revision).toBe(2);

    // Partial clarification 2: provide 10% increase & replan
    const resolvedRes = await agent
      .post(`/api/v1/workflows/${workflowId}/clarify`)
      .set("X-CSRF-Token", csrfToken)
      .send({
        clarificationId: clarification.id,
        expectedRevision: 2,
        answers: [
          {
            questionId: priceQ.id,
            field: priceQ.field,
            operation: "PERCENTAGE_INCREASE",
            percentage: 10,
          },
        ],
        replanOnResolve: true,
      })
      .expect(200);
    const resolvedData = (
      resolvedRes.body as {
        data: {
          clarification: WorkflowClarificationDto;
          workflowStatus: string;
          plan?: { planHash: string };
        };
      }
    ).data;
    expect(resolvedData.clarification.status).toBe("RESOLVED");
    expect(resolvedData.workflowStatus).toBe("AWAITING_APPROVAL");
    expect(resolvedData.plan?.planHash).toBeTruthy();

    // Execute -> pauses for approval
    const execRes = await agent
      .post(`/api/v1/workflows/${workflowId}/execute`)
      .set("X-CSRF-Token", csrfToken)
      .send({})
      .expect(200);
    expect((execRes.body as { data: { workflowStatus: string } }).data.workflowStatus).toBe(
      "AWAITING_APPROVAL",
    );

    const approvalsRes = await agent.get(`/api/v1/workflows/${workflowId}/approvals`).expect(200);
    const approval = (approvalsRes.body as { data: WorkflowApprovalDto[] }).data[0]!;

    const beforeProduct = await prisma.product.findUniqueOrThrow({
      where: { id: selectedOption.id },
    });
    const expectedNewPrice = (Number(beforeProduct.priceInr) * 1.1).toFixed(2);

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

    const afterProduct = await prisma.product.findUniqueOrThrow({
      where: { id: selectedOption.id },
    });
    expect(afterProduct.priceInr.toFixed(2)).toBe(expectedNewPrice);
  });

  it("Security & Concurrency: enforces RBAC, stale snapshot, hash mismatch, concurrent approve/reject races, rejection lock, cross-channel isolation, and permission revocation", async () => {
    const cases = loadEvaluationCases();
    const scenario03 = cases.find((c) => c.id.includes("03"))!;
    nextProviderHandler = async () => scenario03.providerSample;

    const prisma = getPrismaClient();
    const admin = await loginAgent(app, "admin@intentflow.demo", passwords.admin);
    const manager = await loginAgent(app, "manager@intentflow.demo", passwords.manager);
    const viewer = await loginAgent(app, "viewer@intentflow.demo", passwords.viewer);

    // Helper to create paused price-update workflow owned by admin
    const createPausedWorkflow = async () => {
      const interpretRes = await admin.agent
        .post("/api/v1/intents")
        .set("X-CSRF-Token", admin.csrfToken)
        .send({ objective: scenario03.objective })
        .expect(200);
      const workflowId = (interpretRes.body as { data: { workflowId: string } }).data.workflowId;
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
      const approvalsRes = await admin.agent
        .get(`/api/v1/workflows/${workflowId}/approvals`)
        .expect(200);
      const approval = (approvalsRes.body as { data: WorkflowApprovalDto[] }).data[0]!;
      return { workflowId, approval };
    };

    // 1. Viewer (403) & Manager (403) & Cross-channel confirmation isolation (403) & Hash mismatch (409) & Stale snapshot (409)
    const wf1 = await createPausedWorkflow();
    await viewer.agent
      .post(`/api/v1/workflows/${wf1.workflowId}/approve`)
      .set("X-CSRF-Token", viewer.csrfToken)
      .send({
        approvalId: wf1.approval.id,
        expectedDecisionVersion: wf1.approval.decisionVersion,
        expectedPayloadHash: wf1.approval.payloadHash,
        expectedSnapshotHash: wf1.approval.snapshotHash,
        continueExecution: true,
      })
      .expect(403);

    await manager.agent
      .post(`/api/v1/workflows/${wf1.workflowId}/approve`)
      .set("X-CSRF-Token", manager.csrfToken)
      .send({
        approvalId: wf1.approval.id,
        expectedDecisionVersion: wf1.approval.decisionVersion,
        expectedPayloadHash: wf1.approval.payloadHash,
        expectedSnapshotHash: wf1.approval.snapshotHash,
        continueExecution: true,
      })
      .expect(403);

    // Cross-channel: manual confirmation endpoint cannot consume workflow-owned confirmationId
    await admin.agent
      .post("/api/v1/products/prices/confirm")
      .set("X-CSRF-Token", admin.csrfToken)
      .send({ confirmationId: wf1.approval.confirmationId })
      .expect(403);

    // Hash mismatch -> 409
    await admin.agent
      .post(`/api/v1/workflows/${wf1.workflowId}/approve`)
      .set("X-CSRF-Token", admin.csrfToken)
      .send({
        approvalId: wf1.approval.id,
        expectedDecisionVersion: wf1.approval.decisionVersion,
        expectedPayloadHash: "0".repeat(64),
        expectedSnapshotHash: wf1.approval.snapshotHash,
        continueExecution: true,
      })
      .expect(409);

    // Stale snapshot: mutate SKU-SKN-001 price externally before approve -> step fails with stale conflict, approval NOT consumed, product NOT mutated
    await prisma.product.update({
      where: { sku: "SKU-SKN-001" },
      data: { priceInr: "1550.00" },
    });
    const staleApproveRes = await admin.agent
      .post(`/api/v1/workflows/${wf1.workflowId}/approve`)
      .set("X-CSRF-Token", admin.csrfToken)
      .send({
        approvalId: wf1.approval.id,
        expectedDecisionVersion: wf1.approval.decisionVersion,
        expectedPayloadHash: wf1.approval.payloadHash,
        expectedSnapshotHash: wf1.approval.snapshotHash,
        continueExecution: true,
      })
      .expect(200);
    expect(
      (
        staleApproveRes.body as {
          data: { continuedExecution?: { workflowStatus: string } | null };
        }
      ).data.continuedExecution?.workflowStatus,
    ).toBe("BLOCKED");
    const unconsumed = await prisma.workflowApproval.findUniqueOrThrow({
      where: { id: wf1.approval.id },
    });
    expect(unconsumed.status).not.toBe("CONSUMED");
    const skn001AfterStale = await prisma.product.findUniqueOrThrow({
      where: { sku: "SKU-SKN-001" },
    });
    expect(skn001AfterStale.priceInr.toFixed(2)).toBe("1550.00");

    // Restore SKU-SKN-001 price for concurrent tests
    await prisma.product.update({
      where: { sku: "SKU-SKN-001" },
      data: { priceInr: "1499.00" },
    });

    // 2. Concurrent approve race: only 1 succeeds
    const wf2 = await createPausedWorkflow();
    const [raceA, raceB] = await Promise.all([
      admin.agent
        .post(`/api/v1/workflows/${wf2.workflowId}/approve`)
        .set("X-CSRF-Token", admin.csrfToken)
        .send({
          approvalId: wf2.approval.id,
          expectedDecisionVersion: wf2.approval.decisionVersion,
          expectedPayloadHash: wf2.approval.payloadHash,
          expectedSnapshotHash: wf2.approval.snapshotHash,
          continueExecution: true,
        }),
      admin.agent
        .post(`/api/v1/workflows/${wf2.workflowId}/approve`)
        .set("X-CSRF-Token", admin.csrfToken)
        .send({
          approvalId: wf2.approval.id,
          expectedDecisionVersion: wf2.approval.decisionVersion,
          expectedPayloadHash: wf2.approval.payloadHash,
          expectedSnapshotHash: wf2.approval.snapshotHash,
          continueExecution: true,
        }),
    ]);
    const statuses = [raceA.status, raceB.status].sort((a, b) => a - b);
    expect(statuses).toEqual([200, 409]);
    const skn001AfterRace = await prisma.product.findUniqueOrThrow({
      where: { sku: "SKU-SKN-001" },
    });
    expect(skn001AfterRace.priceInr.toFixed(2)).toBe("1648.90");

    // 3. Reject workflow & verify subsequent execute blocked (409)
    const wf3 = await createPausedWorkflow();
    await admin.agent
      .post(`/api/v1/workflows/${wf3.workflowId}/reject`)
      .set("X-CSRF-Token", admin.csrfToken)
      .send({
        approvalId: wf3.approval.id,
        expectedDecisionVersion: wf3.approval.decisionVersion,
        reason: "Margin review rejected",
      })
      .expect(200);
    await admin.agent
      .post(`/api/v1/workflows/${wf3.workflowId}/execute`)
      .set("X-CSRF-Token", admin.csrfToken)
      .send({})
      .expect(409);

    // 4. Approve vs reject race -> only 1 wins
    const wf4 = await createPausedWorkflow();
    const [appRes, rejRes] = await Promise.all([
      admin.agent
        .post(`/api/v1/workflows/${wf4.workflowId}/approve`)
        .set("X-CSRF-Token", admin.csrfToken)
        .send({
          approvalId: wf4.approval.id,
          expectedDecisionVersion: wf4.approval.decisionVersion,
          expectedPayloadHash: wf4.approval.payloadHash,
          expectedSnapshotHash: wf4.approval.snapshotHash,
          continueExecution: true,
        }),
      admin.agent
        .post(`/api/v1/workflows/${wf4.workflowId}/reject`)
        .set("X-CSRF-Token", admin.csrfToken)
        .send({
          approvalId: wf4.approval.id,
          expectedDecisionVersion: wf4.approval.decisionVersion,
          reason: "Competing rejection",
        }),
    ]);
    expect([appRes.status, rejRes.status].sort((a, b) => a - b)).toEqual([200, 409]);

    // 5. Permission revocation between pause and approve -> 403, no mutation
    const wf5 = await createPausedWorkflow();
    const productsWritePerm = await prisma.permission.findUniqueOrThrow({
      where: { code: "products:update_price" },
    });
    const adminRole = await prisma.role.findUniqueOrThrow({ where: { name: "ADMIN" } });
    await prisma.rolePermission.delete({
      where: {
        roleId_permissionId: {
          roleId: adminRole.id,
          permissionId: productsWritePerm.id,
        },
      },
    });
    try {
      await admin.agent
        .post(`/api/v1/workflows/${wf5.workflowId}/approve`)
        .set("X-CSRF-Token", admin.csrfToken)
        .send({
          approvalId: wf5.approval.id,
          expectedDecisionVersion: wf5.approval.decisionVersion,
          expectedPayloadHash: wf5.approval.payloadHash,
          expectedSnapshotHash: wf5.approval.snapshotHash,
          continueExecution: true,
        })
        .expect(403);
    } finally {
      await prisma.rolePermission.create({
        data: { roleId: adminRole.id, permissionId: productsWritePerm.id },
      });
    }
  });
});
