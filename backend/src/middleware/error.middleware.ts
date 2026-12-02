import type { NextFunction, Request, Response } from "express";
import { ZodError } from "zod";
import type { ApiErrorResponse } from "@intentflow/shared";
import { AppError } from "../errors/app-error.js";
import type { AppLogger } from "../utils/logger.js";

interface HttpLikeError extends Error {
  status?: number;
  statusCode?: number;
  type?: string;
}

export function createErrorMiddleware(logger: AppLogger, isProduction: boolean) {
  return (err: unknown, req: Request, res: Response, _next: NextFunction): void => {
    const correlationId = req.correlationId || "unknown";

    if (err instanceof AppError) {
      const payload: ApiErrorResponse = {
        ok: false,
        correlationId,
        error: {
          code: err.code,
          message: err.message,
          ...(err.details ? { details: err.details } : {}),
        },
      };
      if (err.statusCode >= 500) {
        logger.error(
          { correlationId, err: err.message, code: err.code },
          "Operational server error",
        );
      }
      res.status(err.statusCode).json(payload);
      return;
    }

    if (err instanceof ZodError) {
      const payload: ApiErrorResponse = {
        ok: false,
        correlationId,
        error: {
          code: "VALIDATION_ERROR",
          message: "Request validation failed.",
          details: {
            issues: err.issues.map((issue) => ({
              path: issue.path.join("."),
              message: issue.message,
            })),
          },
        },
      };
      res.status(400).json(payload);
      return;
    }

    const httpErr = err as HttpLikeError | undefined;
    if (httpErr && httpErr.type === "entity.parse.failed") {
      res.status(400).json({
        ok: false,
        correlationId,
        error: {
          code: "INVALID_JSON",
          message: "Malformed JSON request payload.",
        },
      } satisfies ApiErrorResponse);
      return;
    }

    if (httpErr && httpErr.type === "entity.too.large") {
      res.status(413).json({
        ok: false,
        correlationId,
        error: {
          code: "PAYLOAD_TOO_LARGE",
          message: "Request body exceeds the allowed size limit.",
        },
      } satisfies ApiErrorResponse);
      return;
    }

    if (httpErr && httpErr.message === "CORS_ORIGIN_DENIED") {
      res.status(403).json({
        ok: false,
        correlationId,
        error: {
          code: "CORS_FORBIDDEN",
          message: "Origin is not permitted by CORS policy.",
        },
      } satisfies ApiErrorResponse);
      return;
    }

    const safeErrorMessage = err instanceof Error ? err.message : "Unknown internal error";
    logger.error(
      {
        correlationId,
        errorName: err instanceof Error ? err.name : typeof err,
        errorMessage: isProduction ? "Internal server error" : safeErrorMessage,
      },
      "Unhandled exception",
    );

    res.status(500).json({
      ok: false,
      correlationId,
      error: {
        code: "INTERNAL_ERROR",
        message: "An unexpected internal error occurred.",
      },
    } satisfies ApiErrorResponse);
  };
}
