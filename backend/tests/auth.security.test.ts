import crypto from "node:crypto";
import { Writable } from "node:stream";
import type { PermissionCode, RoleCode } from "@intentflow/shared";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import type { AuthEnvConfig } from "../src/config/env.js";
import { PermissionEngine } from "../src/engines/permissions/permission.engine.js";
import type { AuthenticatedUser } from "../src/engines/permissions/permission.types.js";
import type {
  AuthSessionRecord,
  AuthSessionWithUserRecord,
  UserCredentialRecord,
  UserWithPermissionsRecord,
} from "../src/modules/auth/auth.types.js";
import type { AuthStore } from "../src/modules/auth/auth.wiring.js";
import { CsrfService } from "../src/security/csrf.service.js";
import { JwtService } from "../src/security/jwt.service.js";
import { PasswordService } from "../src/security/password.service.js";
import { createLogger } from "../src/utils/logger.js";

const TEST_JWT_SECRET = "test_jwt_secret_key_with_sufficient_entropy_123456";
const TEST_CSRF_SECRET = "test_csrf_secret_key_with_sufficient_entropy_654321";

function createTestAuthConfig(overrides: Partial<AuthEnvConfig> = {}): AuthEnvConfig {
  return {
    jwtSecret: TEST_JWT_SECRET,
    csrfSecret: TEST_CSRF_SECRET,
    jwtIssuer: "intentflow-api",
    jwtAudience: "intentflow-web",
    jwtExpiresInSeconds: 3600,
    sessionTtlSeconds: 3600,
    bcryptRounds: 10,
    cookieSecure: false,
    authRateLimitMax: 20,
    authRateLimitWindowMs: 60_000,
    ...overrides,
  };
}

class InMemoryAuthStore implements AuthStore {
  public readonly users = new Map<string, UserCredentialRecord>();
  public readonly sessions = new Map<string, AuthSessionRecord>();

  seedUser(user: UserCredentialRecord): void {
    this.users.set(user.id, user);
  }

  async findUserWithRolePermissionsByEmail(
    normalizedEmail: string,
  ): Promise<UserCredentialRecord | null> {
    for (const user of this.users.values()) {
      if (user.email === normalizedEmail) {
        return user;
      }
    }
    return null;
  }

  async findUserWithRolePermissionsById(userId: string): Promise<UserWithPermissionsRecord | null> {
    const user = this.users.get(userId);
    if (!user) return null;
    const { passwordHash: _ignored, ...rest } = user;
    return rest;
  }

  async createAuthSession(input: { userId: string; expiresAt: Date }): Promise<AuthSessionRecord> {
    const session: AuthSessionRecord = {
      id: crypto.randomUUID(),
      userId: input.userId,
      sessionVersion: 1,
      expiresAt: input.expiresAt,
      revokedAt: null,
      lastSeenAt: new Date(),
      createdAt: new Date(),
    };
    this.sessions.set(session.id, session);
    return session;
  }

  async findAuthSessionWithUserById(sessionId: string): Promise<AuthSessionWithUserRecord | null> {
    const session = this.sessions.get(sessionId);
    if (!session) return null;
    const user = await this.findUserWithRolePermissionsById(session.userId);
    if (!user) return null;
    return { ...session, user };
  }

  async revokeAuthSession(sessionId: string, revokedAt: Date): Promise<boolean> {
    const session = this.sessions.get(sessionId);
    if (!session || session.revokedAt !== null) return false;
    session.revokedAt = revokedAt;
    return true;
  }

  async revokeAllUserAuthSessions(userId: string, revokedAt: Date): Promise<number> {
    let count = 0;
    for (const session of this.sessions.values()) {
      if (session.userId === userId && session.revokedAt === null) {
        session.revokedAt = revokedAt;
        count += 1;
      }
    }
    return count;
  }

