import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { seedCatalog } from "../prisma/seed/catalog.seed.js";
import { seedRbac } from "../prisma/seed/rbac.seed.js";
import { seedSales } from "../prisma/seed/sales.seed.js";
import { createApp } from "../src/app.js";
import type { AuthEnvConfig } from "../src/config/env.js";
import { closeDatabase, getPrismaClient, initDatabasePool } from "../src/database/client.js";
import {
  assertConnectedTestDatabaseIdentity,
  assertSafeTestDatabaseUrl,
} from "../src/database/test-db-guard.js";
import { AuthRepository } from "../src/modules/auth/auth.repository.js";
import { PasswordService } from "../src/security/password.service.js";
import { createLogger } from "../src/utils/logger.js";

const testDbUrl = assertSafeTestDatabaseUrl({
  testDatabaseUrl: process.env.TEST_DATABASE_URL,
  devDatabaseUrl:
    process.env.INTENTFLOW_TEST_GUARD_VERIFIED === "1" ? undefined : process.env.DATABASE_URL,
}).url;

const SEC_TEST_AUTH_CONFIG: AuthEnvConfig = {
  jwtSecret: "phase04_security_test_jwt_secret_key_32_plus_chars_1",
  csrfSecret: "phase04_security_test_csrf_secret_key_32_plus_chars_2",
  jwtIssuer: "intentflow-api",
  jwtAudience: "intentflow-web",
  jwtExpiresInSeconds: 3600,
  sessionTtlSeconds: 3600,
  bcryptRounds: 10,
  cookieSecure: false,
  authRateLimitMax: 50,
  authRateLimitWindowMs: 60_000,
};

async function cleanAllTables(): Promise<void> {
  const prisma = getPrismaClient();
  await prisma.auditLog.deleteMany();
  await prisma.workflowStepVerification.deleteMany();
  await prisma.workflowVerification.deleteMany();
  await prisma.workflowRecoveryAttempt.deleteMany();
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
}

