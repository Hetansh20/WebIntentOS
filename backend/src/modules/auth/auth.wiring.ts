import type { RequestHandler } from "express";
import type { PermissionCode } from "@intentflow/shared";
import type { AuthEnvConfig } from "../../config/env.js";
import { PermissionEngine } from "../../engines/permissions/permission.engine.js";
import { createAuthRateLimiter } from "../../middleware/auth-rate-limit.middleware.js";
import {
  createOptionalAuth,
  createOptionalLogoutAuth,
  createRequireAuth,
} from "../../middleware/authenticate.middleware.js";
import { createAuthorizeMiddleware } from "../../middleware/authorize.middleware.js";
import { createCsrfMiddleware } from "../../middleware/csrf.middleware.js";
import { CookieService } from "../../security/cookie.service.js";
import { CsrfService } from "../../security/csrf.service.js";
import { JwtService } from "../../security/jwt.service.js";
import { PasswordService } from "../../security/password.service.js";
import { SessionService, type SessionStore } from "../../security/session.service.js";
import type { AppLogger } from "../../utils/logger.js";
import { AuthController } from "./auth.controller.js";
import type { AuthUserRepository } from "./auth.repository.js";
import { createAuthRouter } from "./auth.routes.js";
import { AuthService } from "./auth.service.js";

export type AuthStore = AuthUserRepository & SessionStore;

export interface AuthRuntimeContext {
  authRouter: ReturnType<typeof createAuthRouter>;
  permissionEngine: PermissionEngine;
  sessionService: SessionService;
  jwtService: JwtService;
  csrfService: CsrfService;
  requireAuth: RequestHandler;
  requireCsrf: RequestHandler;
  requirePermission: (permission: PermissionCode) => RequestHandler;
  requireAllPermissions: (permissions: readonly PermissionCode[]) => RequestHandler;
  requireAnyPermission: (permissions: readonly PermissionCode[]) => RequestHandler;
}

export function buildAuthRuntime(params: {
  authConfig: AuthEnvConfig;
  authStore: AuthStore;
  allowedOrigins: readonly string[];
  logger: AppLogger;
}): AuthRuntimeContext {
  const { authConfig, authStore, allowedOrigins, logger } = params;

  const passwordService = new PasswordService(authConfig.bcryptRounds);
  const jwtService = new JwtService({
    secret: authConfig.jwtSecret,
    issuer: authConfig.jwtIssuer,
    audience: authConfig.jwtAudience,
    expiresInSeconds: authConfig.jwtExpiresInSeconds,
  });
  const cookieService = new CookieService({
    secure: authConfig.cookieSecure,
    sessionTtlSeconds: authConfig.sessionTtlSeconds,
  });
  const csrfService = new CsrfService(authConfig.csrfSecret);
  const sessionService = new SessionService(authStore, authConfig.sessionTtlSeconds);
  const permissionEngine = new PermissionEngine();

  const authService = new AuthService({
    userRepo: authStore,
    passwordService,
    jwtService,
    sessionService,
    csrfService,
    logger,
  });

  const authController = new AuthController(authService, cookieService);
  const requireAuth = createRequireAuth({ jwtService, sessionService, logger });
  const optionalAuth = createOptionalAuth({ jwtService, sessionService });
  const optionalLogoutAuth = createOptionalLogoutAuth({ jwtService });
  const requireCsrf = createCsrfMiddleware({ csrfService, allowedOrigins, logger });
  const loginRateLimit = createAuthRateLimiter({
    windowMs: authConfig.authRateLimitWindowMs,
    max: authConfig.authRateLimitMax,
  });

  const authorize = createAuthorizeMiddleware({ permissionEngine, logger });
  const authRouter = createAuthRouter(authController, {
    optionalAuth,
    optionalLogoutAuth,
    requireAuth,
    requireCsrf,
    loginRateLimit,
  });

  return {
    authRouter,
    permissionEngine,
    sessionService,
    jwtService,
    csrfService,
    requireAuth,
    requireCsrf,
    requirePermission: authorize.requirePermission,
    requireAllPermissions: authorize.requireAllPermissions,
    requireAnyPermission: authorize.requireAnyPermission,
  };
}