  async touchAuthSessionLastSeen(sessionId: string, seenAt: Date): Promise<void> {
    const session = this.sessions.get(sessionId);
    if (session && session.revokedAt === null) {
      session.lastSeenAt = seenAt;
    }
  }
}

async function setupFixtureApp(overrides: Partial<AuthEnvConfig> = {}) {
  const passwordService = new PasswordService(10);
  const store = new InMemoryAuthStore();

  const adminPass = "AdminTest!Pass_01";
  const managerPass = "ManagerTest!Pass_02";
  const viewerPass = "ViewerTest!Pass_03";
  const inactivePass = "InactiveTest!Pass_04";

  const makeUser = async (
    id: string,
    name: string,
    email: string,
    role: RoleCode,
    permissions: PermissionCode[],
    password: string,
    isActive = true,
  ) => {
    store.seedUser({
      id,
      name,
      email,
      isActive,
      role,
      permissions,
      passwordHash: await passwordService.hash(password),
    });
  };

  await makeUser(
    "11111111-1111-4111-8111-111111111111",
    "Admin User",
    "admin@intentflow.demo",
    "ADMIN",
    [
      "products:read",
      "products:update_price",
      "inventory:read",
      "inventory:write",
      "payments:read",
      "purchase_orders:create",
      "workflows:create",
      "workflows:read_own",
      "workflows:read_all",
      "audit:read_all",
      "users:manage",
    ],
    adminPass,
  );
  await makeUser(
    "22222222-2222-4222-8222-222222222222",
    "Manager User",
    "manager@intentflow.demo",
    "MANAGER",
    [
      "products:read",
      "inventory:read",
      "inventory:write",
      "payments:read",
      "purchase_orders:create",
      "workflows:create",
      "workflows:read_own",
    ],
    managerPass,
  );
  await makeUser(
    "33333333-3333-4333-8333-333333333333",
    "Viewer User",
    "viewer@intentflow.demo",
    "VIEWER",
    ["products:read", "inventory:read", "workflows:create", "workflows:read_own"],
    viewerPass,
  );
  await makeUser(
    "44444444-4444-4444-8444-444444444444",
    "Inactive User",
    "inactive@intentflow.demo",
    "VIEWER",
    ["products:read"],
    inactivePass,
    false,
  );

  const logChunks: string[] = [];
  const logStream = new Writable({
    write(chunk, _encoding, callback) {
      logChunks.push(chunk.toString("utf8"));
      callback();
    },
  });
  const logger = createLogger("info", logStream);

  const app = createApp({
    nodeEnv: "test",
    appOrigin: "http://localhost:5173",
    logger,
    checkDatabaseReady: async () => true,
    rateLimitMax: 200,
    auth: {
      authConfig: createTestAuthConfig(overrides),
      authStore: store,
      mountTestRoutes: (router, authContext) => {
        router.post(
          "/api/v1/test/admin-price",
          authContext.requireAuth,
          authContext.requireCsrf,
          authContext.requirePermission("products:update_price"),
          (req, res) => {
            res.status(200).json({ ok: true, actor: req.auth?.role });
          },
        );
        router.get(
          "/api/v1/test/payments-read",
          authContext.requireAuth,
          authContext.requirePermission("payments:read"),
          (req, res) => {
            res.status(200).json({ ok: true, actor: req.auth?.role });
          },
        );
        router.post(
          "/api/v1/test/po-create",
          authContext.requireAuth,
          authContext.requireCsrf,
          authContext.requireAllPermissions(["purchase_orders:create", "inventory:read"]),
          (req, res) => {
            res.status(200).json({ ok: true, actor: req.auth?.role });
          },
        );
      },
    },
  });

  return {
    app,
    store,
    logChunks,
    credentials: { adminPass, managerPass, viewerPass, inactivePass },
  };
}

