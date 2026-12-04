import type { ProviderIntentOutput } from "@intentflow/shared";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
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
import { IntentEntityResolver } from "../src/engines/intent/entity-resolver.js";
import { IntentEngineError } from "../src/engines/intent/intent.errors.js";
import type { IntentProvider } from "../src/engines/intent/providers/intent-provider.js";
import { FixedReferenceClock } from "../src/engines/intent/reference-clock.js";
import { AuthRepository } from "../src/modules/auth/auth.repository.js";
import { PasswordService } from "../src/security/password.service.js";
import { createLogger } from "../src/utils/logger.js";

const testDbUrl = assertSafeTestDatabaseUrl({
  testDatabaseUrl: process.env.TEST_DATABASE_URL,
  devDatabaseUrl:
    process.env.INTENTFLOW_TEST_GUARD_VERIFIED === "1" ? undefined : process.env.DATABASE_URL,
}).url;

const AUTH_CFG: AuthEnvConfig = {
  jwtSecret: "phase07_intent_integration_jwt_secret_32plus_chars_1",
  csrfSecret: "phase07_intent_integration_csrf_secret_32plus_chars_2",
  jwtIssuer: "intentflow-api",
  jwtAudience: "intentflow-web",
  jwtExpiresInSeconds: 3600,
  sessionTtlSeconds: 3600,
  bcryptRounds: 10,
  cookieSecure: false,
  authRateLimitMax: 50,
  authRateLimitWindowMs: 60_000,
};

function buildDeterministicFakeProvider(
  handler: (objective: string) => Promise<ProviderIntentOutput>,
): IntentProvider {
  return {
    providerId: "fake-deterministic-test",
    modelId: "fake-gemini-2.5-flash",
    interpret: async (req) => {
      const parsed = await handler(req.userObjective);
      return {
        providerId: "fake-deterministic-test",
        modelId: "fake-gemini-2.5-flash",
        rawText: JSON.stringify(parsed),
        parsed,
        latencyMs: 12,
        tokenUsage: { promptTokens: 120, outputTokens: 64, totalTokens: 184 },
      };
    },
  };
}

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

