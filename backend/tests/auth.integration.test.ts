import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { seedRbac } from "../prisma/seed/rbac.seed.js";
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

const AUTH_TEST_CONFIG: AuthEnvConfig = {
  jwtSecret: "pg_integration_jwt_secret_key_with_32_plus_chars_1",
  csrfSecret: "pg_integration_csrf_secret_key_with_32_plus_chars_2",
  jwtIssuer: "intentflow-api",
  jwtAudience: "intentflow-web",
  jwtExpiresInSeconds: 3600,
  sessionTtlSeconds: 3600,
  bcryptRounds: 10,
  cookieSecure: false,
  authRateLimitMax: 20,
  authRateLimitWindowMs: 60_000,
};

async function cleanAuthTables(): Promise<void> {
  const prisma = getPrismaClient();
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
  await prisma.operationConfirmation.deleteMany();
  await prisma.authSession.deleteMany();
  await prisma.user.deleteMany();
  await prisma.rolePermission.deleteMany();
  await prisma.permission.deleteMany();
  await prisma.role.deleteMany();
}

describe("Phase 03 Real PostgreSQL Auth & RBAC Integration Suite", () => {
  const testPasswords = {
    admin: "PgInt!Admin_9981",
    manager: "PgInt!Manager_8872",
    viewer: "PgInt!Viewer_7763",
  };

  beforeAll(async () => {
    initDatabasePool(testDbUrl);
    await assertConnectedTestDatabaseIdentity(getPrismaClient());
  });

  afterAll(async () => {
    await cleanAuthTables();
    await closeDatabase();
  });

  beforeEach(async () => {
    await cleanAuthTables();
    const prisma = getPrismaClient();
    await seedRbac(prisma);
    const pwd = new PasswordService(10);

    await prisma.user.update({
      where: { email: "admin@intentflow.demo" },
      data: { passwordHash: await pwd.hash(testPasswords.admin) },
    });
    await prisma.user.update({
      where: { email: "manager@intentflow.demo" },
      data: { passwordHash: await pwd.hash(testPasswords.manager) },
    });
    await prisma.user.update({
      where: { email: "viewer@intentflow.demo" },
      data: { passwordHash: await pwd.hash(testPasswords.viewer) },
    });
  });

  function buildRealDbApp() {
    const prisma = getPrismaClient();
    const authRepo = new AuthRepository(prisma);
    return createApp({
      nodeEnv: "test",
      appOrigin: "http://localhost:5173",
      logger: createLogger("silent"),
      checkDatabaseReady: async () => true,
      auth: {
        authConfig: AUTH_TEST_CONFIG,
        authStore: authRepo,
        mountTestRoutes: (router, ctx) => {
          router.post(
            "/api/v1/test/admin-price",
            ctx.requireAuth,
            ctx.requireCsrf,
            ctx.requirePermission("products:update_price"),
            (_req, res) => res.status(200).json({ ok: true }),
          );
        },
      },
    });
  }

  it("authenticates seeded users against real PostgreSQL, persists AuthSession, enforces RBAC, and prevents replay after logout", async () => {
    const prisma = getPrismaClient();
    const app = buildRealDbApp();
    const agent = request.agent(app);

    const csrfToken = (await agent.get("/api/v1/auth/csrf")).body.data.csrfToken as string;
    const loginRes = await agent
      .post("/api/v1/auth/login")
      .set("Origin", "http://localhost:5173")
      .set("X-CSRF-Token", csrfToken)
      .send({ email: "admin@intentflow.demo", password: testPasswords.admin });

    expect(loginRes.status).toBe(200);
    expect(loginRes.body.data.user.role).toBe("ADMIN");
    expect(loginRes.body.data.user.permissions).toHaveLength(16);

    const sessions = await prisma.authSession.findMany({
      where: { userId: loginRes.body.data.user.id },
    });
    expect(sessions).toHaveLength(1);
    expect(sessions[0]?.revokedAt).toBeNull();
    expect(sessions[0]?.sessionVersion).toBe(1);

    const setCookies = (loginRes.headers["set-cookie"] as string[]) ?? [];
    const capturedTokenCookie = setCookies
      .find((c) => c.startsWith("intentflow_token="))!
      .split(";")[0]!;

    // Verify /me succeeds against DB
    const meRes = await agent.get("/api/v1/auth/me");
    expect(meRes.status).toBe(200);
    expect(meRes.body.data.user.email).toBe("admin@intentflow.demo");

    // Logout with session-bound CSRF token
    const sessionCsrf = (await agent.get("/api/v1/auth/csrf")).body.data.csrfToken as string;
    const logoutRes = await agent
      .post("/api/v1/auth/logout")
      .set("Origin", "http://localhost:5173")
      .set("X-CSRF-Token", sessionCsrf);
    expect(logoutRes.status).toBe(200);

    const afterLogout = await prisma.authSession.findUnique({ where: { id: sessions[0]!.id } });
    expect(afterLogout?.revokedAt).not.toBeNull();

    // Replay captured JWT cookie -> must fail 401 SESSION_REVOKED
    const replayRes = await request(app)
      .get("/api/v1/auth/me")
      .set("Cookie", [capturedTokenCookie]);
    expect(replayRes.status).toBe(401);
    expect(replayRes.body.error.code).toBe("SESSION_REVOKED");
  });

  it("rejects expired DB session, deactivated user, and reflects DB role updates cleanly", async () => {
    const prisma = getPrismaClient();
    const app = buildRealDbApp();
    const agent = request.agent(app);

    const preCsrf = (await agent.get("/api/v1/auth/csrf")).body.data.csrfToken as string;
    const loginRes = await agent
      .post("/api/v1/auth/login")
      .set("Origin", "http://localhost:5173")
      .set("X-CSRF-Token", preCsrf)
      .send({ email: "manager@intentflow.demo", password: testPasswords.manager });
    expect(loginRes.status).toBe(200);
    const managerId = loginRes.body.data.user.id as string;

    // 1. Dynamically promote manager user to ADMIN in DB -> /api/v1/auth/me reflects DB permissions
    const adminRole = await prisma.role.findUniqueOrThrow({ where: { name: "ADMIN" } });
    await prisma.user.update({
      where: { id: managerId },
      data: { roleId: adminRole.id },
    });
    const promotedMe = await agent.get("/api/v1/auth/me");
    expect(promotedMe.status).toBe(200);
    expect(promotedMe.body.data.user.role).toBe("ADMIN");
    expect(promotedMe.body.data.user.permissions).toContain("products:update_price");

    // 2. Deactivate user in DB -> active cookie immediately fails 401 ACCOUNT_INACTIVE
    await prisma.user.update({
      where: { id: managerId },
      data: { isActive: false },
    });
    const deactivatedMe = await agent.get("/api/v1/auth/me");
    expect(deactivatedMe.status).toBe(401);
    expect(deactivatedMe.body.error.code).toBe("ACCOUNT_INACTIVE");

    // 3. Re-activate user and expire session in DB -> fails 401 SESSION_EXPIRED
    await prisma.user.update({
      where: { id: managerId },
      data: { isActive: true },
    });
    await prisma.authSession.updateMany({
      where: { userId: managerId },
      data: {
        createdAt: new Date(Date.now() - 120_000),
        expiresAt: new Date(Date.now() - 60_000),
      },
    });
    const expiredMe = await agent.get("/api/v1/auth/me");
    expect(expiredMe.status).toBe(401);
    expect(expiredMe.body.error.code).toBe("SESSION_EXPIRED");
  });

  it("enforces PostgreSQL AuthSession CHECK constraints (session_version >= 1 and expires_at > created_at)", async () => {
    const prisma = getPrismaClient();
    const viewer = await prisma.user.findUniqueOrThrow({
      where: { email: "viewer@intentflow.demo" },
    });

    await expect(
      prisma.authSession.create({
        data: {
          userId: viewer.id,
          sessionVersion: 0,
          expiresAt: new Date(Date.now() + 60_000),
        },
      }),
    ).rejects.toThrow();

    await expect(
      prisma.authSession.create({
        data: {
          userId: viewer.id,
          sessionVersion: 1,
          createdAt: new Date("2026-12-02T12:00:00.000Z"),
          expiresAt: new Date("2026-12-02T11:59:00.000Z"),
        },
      }),
    ).rejects.toThrow();
  });
});
