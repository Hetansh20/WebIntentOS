import type { NextFunction, Request, Response } from "express";
import { AUTH_ERROR_CODES } from "@intentflow/shared";
import { AppError } from "../errors/app-error.js";
import { CSRF_COOKIE_NAME } from "../security/cookie.service.js";
import type { CsrfService } from "../security/csrf.service.js";
import type { AppLogger } from "../utils/logger.js";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export interface CsrfMiddlewareDeps {
  csrfService: CsrfService;
  allowedOrigins: readonly string[];
  logger: AppLogger;
}

function extractRefererOrigin(referer: string | undefined): string | null {
  if (!referer) return null;
  try {
    return new URL(referer).origin;
  } catch {
    return "INVALID_REFERER";
  }
}

export function createCsrfMiddleware(deps: CsrfMiddlewareDeps) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (SAFE_METHODS.has(req.method.toUpperCase())) {
      next();
      return;
    }

    const originHeader = req.get("origin");
    if (originHeader) {
      if (!deps.allowedOrigins.includes(originHeader)) {
        deps.logger.warn(
          {
            event: "security.origin_rejected",
            correlationId: req.correlationId,
            origin: originHeader,
            path: req.originalUrl,
          },
          "Mutating request rejected due to disallowed Origin header",
        );
        next(
          new AppError(403, AUTH_ERROR_CODES.ORIGIN_FORBIDDEN, "Request origin is not permitted."),
        );
        return;
      }
    } else {
      const refererOrigin = extractRefererOrigin(req.get("referer"));
      if (refererOrigin && !deps.allowedOrigins.includes(refererOrigin)) {
        deps.logger.warn(
          {
            event: "security.referer_rejected",
            correlationId: req.correlationId,
            path: req.originalUrl,
          },
          "Mutating request rejected due to disallowed Referer header",
        );
        next(
          new AppError(403, AUTH_ERROR_CODES.ORIGIN_FORBIDDEN, "Request origin is not permitted."),
        );
        return;
      }

      const fetchSite = req.get("sec-fetch-site");
      if (fetchSite && fetchSite.toLowerCase() === "cross-site") {
        deps.logger.warn(
          {
            event: "security.cross_site_rejected",
            correlationId: req.correlationId,
            path: req.originalUrl,
          },
          "Cross-site mutating request rejected",
        );
        next(
          new AppError(
            403,
            AUTH_ERROR_CODES.ORIGIN_FORBIDDEN,
            "Cross-site mutating requests are not permitted.",
          ),
        );
        return;
      }
    }

    const cookies = req.cookies as Record<string, unknown> | undefined;
    const rawCookieNonce = cookies?.[CSRF_COOKIE_NAME];
    const cookieNonce = typeof rawCookieNonce === "string" ? rawCookieNonce : undefined;
    const headerToken = req.get("x-csrf-token");
    const expectedScopeId = req.authSessionId ?? req.auth?.sessionId ?? "preauth";

    const verification = deps.csrfService.verifyToken({
      cookieNonce,
      headerToken,
      expectedScopeId,
    });

    if (!verification.valid) {
      deps.logger.warn(
        {
          event: "security.csrf_rejected",
          correlationId: req.correlationId,
          path: req.originalUrl,
          reason: verification.reason,
        },
        "CSRF validation failed",
      );
      next(
        new AppError(
          403,
          AUTH_ERROR_CODES.CSRF_INVALID,
          "Invalid or missing CSRF verification token.",
        ),
      );
      return;
    }

    next();
  };
}
