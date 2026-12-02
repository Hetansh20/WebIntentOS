import type { NextFunction, Request, RequestHandler, Response } from "express";
import { AUTH_ERROR_CODES, type PermissionCode } from "@intentflow/shared";
import type { PermissionEngine } from "../engines/permissions/permission.engine.js";
import { AppError } from "../errors/app-error.js";
import type { AppLogger } from "../utils/logger.js";

export interface AuthorizeMiddlewareDeps {
  permissionEngine: PermissionEngine;
  logger: AppLogger;
}

export function createAuthorizeMiddleware(deps: AuthorizeMiddlewareDeps) {
  const { permissionEngine, logger } = deps;

  function denyOrThrow(
    req: Request,
    next: NextFunction,
    decision: ReturnType<PermissionEngine["evaluatePermissions"]>,
  ): void {
    if (!req.auth || decision.reasonCode === "UNAUTHENTICATED") {
      next(new AppError(401, AUTH_ERROR_CODES.UNAUTHENTICATED, "Authentication is required."));
      return;
    }

    logger.warn(
      {
        event: "auth.permission_denied",
        correlationId: req.correlationId,
        userId: req.auth.userId,
        role: req.auth.role,
        path: req.originalUrl,
        method: req.method,
        requiredPermissions: decision.requiredPermissions,
        missingPermissions: decision.missingPermissions,
        reasonCode: decision.reasonCode,
      },
      "Authorization denied",
    );

    next(
      new AppError(
        403,
        AUTH_ERROR_CODES.PERMISSION_DENIED,
        "You do not have permission to perform this action.",
      ),
    );
  }

  function requireAllPermissions(permissions: readonly PermissionCode[]): RequestHandler {
    return (req: Request, _res: Response, next: NextFunction): void => {
      const decision = permissionEngine.evaluatePermissions(req.auth, permissions);
      if (!decision.allowed) {
        denyOrThrow(req, next, decision);
        return;
      }
      next();
    };
  }

  function requirePermission(permission: PermissionCode): RequestHandler {
    return requireAllPermissions([permission]);
  }

  function requireAnyPermission(permissions: readonly PermissionCode[]): RequestHandler {
    return (req: Request, _res: Response, next: NextFunction): void => {
      const decision = permissionEngine.evaluateAnyPermission(req.auth, permissions);
      if (!decision.allowed) {
        denyOrThrow(req, next, decision);
        return;
      }
      next();
    };
  }

  return {
    requirePermission,
    requireAllPermissions,
    requireAnyPermission,
  };
}