describe("Phase 03 Authentication, Session Security, CSRF & RBAC Unit/Security Suite", () => {
  it("enforces password byte bounds, bcrypt verification, and email normalization", async () => {
    const svc = new PasswordService(10);
    expect(PasswordService.normalizeEmail("  ADMIN@IntentFlow.Demo ")).toBe(
      "admin@intentflow.demo",
    );

    const hash = await svc.hash("ValidPass123!");
    expect(hash.startsWith("$2")).toBe(true);
    expect(await svc.verify("ValidPass123!", hash)).toBe(true);
    expect(await svc.verify("WrongPass123!", hash)).toBe(false);
    expect(await svc.verify("ValidPass123!", null)).toBe(false);

    const longUtf8 = "é".repeat(37); // 74 UTF-8 bytes
    await expect(svc.hash(longUtf8)).rejects.toThrow("72 UTF-8 bytes");
    expect(await svc.verify(longUtf8, hash)).toBe(false);
  });

  it("verifies JWT algorithm pinning, issuer, audience, claims, and rejects tampering", async () => {
    const jwt = new JwtService({
      secret: TEST_JWT_SECRET,
      issuer: "intentflow-api",
      audience: "intentflow-web",
      expiresInSeconds: 300,
    });

    const userId = "11111111-1111-4111-8111-111111111111";
    const sessionId = "99999999-9999-4999-8999-999999999999";
    const token = await jwt.signAccessToken({ userId, sessionId, sessionVersion: 1 });
    const verified = await jwt.verifyAccessToken(token);
    expect(verified).toEqual({ userId, sessionId, sessionVersion: 1 });

    // Tamper signature
    const parts = token.split(".");
    const tampered = `${parts[0]}.${parts[1]}.tampered_sig`;
    await expect(jwt.verifyAccessToken(tampered)).rejects.toThrow();

    // Unsigned alg=none token must fail
    const noneHeader = Buffer.from(JSON.stringify({ alg: "none", typ: "JWT" })).toString(
      "base64url",
    );
    const nonePayload = Buffer.from(
      JSON.stringify({
        sub: userId,
        jti: sessionId,
        sid: sessionId,
        sv: 1,
        iss: "intentflow-api",
        aud: "intentflow-web",
      }),
    ).toString("base64url");
    await expect(jwt.verifyAccessToken(`${noneHeader}.${nonePayload}.`)).rejects.toThrow();

    // Wrong issuer
    const wrongIssuerJwt = new JwtService({
      secret: TEST_JWT_SECRET,
      issuer: "other-issuer",
      audience: "intentflow-web",
      expiresInSeconds: 300,
    });
    const wrongIssuerToken = await wrongIssuerJwt.signAccessToken({
      userId,
      sessionId,
      sessionVersion: 1,
    });
    await expect(jwt.verifyAccessToken(wrongIssuerToken)).rejects.toThrow();
  });

  it("validates CsrfService nonce binding, scope binding, expiry, and HMAC signature", () => {
    const csrf = new CsrfService(TEST_CSRF_SECRET, 60_000);
    const challenge = csrf.issueChallenge("preauth");
    expect(
      csrf.verifyToken({
        cookieNonce: challenge.nonce,
        headerToken: challenge.token,
        expectedScopeId: "preauth",
      }),
    ).toEqual({ valid: true });

    // Mismatched scope
    expect(
      csrf.verifyToken({
        cookieNonce: challenge.nonce,
        headerToken: challenge.token,
        expectedScopeId: "session-123",
      }).valid,
    ).toBe(false);

    // Mismatched cookie
    expect(
      csrf.verifyToken({
        cookieNonce: "different-nonce",
        headerToken: challenge.token,
        expectedScopeId: "preauth",
      }).valid,
    ).toBe(false);

    // Expired
    const expired = csrf.issueChallenge("preauth", -1000);
    expect(
      csrf.verifyToken({
        cookieNonce: expired.nonce,
        headerToken: expired.token,
        expectedScopeId: "preauth",
      }).valid,
    ).toBe(false);
  });

  it("evaluates RBAC and resource ownership fail-closed in PermissionEngine", () => {
    const engine = new PermissionEngine();
    const viewer: AuthenticatedUser = {
      userId: "u-viewer",
      sessionId: "s-1",
      name: "Viewer",
      email: "viewer@intentflow.demo",
      role: "VIEWER",
      permissions: ["workflows:read_own", "products:read"],
    };
    const admin: AuthenticatedUser = {
      userId: "u-admin",
      sessionId: "s-2",
      name: "Admin",
      email: "admin@intentflow.demo",
      role: "ADMIN",
      permissions: ["workflows:read_own", "workflows:read_all", "products:update_price"],
    };

    expect(engine.evaluatePermissions(undefined, ["products:read"]).allowed).toBe(false);
    expect(engine.evaluatePermissions(viewer, []).allowed).toBe(false);
    expect(engine.evaluatePermissions(viewer, ["not:a:real:perm"]).reasonCode).toBe(
      "UNKNOWN_PERMISSION",
    );
    expect(engine.evaluatePermissions(viewer, ["products:update_price"]).allowed).toBe(false);

    // IDOR ownership checks
    expect(
      engine.evaluateResourceAccess({
        actor: viewer,
        requiredOwnPermission: "workflows:read_own",
        requiredAllPermission: "workflows:read_all",
        resourceOwnerId: "u-viewer",
      }).allowed,
    ).toBe(true);
    expect(
      engine.evaluateResourceAccess({
        actor: viewer,
        requiredOwnPermission: "workflows:read_own",
        requiredAllPermission: "workflows:read_all",
        resourceOwnerId: "u-other",
      }).allowed,
    ).toBe(false);
    expect(
      engine.evaluateResourceAccess({
        actor: admin,
        requiredOwnPermission: "workflows:read_own",
        requiredAllPermission: "workflows:read_all",
        resourceOwnerId: "u-other",
      }).allowed,
    ).toBe(true);
  });

  it("enforces login/CSRF/HttpOnly cookies/RBAC/session revocation/replay rejection end-to-end", async () => {
    const { app, credentials, logChunks } = await setupFixtureApp();

    // 1. Unauthenticated /me fails + forged header cannot spoof identity
    const unauthMe = await request(app)
      .get("/api/v1/auth/me")
      .set("X-User-Role", "ADMIN")
      .set("X-User-Id", "11111111-1111-4111-8111-111111111111");
    expect(unauthMe.status).toBe(401);

    // 2. Login without CSRF fails 403 CSRF_INVALID
    const loginNoCsrf = await request(app)
      .post("/api/v1/auth/login")
      .set("Origin", "http://localhost:5173")
      .send({ email: "admin@intentflow.demo", password: credentials.adminPass });
    expect(loginNoCsrf.status).toBe(403);
    expect(loginNoCsrf.body.error.code).toBe("CSRF_INVALID");

    // 3. Bootstrap CSRF
    const agentAdmin = request.agent(app);
    const csrfRes = await agentAdmin.get("/api/v1/auth/csrf");
    expect(csrfRes.status).toBe(200);
    expect(csrfRes.headers["cache-control"]).toContain("no-store");
    const preauthCsrf = csrfRes.body.data.csrfToken as string;
    expect(preauthCsrf).toBeTruthy();

    // 4. Untrusted Origin fails 403 CORS_FORBIDDEN at CORS boundary, and untrusted Referer fails 403 ORIGIN_FORBIDDEN at CSRF boundary
    const badOriginRes = await agentAdmin
      .post("/api/v1/auth/login")
      .set("Origin", "https://evil.example")
      .set("X-CSRF-Token", preauthCsrf)
      .send({ email: "admin@intentflow.demo", password: credentials.adminPass });
    expect(badOriginRes.status).toBe(403);
    expect(badOriginRes.body.error.code).toBe("CORS_FORBIDDEN");

    const badRefererRes = await agentAdmin
      .post("/api/v1/auth/login")
      .set("Referer", "https://evil.example/phish")
      .set("X-CSRF-Token", preauthCsrf)
      .send({ email: "admin@intentflow.demo", password: credentials.adminPass });
    expect(badRefererRes.status).toBe(403);
    expect(badRefererRes.body.error.code).toBe("ORIGIN_FORBIDDEN");

    // 5. Wrong password & inactive user both return generic 401 INVALID_CREDENTIALS
    const badPassRes = await agentAdmin
      .post("/api/v1/auth/login")
      .set("Origin", "http://localhost:5173")
      .set("X-CSRF-Token", preauthCsrf)
      .send({ email: "admin@intentflow.demo", password: "WrongPassword999!" });
    expect(badPassRes.status).toBe(401);
    expect(badPassRes.body.error.code).toBe("INVALID_CREDENTIALS");

    const inactiveRes = await agentAdmin
      .post("/api/v1/auth/login")
      .set("Origin", "http://localhost:5173")
      .set("X-CSRF-Token", preauthCsrf)
      .send({ email: "inactive@intentflow.demo", password: credentials.inactivePass });
    expect(inactiveRes.status).toBe(401);
    expect(inactiveRes.body.error.code).toBe("INVALID_CREDENTIALS");

    // 6. Valid Admin login sets HttpOnly cookie & returns sanitized user DTO
    const loginAdminRes = await agentAdmin
      .post("/api/v1/auth/login")
      .set("Origin", "http://localhost:5173")
      .set("X-CSRF-Token", preauthCsrf)
      .send({ email: "ADMIN@intentflow.demo", password: credentials.adminPass });
    expect(loginAdminRes.status).toBe(200);
    expect(loginAdminRes.headers["cache-control"]).toContain("no-store");
    expect(loginAdminRes.body.data.user.role).toBe("ADMIN");
    expect(loginAdminRes.body.data.user.passwordHash).toBeUndefined();
    const setCookieHeader = (loginAdminRes.headers["set-cookie"] as string[] | undefined) ?? [];
    const authCookieHeader = setCookieHeader.find((c) => c.startsWith("intentflow_token="));
    expect(authCookieHeader).toBeTruthy();
    expect(authCookieHeader).toContain("HttpOnly");
    expect(authCookieHeader).toContain("SameSite=Lax");

    // Capture raw cookie for later replay attack verification
    const capturedAuthCookie = authCookieHeader!.split(";")[0]!;

    // 7. Old pre-auth CSRF token must be rejected after login (scope rotation)
    const oldCsrfAttempt = await agentAdmin
      .post("/api/v1/test/admin-price")
      .set("Origin", "http://localhost:5173")
      .set("X-CSRF-Token", preauthCsrf)
      .send({});
    expect(oldCsrfAttempt.status).toBe(403);
    expect(oldCsrfAttempt.body.error.code).toBe("CSRF_INVALID");

    // 8. Fetch session-bound CSRF token & verify Admin access succeeds
    const adminCsrf2 = (await agentAdmin.get("/api/v1/auth/csrf")).body.data.csrfToken as string;
    const adminPriceOk = await agentAdmin
      .post("/api/v1/test/admin-price")
      .set("Origin", "http://localhost:5173")
      .set("X-CSRF-Token", adminCsrf2)
      .send({});
    expect(adminPriceOk.status).toBe(200);

    // 9. Manager & Viewer RBAC matrix
    const agentManager = request.agent(app);
    const mgrPreCsrf = (await agentManager.get("/api/v1/auth/csrf")).body.data.csrfToken as string;
    await agentManager
      .post("/api/v1/auth/login")
      .set("Origin", "http://localhost:5173")
      .set("X-CSRF-Token", mgrPreCsrf)
      .send({ email: "manager@intentflow.demo", password: credentials.managerPass });
    const mgrCsrf = (await agentManager.get("/api/v1/auth/csrf")).body.data.csrfToken as string;
    expect((await agentManager.get("/api/v1/test/payments-read")).status).toBe(200);
    expect(
      (
        await agentManager
          .post("/api/v1/test/po-create")
          .set("Origin", "http://localhost:5173")
          .set("X-CSRF-Token", mgrCsrf)
          .send({})
      ).status,
    ).toBe(200);
    expect(
      (
        await agentManager
          .post("/api/v1/test/admin-price")
          .set("Origin", "http://localhost:5173")
          .set("X-CSRF-Token", mgrCsrf)
          .send({})
      ).status,
    ).toBe(403);

    const agentViewer = request.agent(app);
    const vwrPreCsrf = (await agentViewer.get("/api/v1/auth/csrf")).body.data.csrfToken as string;
    await agentViewer
      .post("/api/v1/auth/login")
      .set("Origin", "http://localhost:5173")
      .set("X-CSRF-Token", vwrPreCsrf)
      .send({ email: "viewer@intentflow.demo", password: credentials.viewerPass });
    const vwrCsrf = (await agentViewer.get("/api/v1/auth/csrf")).body.data.csrfToken as string;
    expect((await agentViewer.get("/api/v1/test/payments-read")).status).toBe(403);
    expect(
      (
        await agentViewer
          .post("/api/v1/test/po-create")
          .set("Origin", "http://localhost:5173")
          .set("X-CSRF-Token", vwrCsrf)
          .send({})
      ).status,
    ).toBe(403);
    expect(
      (
        await agentViewer
          .post("/api/v1/test/admin-price")
          .set("Origin", "http://localhost:5173")
          .set("X-CSRF-Token", vwrCsrf)
          .send({})
      ).status,
    ).toBe(403);

    // 10. Admin logout revokes session & prevents cookie replay
    const logoutRes = await agentAdmin
      .post("/api/v1/auth/logout")
      .set("Origin", "http://localhost:5173")
      .set("X-CSRF-Token", adminCsrf2);
    expect(logoutRes.status).toBe(200);
    expect(logoutRes.body.data.loggedOut).toBe(true);

    const replayMe = await request(app).get("/api/v1/auth/me").set("Cookie", [capturedAuthCookie]);
    expect(replayMe.status).toBe(401);
    expect(replayMe.body.error.code).toBe("SESSION_REVOKED");

    // 11. Assert zero secret/password leakage into logs
    const joinedLogs = logChunks.join("\n");
    expect(joinedLogs).not.toContain(credentials.adminPass);
    expect(joinedLogs).not.toContain(TEST_JWT_SECRET);
    expect(joinedLogs).not.toContain(TEST_CSRF_SECRET);
    expect(joinedLogs).not.toContain("WrongPassword999!");
  });

  it("rate limits excessive login attempts with HTTP 429 and Retry-After", async () => {
    const { app } = await setupFixtureApp({ authRateLimitMax: 3, authRateLimitWindowMs: 60_000 });
    const agent = request.agent(app);
    const csrf = (await agent.get("/api/v1/auth/csrf")).body.data.csrfToken as string;

    for (let i = 0; i < 3; i += 1) {
      const attempt = await agent
        .post("/api/v1/auth/login")
        .set("Origin", "http://localhost:5173")
        .set("X-CSRF-Token", csrf)
        .send({ email: "admin@intentflow.demo", password: "BadPassword123!" });
      expect(attempt.status).toBe(401);
    }

    const fourth = await agent
      .post("/api/v1/auth/login")
      .set("Origin", "http://localhost:5173")
      .set("X-CSRF-Token", csrf)
      .send({ email: "admin@intentflow.demo", password: "BadPassword123!" });
    expect(fourth.status).toBe(429);
    expect(fourth.body.error.code).toBe("RATE_LIMIT_EXCEEDED");
    expect(fourth.headers["retry-after"]).toBeTruthy();
  });
});