describe("Phase 04 REST API Security, RBAC, CSRF, IDOR, Concurrency & OpenAPI Suite", () => {
  const passwords = {
    admin: "SecTest!Admin_01",
    manager: "SecTest!Manager_02",
    viewer: "SecTest!Viewer_03",
  };

  beforeAll(async () => {
    initDatabasePool(testDbUrl);
    await assertConnectedTestDatabaseIdentity(getPrismaClient());
  });

  afterAll(async () => {
    await cleanAllTables();
    await closeDatabase();
  });

  beforeEach(async () => {
    await cleanAllTables();
    const prisma = getPrismaClient();
    await seedRbac(prisma);
    const { products } = await seedCatalog(prisma);
    await seedSales(prisma, products);

    const pwd = new PasswordService(10);
    await prisma.user.update({
      where: { email: "admin@intentflow.demo" },
      data: { passwordHash: await pwd.hash(passwords.admin) },
    });
    await prisma.user.update({
      where: { email: "manager@intentflow.demo" },
      data: { passwordHash: await pwd.hash(passwords.manager) },
    });
    await prisma.user.update({
      where: { email: "viewer@intentflow.demo" },
      data: { passwordHash: await pwd.hash(passwords.viewer) },
    });
  }, 60_000);

  function buildFullTestApp() {
    const prisma = getPrismaClient();
    const authRepo = new AuthRepository(prisma);
    return createApp({
      nodeEnv: "test",
      appOrigin: "http://localhost:5173",
      logger: createLogger("silent"),
      checkDatabaseReady: async () => true,
      rateLimitMax: 500,
      prisma,
      enableApiDocs: true,
      auth: {
        authConfig: SEC_TEST_AUTH_CONFIG,
        authStore: authRepo,
      },
    });
  }

  async function loginAgent(app: ReturnType<typeof createApp>, email: string, password: string) {
    const agent = request.agent(app);
    const preCsrf = (await agent.get("/api/v1/auth/csrf")).body.data.csrfToken as string;
    const loginRes = await agent
      .post("/api/v1/auth/login")
      .set("Origin", "http://localhost:5173")
      .set("X-CSRF-Token", preCsrf)
      .send({ email, password });
    expect(loginRes.status).toBe(200);
    const sessionCsrf = (await agent.get("/api/v1/auth/csrf")).body.data.csrfToken as string;
    return { agent, csrf: sessionCsrf, user: loginRes.body.data.user as { id: string } };
  }

  it("blocks unauthenticated requests, forged headers, CSRF bypasses, revoked sessions, and unsafe deferred routes", async () => {
    const app = buildFullTestApp();

    // Unauthenticated endpoints fail 401 even with forged role headers
    for (const url of [
      "/api/v1/products",
      "/api/v1/orders",
      "/api/v1/payments",
      "/api/v1/reports",
      "/api/v1/dashboard/summary",
    ]) {
      const res = await request(app)
        .get(url)
        .set("X-User-Role", "ADMIN")
        .set("X-Permissions", "payments:read,products:update_price");
      expect(res.status).toBe(401);
    }

    const admin = await loginAgent(app, "admin@intentflow.demo", passwords.admin);
    const manager = await loginAgent(app, "manager@intentflow.demo", passwords.manager);

    // Missing CSRF -> 403
    expect(
      (
        await admin.agent
          .post("/api/v1/products/prices/preview")
          .set("Origin", "http://localhost:5173")
          .send({
            selection: { categorySlug: "skincare", isPremium: true },
            operation: "PERCENTAGE_INCREASE",
            percentage: 10,
          })
      ).status,
    ).toBe(403);

    // Cross-session CSRF (Manager's CSRF token sent with Admin's cookie) -> 403
    expect(
      (
        await admin.agent
          .post("/api/v1/products/prices/preview")
          .set("Origin", "http://localhost:5173")
          .set("X-CSRF-Token", manager.csrf)
          .send({
            selection: { categorySlug: "skincare", isPremium: true },
            operation: "PERCENTAGE_INCREASE",
            percentage: 10,
          })
      ).status,
    ).toBe(403);

    // Untrusted origin -> 403 CORS_FORBIDDEN
    expect(
      (
        await admin.agent
          .post("/api/v1/products/prices/preview")
          .set("Origin", "https://attacker.invalid")
          .set("X-CSRF-Token", admin.csrf)
          .send({
            selection: { categorySlug: "skincare", isPremium: true },
            operation: "PERCENTAGE_INCREASE",
            percentage: 10,
          })
      ).status,
    ).toBe(403);

    // Unsafe public stock adjustment / legacy unconfirmed bulk route must NOT exist
    expect(
      (
        await admin.agent
          .patch("/api/v1/products/bulk-price")
          .set("Origin", "http://localhost:5173")
          .set("X-CSRF-Token", admin.csrf)
          .send({})
      ).status,
    ).toBe(404);
    expect(
      (
        await admin.agent
          .patch("/api/v1/inventory/11111111-1111-4111-8111-111111111111")
          .set("Origin", "http://localhost:5173")
          .set("X-CSRF-Token", admin.csrf)
          .send({})
      ).status,
    ).toBe(404);

    // Revoked session immediately rejected on business routes
    await admin.agent
      .post("/api/v1/auth/logout")
      .set("Origin", "http://localhost:5173")
      .set("X-CSRF-Token", admin.csrf);
    expect((await admin.agent.get("/api/v1/products")).status).toBe(401);
  });

  it("enforces role matrix, supplier/payment redaction, dynamic role downgrade, report IDOR, and input validation", async () => {
    const prisma = getPrismaClient();
    const app = buildFullTestApp();

    const admin = await loginAgent(app, "admin@intentflow.demo", passwords.admin);
    const manager = await loginAgent(app, "manager@intentflow.demo", passwords.manager);
    const viewer = await loginAgent(app, "viewer@intentflow.demo", passwords.viewer);

    // VIEWER denied on payments, suppliers, price preview, PO preview, and FAILED_PAYMENTS report generation
    expect((await viewer.agent.get("/api/v1/payments")).status).toBe(403);
    expect(
      (
        await viewer.agent
          .post("/api/v1/payments/analyze-failures")
          .set("Origin", "http://localhost:5173")
          .set("X-CSRF-Token", viewer.csrf)
          .send({ thresholdAmountInr: 5000, lastDays: 7 })
      ).status,
    ).toBe(403);
    expect((await viewer.agent.get("/api/v1/suppliers")).status).toBe(403);
    expect(
      (await viewer.agent.get("/api/v1/products?supplierId=11111111-1111-4111-8111-111111111111"))
        .status,
    ).toBe(403);
    expect(
      (
        await viewer.agent
          .post("/api/v1/products/prices/preview")
          .set("Origin", "http://localhost:5173")
          .set("X-CSRF-Token", viewer.csrf)
          .send({
            selection: { categorySlug: "skincare", isPremium: true },
            operation: "PERCENTAGE_INCREASE",
            percentage: 10,
          })
      ).status,
    ).toBe(403);
    expect((await viewer.agent.get("/api/v1/purchase-orders")).status).toBe(403);
    expect(
      (
        await viewer.agent
          .post("/api/v1/purchase-orders/preview")
          .set("Origin", "http://localhost:5173")
          .set("X-CSRF-Token", viewer.csrf)
          .send({})
      ).status,
    ).toBe(403);
    expect(
      (
        await viewer.agent
          .post("/api/v1/reports/generate")
          .set("Origin", "http://localhost:5173")
          .set("X-CSRF-Token", viewer.csrf)
          .send({ reportType: "FAILED_PAYMENTS", format: "CSV", filters: {} })
      ).status,
    ).toBe(403);

    // Order responses do NOT expose payments or customer email to VIEWER
    const viewerOrders = await viewer.agent.get("/api/v1/orders?limit=1");
    expect(viewerOrders.status).toBe(200);
    const firstOrderId = viewerOrders.body.data.items[0].id as string;
    const orderDetail = await viewer.agent.get(`/api/v1/orders/${firstOrderId}`);
    expect(orderDetail.status).toBe(200);
    expect(orderDetail.body.data.order.payments).toBeUndefined();
    expect(orderDetail.body.data.order.customer.email).toBeUndefined();

    // MANAGER denied from modifying product prices, allowed on payments/PO/reports
    expect(
      (
        await manager.agent
          .post("/api/v1/products/prices/preview")
          .set("Origin", "http://localhost:5173")
          .set("X-CSRF-Token", manager.csrf)
          .send({
            selection: { categorySlug: "skincare", isPremium: true },
            operation: "PERCENTAGE_INCREASE",
            percentage: 10,
          })
      ).status,
    ).toBe(403);

    // MANAGER generates FAILED_PAYMENTS CSV report -> VIEWER cannot download or view metadata (IDOR)
    const mgrReportRes = await manager.agent
      .post("/api/v1/reports/generate")
      .set("Origin", "http://localhost:5173")
      .set("X-CSRF-Token", manager.csrf)
      .send({
        reportType: "FAILED_PAYMENTS",
        format: "CSV",
        filters: {
          amountOperator: "GT",
          thresholdAmountInr: 5000,
          lastDays: 7,
          referenceDateIso: "2026-12-02T12:00:00.000Z",
        },
      });
    expect(mgrReportRes.status).toBe(201);
    const reportId = mgrReportRes.body.data.report.id as string;
    expect((await viewer.agent.get(`/api/v1/reports/${reportId}/download`)).status).toBe(403);

    // Admin can download and inspect CSV headers
    const adminDl = await admin.agent.get(`/api/v1/reports/${reportId}/download`);
    expect(adminDl.status).toBe(200);
    expect(adminDl.headers["content-type"]).toContain("text/csv");
    expect(adminDl.headers["x-content-type-options"]).toBe("nosniff");
    expect(adminDl.headers["content-disposition"]).toContain("attachment;");

    // Dynamic role downgrade: demote MANAGER -> VIEWER in DB; previously generated FAILED_PAYMENTS report MUST now be denied!
    const viewerRole = await prisma.role.findUniqueOrThrow({ where: { name: "VIEWER" } });
    await prisma.user.update({
      where: { id: manager.user.id },
      data: { roleId: viewerRole.id },
    });
    expect((await manager.agent.get("/api/v1/payments")).status).toBe(403);
    expect((await manager.agent.get(`/api/v1/reports/${reportId}/download`)).status).toBe(403);

    // Validation bounds: bad UUID, oversized page limit, unsupported sortBy, mass assignment
    expect((await admin.agent.get("/api/v1/products/not-a-uuid")).status).toBe(400);
    expect((await admin.agent.get("/api/v1/products?limit=250")).status).toBe(400);
    expect((await admin.agent.get("/api/v1/products?sortBy=passwordHash")).status).toBe(400);
    expect(
      (
        await admin.agent
          .post("/api/v1/products/prices/preview")
          .set("Origin", "http://localhost:5173")
          .set("X-CSRF-Token", admin.csrf)
          .send({
            selection: { categorySlug: "skincare", isPremium: true },
            operation: "PERCENTAGE_INCREASE",
            percentage: 10,
            approved: true,
          })
      ).status,
    ).toBe(400);
  });

  it("rejects invalid/expired confirmations, enforces single-use under concurrency, and exposes OpenAPI spec safely", async () => {
    const prisma = getPrismaClient();
    const app = buildFullTestApp();

    const admin = await loginAgent(app, "admin@intentflow.demo", passwords.admin);

    // Invalid confirmation UUID
    expect(
      (
        await admin.agent
          .post("/api/v1/products/prices/confirm")
          .set("Origin", "http://localhost:5173")
          .set("X-CSRF-Token", admin.csrf)
          .send({ confirmationId: "11111111-1111-4111-8111-111111111111" })
      ).status,
    ).toBe(404);

    // Preview + concurrent confirmation race: only ONE succeeds, second gets 409 CONFIRMATION_ALREADY_CONSUMED
    const previewRes = await admin.agent
      .post("/api/v1/products/prices/preview")
      .set("Origin", "http://localhost:5173")
      .set("X-CSRF-Token", admin.csrf)
      .send({
        selection: { categorySlug: "skincare", isPremium: true, activeOnly: true },
        operation: "PERCENTAGE_INCREASE",
        percentage: 10,
      });
    expect(previewRes.status).toBe(200);
    const confirmationId = previewRes.body.data.confirmationId as string;

    const [r1, r2] = await Promise.all([
      admin.agent
        .post("/api/v1/products/prices/confirm")
        .set("Origin", "http://localhost:5173")
        .set("X-CSRF-Token", admin.csrf)
        .send({ confirmationId }),
      admin.agent
        .post("/api/v1/products/prices/confirm")
        .set("Origin", "http://localhost:5173")
        .set("X-CSRF-Token", admin.csrf)
        .send({ confirmationId }),
    ]);
    const statuses = [r1.status, r2.status].sort((a, b) => a - b);
    expect(statuses).toEqual([200, 409]);

    // Expired confirmation rejected with 410 CONFIRMATION_EXPIRED
    const previewExp = await admin.agent
      .post("/api/v1/products/prices/preview")
      .set("Origin", "http://localhost:5173")
      .set("X-CSRF-Token", admin.csrf)
      .send({
        selection: { categorySlug: "skincare", isPremium: true, activeOnly: true },
        operation: "PERCENTAGE_DECREASE",
        percentage: 5,
      });
    const expId = previewExp.body.data.confirmationId as string;
    await prisma.operationConfirmation.update({
      where: { id: expId },
      data: {
        createdAt: new Date(Date.now() - 120_000),
        expiresAt: new Date(Date.now() - 60_000),
      },
    });
    const expConfirm = await admin.agent
      .post("/api/v1/products/prices/confirm")
      .set("Origin", "http://localhost:5173")
      .set("X-CSRF-Token", admin.csrf)
      .send({ confirmationId: expId });
    expect(expConfirm.status).toBe(410);
    expect(expConfirm.body.error.code).toBe("CONFIRMATION_EXPIRED");

    // OpenAPI spec reflects actual endpoints and leaks zero credentials
    const openApiRes = await request(app).get("/api-docs/openapi.json");
    expect(openApiRes.status).toBe(200);
    expect(openApiRes.body.openapi).toBe("3.0.3");
    expect(openApiRes.body.paths["/api/v1/products/prices/confirm"]).toBeDefined();
    expect(openApiRes.body.paths["/api/v1/purchase-orders/confirm"]).toBeDefined();
    expect(openApiRes.body.paths["/api/v1/intents"]?.post).toBeDefined();
    expect(openApiRes.body.paths["/api/v1/workflows"]).toBeUndefined();
    expect(JSON.stringify(openApiRes.body)).not.toContain(passwords.admin);
  });
});
