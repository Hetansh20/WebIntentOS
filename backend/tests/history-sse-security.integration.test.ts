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
import { PermissionEngine } from "../src/engines/permissions/permission.engine.js";
import { AuthRepository } from "../src/modules/auth/auth.repository.js";
import {
  formatCompositeCursor,
  WorkflowEventsService,
} from "../src/modules/workflows/workflow-events.service.js";
import { PasswordService } from "../src/security/password.service.js";

const verifiedTarget = assertSafeTestDatabaseUrl({
  testDatabaseUrl: process.env.TEST_DATABASE_URL,
  devDatabaseUrl:
    process.env.INTENTFLOW_TEST_GUARD_VERIFIED === "1" ? undefined : process.env.DATABASE_URL,
});
const testDbUrl = verifiedTarget.url;

const AUTH_CFG: AuthEnvConfig = {
  jwtSecret: "phase12_history_sse_jwt_secret_32plus_chars",
  csrfSecret: "phase12_history_sse_csrf_secret_32plus_chars",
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

function historicalValueBeyondLimit(depth: number, marker: string): unknown {
  let value: unknown = { paymentId: marker };
  for (let index = 0; index < depth; index += 1) value = { data: value };
  return value;
}

describe("Phase 12-V Real PostgreSQL History Authorization, Filtering & SSE Security Suite (IF-079, IF-080, IF-086)", () => {
  const passwords = {
    admin: "AdminPass123!",
    manager: "ManagerPass123!",
    viewer: "ViewerPass123!",
  };
  let nextProviderHandler: (objective: string) => Promise<ProviderIntentOutput>;
  let app: ReturnType<typeof createApp>;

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

    await seedRbac(prisma);
    const catalog = await seedCatalog(prisma);
    await seedSales(prisma, catalog.products);

    const passwordService = new PasswordService(10);
    const roles = await prisma.role.findMany({ select: { id: true, name: true } });
    const roleIds = new Map(roles.map((r) => [r.name, r.id]));

    const adminHash = await passwordService.hash(passwords.admin);
    const managerHash = await passwordService.hash(passwords.manager);
    const viewerHash = await passwordService.hash(passwords.viewer);

    for (const u of [
      {
        name: "Admin User",
        email: "admin@intentflow.demo",
        passwordHash: adminHash,
        roleId: roleIds.get("ADMIN")!,
      },
      {
        name: "Manager User",
        email: "manager@intentflow.demo",
        passwordHash: managerHash,
        roleId: roleIds.get("MANAGER")!,
      },
      {
        name: "Viewer User",
        email: "viewer@intentflow.demo",
        passwordHash: viewerHash,
        roleId: roleIds.get("VIEWER")!,
      },
    ]) {
      await prisma.user.upsert({
        where: { email: u.email },
        update: { passwordHash: u.passwordHash, roleId: u.roleId, isActive: true },
        create: { ...u, isActive: true },
      });
    }

    const aiConfig = parseAiEnv({ AI_ENABLED: "true", GEMINI_API_KEY: "test_only_key_1234" });
    const fakeProvider: IntentProvider = {
      providerId: "fake-phase12-test",
      modelId: "fake-gemini-2.5-flash",
      interpret: async (req) => {
        const parsed = await nextProviderHandler(req.userObjective);
        return {
          providerId: "fake-phase12-test",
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
        referenceClock: new FixedReferenceClock("2026-12-02T12:00:00.000Z"),
      },
    });
  });

  beforeEach(async () => {
    await cleanWorkflowState();
  });

  afterAll(async () => {
    await cleanWorkflowState();
    await closeDatabase();
  });

  it("IF-079 & IF-086: enforces current source-data permissions on historical workflow detail, reports, audit logs, and supports owner filtering for workflows:read_all", async () => {
    const cases = loadEvaluationCases();
    const eval01 = cases.find((c) => c.id === "eval-01")!;
    const eval02 = cases.find((c) => c.id === "eval-02")!;
    const prisma = getPrismaClient();

    const admin = await loginAgent(app, "admin@intentflow.demo", passwords.admin);
    const manager = await loginAgent(app, "manager@intentflow.demo", passwords.manager);
    const viewer = await loginAgent(app, "viewer@intentflow.demo", passwords.viewer);

    // Manager runs Scenario 01 (failed payments + CSV report)
    nextProviderHandler = async () => eval01.providerSample;
    const mInterp = await manager.agent
      .post("/api/v1/intents")
      .set("X-CSRF-Token", manager.csrfToken)
      .send({ objective: eval01.objective })
      .expect(200);
    const wfManager = (mInterp.body as { data: { workflowId: string } }).data.workflowId;
    await manager.agent
      .post(`/api/v1/workflows/${wfManager}/plan`)
      .set("X-CSRF-Token", manager.csrfToken)
      .send({})
      .expect(200);
    await manager.agent
      .post(`/api/v1/workflows/${wfManager}/execute`)
      .set("X-CSRF-Token", manager.csrfToken)
      .send({})
      .expect(200);

    // Unrelated viewer cannot view Manager's workflow (403)
    await viewer.agent.get(`/api/v1/workflows/${wfManager}`).expect(403);

    // Manager can view permitted history before revocation
    const detailBefore = await manager.agent.get(`/api/v1/workflows/${wfManager}`).expect(200);
    const stepsBefore = (
      detailBefore.body as { data: { steps: Array<{ outputJson: Record<string, unknown> }> } }
    ).data.steps;
    expect(stepsBefore.some((s) => s.outputJson?.restricted === true)).toBe(false);

    // Admin (workflows:read_all) can see Manager's workflow in list & filter by ownerUserId
    const managerUser = await prisma.user.findUniqueOrThrow({
      where: { email: "manager@intentflow.demo" },
    });
    const adminUser = await prisma.user.findUniqueOrThrow({
      where: { email: "admin@intentflow.demo" },
    });
    const adminList = await admin.agent
      .get(`/api/v1/workflows?ownerUserId=${managerUser.id}`)
      .expect(200);
    const adminItems = (adminList.body as { data: { items: Array<{ id: string }> } }).data.items;
    expect(adminItems.some((i) => i.id === wfManager)).toBe(true);

    // Manager (workflows:read_own) cannot filter by Admin's ownerUserId (403)
    await manager.agent.get(`/api/v1/workflows?ownerUserId=${adminUser.id}`).expect(403);
    // Invalid date range rejected (400)
    await admin.agent
      .get("/api/v1/workflows?from=2026-12-10T00:00:00.000Z&to=2026-12-01T00:00:00.000Z")
      .expect(400);

    // Revoke payments:read from MANAGER role
    const managerRole = await prisma.role.findUniqueOrThrow({ where: { name: "MANAGER" } });
    const payReadPerm = await prisma.permission.findUniqueOrThrow({
      where: { code: "payments:read" },
    });
    await prisma.rolePermission.deleteMany({
      where: { roleId: managerRole.id, permissionId: payReadPerm.id },
    });

    try {
      const detailAfter = await manager.agent.get(`/api/v1/workflows/${wfManager}`).expect(200);
      const dataAfter = (
        detailAfter.body as {
          data: {
            steps: Array<{ actionId: string; outputJson: Record<string, unknown> }>;
            reports: Array<{ id: string; restricted: boolean }>;
          };
        }
      ).data;
      const payStep = dataAfter.steps.find((s) => s.actionId === "payments.analyze_failures");
      expect(payStep?.outputJson?.restricted).toBe(true);
      expect(dataAfter.reports[0]?.restricted).toBe(true);

      // Report download also denied (403)
      await manager.agent.get(`/api/v1/reports/${dataAfter.reports[0]!.id}/download`).expect(403);
    } finally {
      await prisma.rolePermission.create({
        data: { roleId: managerRole.id, permissionId: payReadPerm.id },
      });
    }

    // Revoke suppliers:read from ADMIN and verify supplierGroups is redacted in inventory.calculate_reorder
    nextProviderHandler = async () => eval02.providerSample;
    const aInterp = await admin.agent
      .post("/api/v1/intents")
      .set("X-CSRF-Token", admin.csrfToken)
      .send({ objective: eval02.objective })
      .expect(200);
    const wfAdminInv = (aInterp.body as { data: { workflowId: string } }).data.workflowId;
    await admin.agent
      .post(`/api/v1/workflows/${wfAdminInv}/plan`)
      .set("X-CSRF-Token", admin.csrfToken)
      .send({})
      .expect(200);
    await admin.agent
      .post(`/api/v1/workflows/${wfAdminInv}/execute`)
      .set("X-CSRF-Token", admin.csrfToken)
      .send({})
      .expect(200);

    const adminRole = await prisma.role.findUniqueOrThrow({ where: { name: "ADMIN" } });
    const supReadPerm = await prisma.permission.findUniqueOrThrow({
      where: { code: "suppliers:read" },
    });
    await prisma.rolePermission.deleteMany({
      where: { roleId: adminRole.id, permissionId: supReadPerm.id },
    });
    try {
      const invDetail = await admin.agent.get(`/api/v1/workflows/${wfAdminInv}`).expect(200);
      const invSteps = (
        invDetail.body as {
          data: { steps: Array<{ actionId: string; outputJson: Record<string, unknown> }> };
        }
      ).data.steps;
      const reorderStep = invSteps.find((s) => s.actionId === "inventory.calculate_reorder");
      expect((reorderStep?.outputJson?.supplierGroups as Record<string, unknown>)?.restricted).toBe(
        true,
      );
    } finally {
      await prisma.rolePermission.create({
        data: { roleId: adminRole.id, permissionId: supReadPerm.id },
      });
    }
  });

  it("IF-080: enforces composite (createdAt, id) SSE cursor without skipping same-timestamp events, detects session/permission revocation, and bounds streams", async () => {
    const prisma = getPrismaClient();
    const eventsService = new WorkflowEventsService(prisma, new PermissionEngine());
    const adminUser = await prisma.user.findUniqueOrThrow({
      where: { email: "admin@intentflow.demo" },
      include: { role: { include: { rolePermissions: { include: { permission: true } } } } },
    });
    const session = await prisma.authSession.create({
      data: {
        userId: adminUser.id,
        sessionVersion: 1,
        expiresAt: new Date(Date.now() + 3600_000),
      },
    });
    const wf = await prisma.workflow.create({
      data: {
        ownerUserId: adminUser.id,
        rawObjective: "SSE test workflow",
        status: "EXECUTING",
      },
    });

    const sameTs = new Date("2026-12-06T00:00:00.000Z");
    const id1 = "00000000-0000-4000-8000-000000000001";
    const id2 = "00000000-0000-4000-8000-000000000002";
    await prisma.auditLog.createMany({
      data: [
        {
          id: id1,
          workflowId: wf.id,
          actorUserId: adminUser.id,
          correlationId: "corr-1",
          eventType: "WORKFLOW_EXECUTION_STARTED",
          outcome: "INFO",
          detailsJson: {},
          createdAt: sameTs,
        },
        {
          id: id2,
          workflowId: wf.id,
          actorUserId: adminUser.id,
          correlationId: "corr-2",
          eventType: "WORKFLOW_EXECUTION_COMPLETED",
          outcome: "SUCCEEDED",
          detailsJson: {},
          createdAt: sameTs,
        },
      ],
    });

    // Composite cursor from id1 must still return id2 with identical createdAt
    const validated = await eventsService.validateCursorForWorkflow(
      wf.id,
      formatCompositeCursor(sameTs, id1),
    );
    expect(validated.resyncRequired).toBe(false);
    const replayed = await eventsService.latestAuditSince(wf.id, validated.cursor);
    expect(replayed.map((e) => e.id)).toEqual([id2]);

    // Invalid / cross-workflow cursor triggers resyncRequired
    const invalid = await eventsService.validateCursorForWorkflow(wf.id, "bad-cursor");
    expect(invalid.resyncRequired).toBe(true);

    // Lifecycle revalidation catches session revocation
    const actor = {
      userId: adminUser.id,
      sessionId: session.id,
      sessionVersion: 1,
      name: adminUser.name,
      email: adminUser.email,
      role: "ADMIN" as const,
      permissions: adminUser.role.rolePermissions.map((rp) => rp.permission.code as never),
    };
    await eventsService.assertStreamAccess(wf.id, actor);
    expect(eventsService.getActiveStreamCounts()).toEqual({ total: 1, users: 1 });

    await prisma.authSession.update({
      where: { id: session.id },
      data: { revokedAt: new Date() },
    });
    const revalAfterRevoke = await eventsService.revalidateStreamAccess(wf.id, actor);
    expect(revalAfterRevoke.authorized).toBe(false);
    expect(revalAfterRevoke.code).toBe("AUTH_SESSION_REVOKED");

    eventsService.releaseStream(actor.userId);
    expect(eventsService.getActiveStreamCounts()).toEqual({ total: 0, users: 0 });
  });

  it("IF-089: fails closed for unknown actionId, redacts nested supplier/payment fields, and protects verification checksJson", async () => {
    const prisma = getPrismaClient();
    const { sanitizeHistoricalActionPayload, projectHistoricalBusinessData } =
      await import("../src/engines/audit/historical-data-auth.js");

    const limitedActor = {
      userId: "00000000-0000-4000-8000-000000000099",
      sessionId: "00000000-0000-4000-8000-000000000098",
      name: "Limited",
      email: "limited@intentflow.demo",
      role: "MANAGER" as const,
      permissions: ["workflows:read_own", "inventory:read", "audit:read_all"] as never,
    };

    // Unknown actionId must fail closed
    const unknownSanitized = sanitizeHistoricalActionPayload({
      actor: limitedActor,
      actionId: "unknown.future_action",
      payload: { secret: "should-not-leak" },
    });
    expect(unknownSanitized).toEqual({
      restricted: true,
      reason: "RESTRICTED_BY_CURRENT_PERMISSIONS",
      missingPermissions: ["UNKNOWN_ACTION_HISTORICAL_RESTRICTED"],
    });

    // Nested supplier fields inside array/object are projected away when lacking suppliers:read
    const nestedProjected = projectHistoricalBusinessData(limitedActor, {
      items: [
        {
          sku: "SKU-1",
          supplierId: "sup-1",
          supplierName: "Acme Supply",
          supplier: { email: "acme@example.com" },
        },
      ],
    }) as { items: Array<Record<string, unknown>> };
    expect(nestedProjected.items[0]?.supplierId).toBe("[RESTRICTED]");
    expect(nestedProjected.items[0]?.supplierName).toBe("[RESTRICTED]");
    expect((nestedProjected.items[0]?.supplier as Record<string, unknown>)?.restricted).toBe(true);
    expect(nestedProjected.items[0]?.sku).toBe("[RESTRICTED]");

    // Verification checksJson in workflow detail must be restricted if actor lacks step permission
    const eval01 = loadEvaluationCases().find((c) => c.id === "eval-01")!;
    const manager = await loginAgent(app, "manager@intentflow.demo", passwords.manager);
    nextProviderHandler = async () => eval01.providerSample;
    const interp = await manager.agent
      .post("/api/v1/intents")
      .set("X-CSRF-Token", manager.csrfToken)
      .send({ objective: eval01.objective })
      .expect(200);
    const wfId = (interp.body as { data: { workflowId: string } }).data.workflowId;
    await manager.agent
      .post(`/api/v1/workflows/${wfId}/plan`)
      .set("X-CSRF-Token", manager.csrfToken)
      .send({})
      .expect(200);
    await manager.agent
      .post(`/api/v1/workflows/${wfId}/execute`)
      .set("X-CSRF-Token", manager.csrfToken)
      .send({})
      .expect(200);
    await manager.agent
      .post(`/api/v1/workflows/${wfId}/verify`)
      .set("X-CSRF-Token", manager.csrfToken)
      .send({})
      .expect(200);

    const managerUser = await prisma.user.findUniqueOrThrow({
      where: { email: "manager@intentflow.demo" },
    });
    const paymentStep = await prisma.workflowStep.findFirstOrThrow({
      where: { workflowId: wfId, actionId: "payments.analyze_failures" },
    });
    await prisma.workflowStep.update({
      where: { id: paymentStep.id },
      data: {
        outputJson: historicalValueBeyondLimit(22, "IF100_DEEP_PAYMENT_MARKER"),
        checkpointJson: {
          results: {
            observedState: {
              items: [{ failureCode: "IF100_GENERIC_PAYMENT_MARKER" }],
            },
          },
        },
      },
    });
    await prisma.workflow.update({
      where: { id: wfId },
      data: {
        interpretedGoalJson: {
          data: { observedState: [{ paymentId: "IF100_GOAL_MARKER" }] },
        },
        planJson: {
          results: { items: [{ failureReason: "IF100_PLAN_MARKER" }] },
        },
      },
    });
    await prisma.workflowVerification.updateMany({
      where: { workflowId: wfId },
      data: {
        verifiedGoalsJson: { observedState: [{ paymentId: "IF100_VERIFIED_GOAL_MARKER" }] },
        inconclusiveChecksJson: {
          details: [{ failureCode: "IF100_INCONCLUSIVE_MARKER" }],
        },
      },
    });
    await prisma.workflowStepVerification.updateMany({
      where: { workflowId: wfId },
      data: {
        expectedStateJson: {
          data: { paymentId: "IF100_EXPECTED_STATE_MARKER" },
        },
        observedStateJson: {
          items: [{ failureReason: "IF100_OBSERVED_STATE_MARKER" }],
        },
      },
    });
    await prisma.workflowClarification.create({
      data: {
        workflowId: wfId,
        ownerUserId: managerUser.id,
        originalObjective: "Historical clarification",
        referenceTimestampIso: "2026-12-02T12:00:00.000Z",
        partialIntentJson: { data: { paymentId: "IF100_CLARIFICATION_MARKER" } },
        questionsJson: [],
        answersJson: [],
        missingFields: [],
        expiresAt: new Date(Date.now() + 60_000),
      },
    });
    await prisma.workflowApproval.create({
      data: {
        workflowId: wfId,
        requestedByUserId: managerUser.id,
        actionId: "products.update_price",
        payloadJson: { items: [{ productId: "IF100_APPROVAL_MARKER" }] },
        payloadHash: "if100-payload-hash",
        snapshotHash: "if100-snapshot-hash",
        expectedVersionsJson: {},
        previewJson: { data: [{ sku: "IF100_PREVIEW_MARKER" }] },
        expiresAt: new Date(Date.now() + 60_000),
      },
    });

    // Missing and unknown action identities must not expose untyped audit payloads.
    await prisma.auditLog.create({
      data: {
        workflowId: wfId,
        correlationId: "if089-unknown",
        eventType: "CUSTOM_HISTORICAL_EVENT",
        actionId: "custom.unmapped_action",
        outcome: "INFO",
        detailsJson: { sensitiveData: "hidden" },
      },
    });
    await prisma.auditLog.create({
      data: {
        workflowId: wfId,
        correlationId: "if100-missing-action",
        eventType: "CUSTOM_HISTORICAL_EVENT",
        actionId: null,
        outcome: "INFO",
        detailsJson: {
          metadata: { items: [{ paymentId: "IF100_MISSING_ACTION_MARKER" }] },
        },
      },
    });

    const managerRole = await prisma.role.findUniqueOrThrow({ where: { name: "MANAGER" } });
    const payReadPerm = await prisma.permission.findUniqueOrThrow({
      where: { code: "payments:read" },
    });
    await prisma.rolePermission.deleteMany({
      where: { roleId: managerRole.id, permissionId: payReadPerm.id },
    });

    try {
      const detail = await manager.agent.get(`/api/v1/workflows/${wfId}`).expect(200);
      const data = (
        detail.body as {
          data: {
            verifications: Array<{ checksJson: Record<string, unknown> }>;
            timeline: Array<{ actionId: string | null; details: Record<string, unknown> }>;
          };
        }
      ).data;
      const serialized = JSON.stringify(data);
      for (const marker of [
        "IF100_DEEP_PAYMENT_MARKER",
        "IF100_GENERIC_PAYMENT_MARKER",
        "IF100_GOAL_MARKER",
        "IF100_PLAN_MARKER",
        "IF100_VERIFIED_GOAL_MARKER",
        "IF100_INCONCLUSIVE_MARKER",
        "IF100_EXPECTED_STATE_MARKER",
        "IF100_OBSERVED_STATE_MARKER",
        "IF100_CLARIFICATION_MARKER",
        "IF100_APPROVAL_MARKER",
        "IF100_PREVIEW_MARKER",
        "IF100_MISSING_ACTION_MARKER",
      ]) {
        expect(serialized).not.toContain(marker);
      }
      expect(data.workflow.status).toBe("COMPLETED");
      expect(data.verifications.length).toBeGreaterThan(0);
      expect(data.verifications[0]?.verifiedGoalsJson).toMatchObject({ restricted: true });
      const unknownEvent = data.timeline.find((e) => e.actionId === "custom.unmapped_action");
      expect(unknownEvent?.details?.restricted).toBe(true);
      expect(unknownEvent?.details?.missingPermissions).toContain(
        "UNKNOWN_ACTION_HISTORICAL_RESTRICTED",
      );
      const missingIdentityEvent = data.timeline.find((e) => e.actionId === null);
      expect(missingIdentityEvent?.details?.missingPermissions).toContain(
        "UNKNOWN_ACTION_HISTORICAL_RESTRICTED",
      );
    } finally {
      await prisma.rolePermission.create({
        data: { roleId: managerRole.id, permissionId: payReadPerm.id },
      });
    }
  });
});