describe("Phase 07 Real PostgreSQL Intent API, Persistence & Non-Mutation Suite (Mocked Provider)", () => {
  const passwords = {
    admin: "Phase07!Admin_11",
    manager: "Phase07!Manager_22",
    viewer: "Phase07!Viewer_33",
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
    nextProviderHandler = async () => ({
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
  });

  afterAll(async () => {
    await closeDatabase();
  });

  function buildTestApp() {
    const prisma = getPrismaClient();
    return createApp({
      nodeEnv: "test",
      appOrigin: "http://localhost:5173",
      logger: createLogger("silent"),
      prisma,
      auth: {
        authConfig: AUTH_CFG,
        authStore: new AuthRepository(prisma),
      },
      intent: {
        aiConfig: parseAiEnv({ AI_ENABLED: "false" }),
        intentProvider: buildDeterministicFakeProvider((obj) => nextProviderHandler(obj)),
        referenceClock: new FixedReferenceClock("2026-12-02T12:00:00.000Z"),
      },
    });
  }

  it.each([
    ["payment permission", 200],
    ["workflow permission", 403],
    ["role change", 200],
    ["session revocation", 401],
    ["session expiry", 401],
    ["inactive account", 401],
    ["authorization database failure", 503],
  ] as const)("denies the in-flight request after %s", async (change, expectedStatus) => {
    const app = buildTestApp();
    const prisma = getPrismaClient();
    const admin = await prisma.user.findUniqueOrThrow({
      where: { email: "admin@intentflow.demo" },
    });
    const { agent, csrfToken } = await loginAgent(app, admin.email, passwords.admin);
    const originalProvider = nextProviderHandler;
    let notifyEntered!: () => void;
    let release!: () => void;
    const entered = new Promise<void>((resolve) => {
      notifyEntered = resolve;
    });
    const resume = new Promise<void>((resolve) => {
      release = resolve;
    });
    nextProviderHandler = async (objective) => {
      notifyEntered();
      await resume;
      return originalProvider(objective);
    };
    const response = agent
      .post("/api/v1/intents")
      .set("X-CSRF-Token", csrfToken)
      .send({
        objective: "Analyze failed payments above INR 5000 during the past week and create a CSV.",
      })
      .then((res) => res);
    // Race with early HTTP completion so a broken fixture fails instead of hanging.
    await Promise.race([
      entered,
      response.then(() => {
        throw new Error("Provider was never entered");
      }),
    ]);
    let restore: (() => Promise<unknown>) | undefined;
    try {
      if (change === "payment permission" || change === "workflow permission") {
        const permission = await prisma.permission.findUniqueOrThrow({
          where: { code: change === "payment permission" ? "payments:read" : "workflows:create" },
        });
        const binding = { roleId: admin.roleId, permissionId: permission.id };
        await prisma.rolePermission.delete({ where: { roleId_permissionId: binding } });
        restore = () => prisma.rolePermission.create({ data: binding });
      } else if (change === "role change") {
        const viewer = await prisma.role.findUniqueOrThrow({ where: { name: "VIEWER" } });
        await prisma.user.update({ where: { id: admin.id }, data: { roleId: viewer.id } });
        restore = () =>
          prisma.user.update({ where: { id: admin.id }, data: { roleId: admin.roleId } });
      } else if (change === "inactive account") {
        await prisma.user.update({ where: { id: admin.id }, data: { isActive: false } });
        restore = () => prisma.user.update({ where: { id: admin.id }, data: { isActive: true } });
      } else if (change === "authorization database failure") {
        // Cause a real PostgreSQL error on the post-provider authorization read
        // while retaining the database connection needed to record the failure.
        vi.spyOn(AuthRepository.prototype, "findAuthSessionWithUserById").mockImplementationOnce(
          async () => {
            await prisma.$queryRaw`SELECT 1 / 0`;
            throw new Error("Expected PostgreSQL to reject the query");
          },
        );
      } else {
        await prisma.authSession.updateMany({
          where: { userId: admin.id, revokedAt: null },
          data:
            change === "session expiry"
              ? { createdAt: new Date(Date.now() - 120000), expiresAt: new Date(Date.now() - 1000) }
              : { revokedAt: new Date() },
        });
      }
      release();
      const res = await response;
      expect(res.status).toBe(expectedStatus);
      if (expectedStatus === 200) {
        expect(res.body.data).toMatchObject({
          interpretationStatus: "PERMISSION_DENIED",
          planningReady: false,
          intent: null,
          clarifications: [],
        });
      } else {
        expect(res.body.error.code).toBe("INTENT_PERMISSION_DENIED");
        expect(res.body.data).toBeUndefined();
      }
      const workflow = await prisma.workflow.findFirstOrThrow({ where: { ownerUserId: admin.id } });
      expect(workflow.status).toBe("BLOCKED");
      expect(workflow.clarificationMetaJson).toBeNull();
      expect(workflow.interpretedGoalJson ?? {}).not.toHaveProperty("resolvedEntities");
      expect(await prisma.workflowStep.count()).toBe(0);
      expect(
        await prisma.auditLog.count({ where: { workflowId: workflow.id, outcome: "DENIED" } }),
      ).toBe(1);
    } finally {
      release();
      await response;
      vi.restoreAllMocks();
      await restore?.();
    }
  });

  it.each(["before persistence", "before response"] as const)(
    "withholds resolved clarification candidates on revocation %s",
    async (boundary) => {
      const app = buildTestApp();
      const prisma = getPrismaClient();
      const { agent, csrfToken } = await loginAgent(app, "admin@intentflow.demo", passwords.admin);
      const admin = await prisma.user.findUniqueOrThrow({
        where: { email: "admin@intentflow.demo" },
      });
      const permission = await prisma.permission.findUniqueOrThrow({
        where: { code: "products:read" },
      });
      const binding = { roleId: admin.roleId, permissionId: permission.id };
      const revoke = () =>
        prisma.rolePermission.delete({ where: { roleId_permissionId: binding } });
      const resolveProducts = IntentEntityResolver.prototype.resolveProductsByQuery;
      vi.spyOn(IntentEntityResolver.prototype, "resolveProductsByQuery").mockImplementationOnce(
        async function (this: IntentEntityResolver, ...args) {
          const matches = await resolveProducts.call(this, ...args);
          expect(matches.candidates.length).toBeGreaterThan(1);
          if (boundary === "before persistence") {
            await revoke();
          } else {
            const read = AuthRepository.prototype.findAuthSessionWithUserById;
            vi.spyOn(
              AuthRepository.prototype,
              "findAuthSessionWithUserById",
            ).mockImplementationOnce(async function (this: AuthRepository, id) {
              await revoke();
              return read.call(this, id);
            });
          }
          return matches;
        },
      );
      nextProviderHandler = async () => ({
        schemaVersion: "1.0",
        objectiveType: "PRODUCT_PRICE_UPDATE",
        entity: "PRODUCTS",
        subObjectives: [],
        parameters: { productNames: ["Serum"], isActive: true },
        requestedOutputs: ["PRICE_PREVIEW"],
        ambiguities: [],
        missingParameters: ["priceAdjustment"],
      });
      try {
        const response = await agent
          .post("/api/v1/intents")
          .set("X-CSRF-Token", csrfToken)
          .send({ objective: "Change the price of the serum." })
          .expect(403);
        expect(response.body.error.code).toBe("INTENT_PERMISSION_DENIED");
        expect(response.body.data).toBeUndefined();
        const workflow = await prisma.workflow.findFirstOrThrow({
          where: { ownerUserId: admin.id },
        });
        expect(workflow).toMatchObject({
          status: "BLOCKED",
          interpretedGoalJson: null,
          clarificationMetaJson: null,
          clarificationPrompt: null,
        });
        expect(
          await prisma.auditLog.count({ where: { workflowId: workflow.id, outcome: "SUCCEEDED" } }),
        ).toBe(0);
      } finally {
        vi.restoreAllMocks();
        await prisma.rolePermission.upsert({
          where: { roleId_permissionId: binding },
          create: binding,
          update: {},
        });
      }
    },
  );

  it("rejects a duplicate interpretation key before making a second provider call", async () => {
    const app = buildTestApp();
    const { agent, csrfToken } = await loginAgent(app, "admin@intentflow.demo", passwords.admin);
    const calls = vi.fn(nextProviderHandler);
    nextProviderHandler = calls;
    const submit = () =>
      agent
        .post("/api/v1/intents")
        .set("X-CSRF-Token", csrfToken)
        .set("Idempotency-Key", "same-interpretation-test-key")
        .send({ objective: "Analyze failed payments." });
    await submit().expect(200);
    const duplicate = await submit().expect(409);
    expect(duplicate.body.error.code).toBe("IDEMPOTENCY_CONFLICT");
    expect(calls).toHaveBeenCalledTimes(1);
    expect(await getPrismaClient().workflow.count()).toBe(1);
  });

  it("rejects an invalid adapter response at the engine boundary and records FAILED", async () => {
    const app = buildTestApp();
    const { agent, csrfToken } = await loginAgent(app, "admin@intentflow.demo", passwords.admin);
    const originalProvider = nextProviderHandler;
    nextProviderHandler = async (objective) => ({
      ...(await originalProvider(objective)),
      unknownField: true,
    });
    const res = await agent
      .post("/api/v1/intents")
      .set("X-CSRF-Token", csrfToken)
      .send({ objective: "Analyze failed payments." })
      .expect(502);
    expect(res.body.error.code).toBe("AI_RESPONSE_INVALID");
    expect(
      await getPrismaClient().workflow.count({
        where: { status: "FAILED", failureCode: "AI_RESPONSE_INVALID" },
      }),
    ).toBe(1);
  });

  it("enforces auth (401), CSRF (403), workflows:create, revoked session, and inactive account", async () => {
    const prisma = getPrismaClient();
    const app = buildTestApp();

    // Unauthenticated
    await request(app).post("/api/v1/intents").send({ objective: "Search products" }).expect(401);

    // Missing CSRF
    const { agent, csrfToken } = await loginAgent(app, "admin@intentflow.demo", passwords.admin);
    await agent.post("/api/v1/intents").send({ objective: "Search products" }).expect(403);

    // Unknown request body fields rejected
    await agent
      .post("/api/v1/intents")
      .set("X-CSRF-Token", csrfToken)
      .send({ objective: "Search products", ownerUserId: "hack", role: "ADMIN" })
      .expect(400);

    // Revoked session rejected
    const adminUser = await prisma.user.findUniqueOrThrow({
      where: { email: "admin@intentflow.demo" },
    });
    await prisma.authSession.updateMany({
      where: { userId: adminUser.id },
      data: { revokedAt: new Date() },
    });
    await agent
      .post("/api/v1/intents")
      .set("X-CSRF-Token", csrfToken)
      .send({ objective: "Find failed payments above ₹5,000 from the last seven days." })
      .expect(401);

    // Disabled account rejected
    const { agent: mgrAgent, csrfToken: mgrCsrf } = await loginAgent(
      app,
      "manager@intentflow.demo",
      passwords.manager,
    );
    await prisma.user.update({
      where: { email: "manager@intentflow.demo" },
      data: { isActive: false },
    });
    await mgrAgent
      .post("/api/v1/intents")
      .set("X-CSRF-Token", mgrCsrf)
      .send({ objective: "Find failed payments above ₹5,000 from the last seven days." })
      .expect(401);
  });

  it("interprets Canonical Scenarios 01–07, persists Workflow with IF-025 reference clock, and preserves business non-mutation", async () => {
    const prisma = getPrismaClient();
    const app = buildTestApp();
    const { agent: adminAgent, csrfToken: adminCsrf } = await loginAgent(
      app,
      "admin@intentflow.demo",
      passwords.admin,
    );

    // Baseline business counts before interpretation
    const prePoCount = await prisma.purchaseOrder.count();
    const preReportCount = await prisma.report.count();
    const preSkincarePrices = await prisma.product.findMany({
      where: { category: { slug: "skincare" } },
      select: { id: true, priceInr: true },
      orderBy: { id: "asc" },
    });

    // Scenario 01: Payment investigation -> PLANNING + persisted UTC dates
    const res1 = await adminAgent
      .post("/api/v1/intents")
      .set("X-CSRF-Token", adminCsrf)
      .send({
        objective:
          "Find all failed payments above ₹5,000 from the last seven days, analyze why they failed, and generate a CSV report.",
      })
      .expect(200);
    expect(res1.body.data.interpretationStatus).toBe("READY_FOR_PLANNING");
    expect(res1.body.data.workflowStatus).toBe("PLANNING");
    expect(res1.body.data.executionStarted).toBe(false);
    expect(res1.body.data.intent.referenceTimestampIso).toBe("2026-12-02T12:00:00.000Z");
    expect(res1.body.data.intent.resolvedDateRange.fromUtcIso).toBe("2026-11-25T12:00:00.000Z");
    expect(res1.body.data.intent.normalizedMoneyFilter).toEqual({
      operator: "GT",
      amountInr: "5000.00",
      currency: "INR",
    });

    // Scenario 03: Price update -> PLANNING + requiresHumanApproval=true + ZERO price changes!
    nextProviderHandler = async () => ({
      schemaVersion: "1.0",
      objectiveType: "PRODUCT_PRICE_UPDATE",
      entity: "PRODUCTS",
      subObjectives: [],
      parameters: {
        categoryNameOrSlug: "skincare",
        isPremium: true,
        isActive: true,
        priceAdjustment: { operation: "PERCENTAGE_INCREASE", valueRaw: "10%" },
      },
      requestedOutputs: ["PRICE_PREVIEW"],
      missingParameters: [],
      ambiguities: [],
    });
    const res3 = await adminAgent
      .post("/api/v1/intents")
      .set("X-CSRF-Token", adminCsrf)
      .send({ objective: "Increase the prices of all active premium skincare products by 10%." })
      .expect(200);
    expect(res3.body.data.interpretationStatus).toBe("READY_FOR_PLANNING");
    expect(res3.body.data.intent.requiresHumanApproval).toBe(true);
    expect(res3.body.data.intent.autonomousExecutionBlockedByPhase).toBe(true);
    expect(res3.body.data.intent.resolvedEntities.categorySlug).toBe("skincare");

    // Scenario 06: Ambiguous Serum price update -> AWAITING_CLARIFICATION with 5 real DB candidates
    nextProviderHandler = async () => ({
      schemaVersion: "1.0",
      objectiveType: "PRODUCT_PRICE_UPDATE",
      entity: "PRODUCTS",
      subObjectives: [],
      parameters: {
        productNames: ["Serum"],
        isActive: true,
      },
      requestedOutputs: ["PRICE_PREVIEW"],
      missingParameters: ["priceAdjustment"],
      ambiguities: ["Multiple serum products exist"],
    });
    const res6 = await adminAgent
      .post("/api/v1/intents")
      .set("X-CSRF-Token", adminCsrf)
      .send({ objective: "Change the price of the serum." })
      .expect(200);
    expect(res6.body.data.interpretationStatus).toBe("NEEDS_CLARIFICATION");
    expect(res6.body.data.workflowStatus).toBe("AWAITING_CLARIFICATION");
    const productQuestion = res6.body.data.clarifications.find(
      (q: { field: string }) => q.field === "productIds",
    );
    expect(productQuestion.options).toHaveLength(5);

    // Scenario 05: Viewer requesting price increase -> PERMISSION_DENIED + BLOCKED
    const { agent: viewerAgent, csrfToken: viewerCsrf } = await loginAgent(
      app,
      "viewer@intentflow.demo",
      passwords.viewer,
    );
    nextProviderHandler = async () => ({
      schemaVersion: "1.0",
      objectiveType: "PRODUCT_PRICE_UPDATE",
      entity: "PRODUCTS",
      subObjectives: [],
      parameters: {
        categoryNameOrSlug: "skincare",
        priceAdjustment: { operation: "PERCENTAGE_INCREASE", valueRaw: "20%" },
      },
      requestedOutputs: ["PRICE_PREVIEW"],
      missingParameters: [],
      ambiguities: [],
    });
    const res5 = await viewerAgent
      .post("/api/v1/intents")
      .set("X-CSRF-Token", viewerCsrf)
      .send({ objective: "Increase all skincare product prices by 20%." })
      .expect(200);
    expect(res5.body.data.interpretationStatus).toBe("PERMISSION_DENIED");
    expect(res5.body.data.workflowStatus).toBe("BLOCKED");

    // Provider failure -> persists FAILED workflow cleanly (never stuck in INTERPRETING)
    nextProviderHandler = async () => {
      throw new IntentEngineError({
        statusCode: 503,
        code: "AI_PROVIDER_UNAVAILABLE",
        message: "Simulated Gemini outage",
        classification: "TRANSIENT",
      });
    };
    await adminAgent
      .post("/api/v1/intents")
      .set("X-CSRF-Token", adminCsrf)
      .send({ objective: "Compare November 2026 sales with October 2026." })
      .expect(503);

    const stuckInterpreting = await prisma.workflow.count({ where: { status: "INTERPRETING" } });
    expect(stuckInterpreting).toBe(0);
    expect(await prisma.workflowStep.count()).toBe(0);

    // Verify ZERO business state mutations occurred
    expect(await prisma.purchaseOrder.count()).toBe(prePoCount);
    expect(await prisma.report.count()).toBe(preReportCount);
    const postSkincarePrices = await prisma.product.findMany({
      where: { category: { slug: "skincare" } },
      select: { id: true, priceInr: true },
      orderBy: { id: "asc" },
    });
    expect(postSkincarePrices).toEqual(preSkincarePrices);
  });
});
