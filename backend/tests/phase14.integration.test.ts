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
  jwtSecret: "phase14_integration_jwt_secret_32plus_chars",
  csrfSecret: "phase14_integration_csrf_secret_32plus_chars",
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
  const csrf1 = await agent.get("/api/v1/auth/csrf").expect(200);
  const token1 = (csrf1.body as { data: { csrfToken: string } }).data.csrfToken;
  await agent
    .post("/api/v1/auth/login")
    .set("X-CSRF-Token", token1)
    .send({ email, password })
    .expect(200);
  const csrf2 = await agent.get("/api/v1/auth/csrf").expect(200);
  return {
    agent,
    csrfToken: (csrf2.body as { data: { csrfToken: string } }).data.csrfToken,
  };
}

describe("Phase 14 Real PostgreSQL Saved Objectives, Optimization Explanation & Benchmarks Suite", () => {
  let app: ReturnType<typeof createApp>;
  const passwords = {
    admin: "AdminPass!2026",
    manager: "ManagerPass!2026",
    viewer: "ViewerPass!2026",
  };

  beforeAll(async () => {
    initDatabasePool(testDbUrl);
    const prisma = getPrismaClient();
    await assertConnectedTestDatabaseIdentity(prisma, verifiedTarget.databaseName);
    await prisma.savedObjective.deleteMany();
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
    for (const u of [
      { email: "admin@intentflow.demo", pass: passwords.admin, role: "ADMIN", name: "Admin" },
      {
        email: "manager@intentflow.demo",
        pass: passwords.manager,
        role: "MANAGER",
        name: "Manager",
      },
      { email: "viewer@intentflow.demo", pass: passwords.viewer, role: "VIEWER", name: "Viewer" },
    ]) {
      const hash = await passwordService.hash(u.pass);
      await prisma.user.upsert({
        where: { email: u.email },
        update: { passwordHash: hash, roleId: roleIds.get(u.role)!, isActive: true },
        create: {
          name: u.name,
          email: u.email,
          passwordHash: hash,
          roleId: roleIds.get(u.role)!,
          isActive: true,
        },
      });
    }

    const cases = loadEvaluationCases();
    const eval01 = cases.find((c) => c.id === "eval-01")!;
    const provider: IntentProvider = {
      providerId: "fake-phase14",
      modelId: "fake-gemini-2.5-flash",
      interpret: async () => ({
        providerId: "fake-phase14",
        modelId: "fake-gemini-2.5-flash",
        rawText: JSON.stringify(eval01.providerSample),
        parsed: eval01.providerSample as ProviderIntentOutput,
        latencyMs: 5,
      }),
    };

    app = createApp({
      auth: { authConfig: AUTH_CFG, authStore: new AuthRepository(prisma) },
      prisma,
      intent: {
        aiConfig: parseAiEnv({ AI_ENABLED: "true", GEMINI_API_KEY: "test_only_key_1234" }),
        intentProvider: provider,
        referenceClock: new FixedReferenceClock("2026-12-02T12:00:00.000Z"),
      },
    });
  });

  beforeEach(async () => {
    const prisma = getPrismaClient();
    await prisma.savedObjective.deleteMany();
  });

  afterAll(async () => {
    await closeDatabase();
  });

  it("enforces owner-only CRUD, CSRF, and RBAC on /api/v1/saved-objectives", async () => {
    const admin = await loginAgent(app, "admin@intentflow.demo", passwords.admin);
    const manager = await loginAgent(app, "manager@intentflow.demo", passwords.manager);
    const viewer = await loginAgent(app, "viewer@intentflow.demo", passwords.viewer);

    // Temporarily revoke workflows:create from VIEWER -> 403
    const prisma = getPrismaClient();
    const viewerRole = await prisma.role.findUniqueOrThrow({ where: { name: "VIEWER" } });
    const createPerm = await prisma.permission.findUniqueOrThrow({
      where: { code: "workflows:create" },
    });
    await prisma.rolePermission.deleteMany({
      where: { roleId: viewerRole.id, permissionId: createPerm.id },
    });
    try {
      await viewer.agent.get("/api/v1/saved-objectives").expect(403);
    } finally {
      await prisma.rolePermission.create({
        data: { roleId: viewerRole.id, permissionId: createPerm.id },
      });
    }

    // CSRF required on POST
    await admin.agent
      .post("/api/v1/saved-objectives")
      .send({ name: "No CSRF", objectiveText: "Find failed payments above 5000" })
      .expect(403);

    // Admin creates saved objective
    const created = await admin.agent
      .post("/api/v1/saved-objectives")
      .set("X-CSRF-Token", admin.csrfToken)
      .send({
        name: "Weekly Failed Payments",
        objectiveText: "Find failed payments above ₹5,000 from the last seven days.",
      })
      .expect(201);
    const objId = (created.body as { data: { id: string } }).data.id;

    // Manager cannot list, update, or delete Admin's saved objective (IDOR isolation)
    const mgrList = await manager.agent.get("/api/v1/saved-objectives").expect(200);
    expect((mgrList.body as { data: { items: unknown[] } }).data.items).toHaveLength(0);
    await manager.agent
      .patch(`/api/v1/saved-objectives/${objId}`)
      .set("X-CSRF-Token", manager.csrfToken)
      .send({ name: "Hijacked" })
      .expect(404);
    await manager.agent
      .delete(`/api/v1/saved-objectives/${objId}`)
      .set("X-CSRF-Token", manager.csrfToken)
      .expect(404);

    // Admin can update and delete own objective
    const updated = await admin.agent
      .patch(`/api/v1/saved-objectives/${objId}`)
      .set("X-CSRF-Token", admin.csrfToken)
      .send({ name: "Updated Failed Payments" })
      .expect(200);
    expect((updated.body as { data: { name: string } }).data.name).toBe("Updated Failed Payments");

    await admin.agent
      .delete(`/api/v1/saved-objectives/${objId}`)
      .set("X-CSRF-Token", admin.csrfToken)
      .expect(200);
  });

  it("includes deterministic optimizationExplanation on planned/executed workflow detail and serves /api/v1/benchmarks", async () => {
    const admin = await loginAgent(app, "admin@intentflow.demo", passwords.admin);
    const cases = loadEvaluationCases();
    const eval01 = cases.find((c) => c.id === "eval-01")!;

    const interp = await admin.agent
      .post("/api/v1/intents")
      .set("X-CSRF-Token", admin.csrfToken)
      .send({ objective: eval01.objective })
      .expect(200);
    const wfId = (interp.body as { data: { workflowId: string } }).data.workflowId;
    await admin.agent
      .post(`/api/v1/workflows/${wfId}/plan`)
      .set("X-CSRF-Token", admin.csrfToken)
      .send({})
      .expect(200);

    const detail = await admin.agent.get(`/api/v1/workflows/${wfId}`).expect(200);
    const expl = (
      detail.body as {
        data: {
          optimizationExplanation: {
            optimality: string;
            totalCostUnits: number;
            selectedActions: string[];
          } | null;
        };
      }
    ).data.optimizationExplanation;
    expect(expl).not.toBeNull();
    expect(expl?.totalCostUnits).toBeGreaterThan(0);
    expect(expl?.selectedActions.length).toBeGreaterThan(0);

    const benchRes = await admin.agent.get("/api/v1/benchmarks").expect(200);
    expect((benchRes.body as { ok: boolean }).ok).toBe(true);
  });
});
