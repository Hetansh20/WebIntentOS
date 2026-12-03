import type { NextFunction, Request, Response } from "express";
import { AUTH_ERROR_CODES } from "@intentflow/shared";
import { AppError } from "../errors/app-error.js";
import { AUTH_COOKIE_NAME } from "../security/cookie.service.js";
import type { JwtService } from "../security/jwt.service.js";
import type { SessionService } from "../security/session.service.js";
import type { AppLogger } from "../utils/logger.js";

export interface AuthMiddlewareDeps {
  jwtService: JwtService;
  sessionService: SessionService;
  logger: AppLogger;
}

function readAuthCookie(req: Request): string | undefined {
  const cookies = req.cookies as Record<string, unknown> | undefined;
  const raw = cookies?.[AUTH_COOKIE_NAME];
  return typeof raw === "string" && raw.length > 0 ? raw : undefined;
}

export function createRequireAuth(deps: AuthMiddlewareDeps) {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    const token = readAuthCookie(req);
    if (!token) {
      next(new AppError(401, AUTH_ERROR_CODES.UNAUTHENTICATED, "Authentication is required."));
      return;
    }

    try {
      const claims = await deps.jwtService.verifyAccessToken(token);
      const result = await deps.sessionService.validateSessionDetailed(
        claims.sessionId,
        claims.userId,
        claims.sessionVersion,
      );

      if (!result.valid) {
        deps.logger.warn(
          {
            event: "auth.session_rejected",
            correlationId: req.correlationId,
            sessionId: claims.sessionId,
            reason: result.reason,
          },
          "Session rejected during authentication",
        );

        if (result.reason === "REVOKED") {
          next(new AppError(401, AUTH_ERROR_CODES.SESSION_REVOKED, "Session has been revoked."));
          return;
        }
        if (result.reason === "EXPIRED") {
          next(new AppError(401, AUTH_ERROR_CODES.SESSION_EXPIRED, "Session has expired."));
          return;
        }
        if (result.reason === "INACTIVE") {
          next(new AppError(401, AUTH_ERROR_CODES.ACCOUNT_INACTIVE, "Account is inactive."));
          return;
        }
        next(new AppError(401, AUTH_ERROR_CODES.UNAUTHENTICATED, "Session is invalid."));
        return;
      }

      req.authSessionId = result.session.id;
      req.auth = {
        userId: result.user.id,
        sessionId: result.session.id,
        sessionVersion: result.session.sessionVersion,
        name: result.user.name,
        email: result.user.email,
        role: result.user.role,
        permissions: result.user.permissions,
      };
      next();
    } catch (err) {
      next(err);
    }
  };
}

/**
 * Best-effort authentication resolver used on endpoints that operate in both
 * pre-auth and authenticated contexts (e.g., CSRF bootstrap). Never throws on invalid cookies.
 */
export function createOptionalAuth(
  deps: Pick<AuthMiddlewareDeps, "jwtService" | "sessionService">,
) {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    const token = readAuthCookie(req);
    if (!token) {
      next();
      return;
    }

    try {
      const claims = await deps.jwtService.verifyAccessToken(token);
      const result = await deps.sessionService.validateSessionDetailed(
        claims.sessionId,
        claims.userId,
        claims.sessionVersion,
      );
      if (result.valid) {
        req.authSessionId = result.session.id;
        req.auth = {
          userId: result.user.id,
          sessionId: result.session.id,
          name: result.user.name,
          email: result.user.email,
          role: result.user.role,
          permissions: result.user.permissions,
        };
      }
    } catch {
      // Ignore expired/invalid cookies on optional auth endpoints
    }
    next();
  };
}

/**
 * Extracts verified session identity even if the JWT expired so logout can revoke the session
 * and bind CSRF checks to the session identifier.
 */
export function createOptionalLogoutAuth(deps: Pick<AuthMiddlewareDeps, "jwtService">) {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    const token = readAuthCookie(req);
    if (!token) {
      next();
      return;
    }

    try {
      const claims = await deps.jwtService.verifyAccessToken(token, {
        allowExpiredForLogout: true,
      });
      req.authSessionId = claims.sessionId;
    } catch {
      // Malformed or untrusted token: proceed without a trusted sessionId
    }
    next();
  };
}
