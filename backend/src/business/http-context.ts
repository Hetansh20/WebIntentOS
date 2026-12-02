import { AUTH_ERROR_CODES, idempotencyKeySchema } from "@intentflow/shared";
import type { Request, Response } from "express";
import type { BusinessAuthorizationContext } from "./authorization-context.js";
import { AppError } from "../errors/app-error.js";

export function buildBusinessContext(req: Request): BusinessAuthorizationContext {
  if (!req.auth) {
    throw new AppError(401, AUTH_ERROR_CODES.UNAUTHENTICATED, "Authentication is required.");
  }

  const rawIdemp = req.get("idempotency-key");
  let idempotencyKey: string | undefined;
  if (rawIdemp !== undefined && rawIdemp.trim() !== "") {
    idempotencyKey = idempotencyKeySchema.parse(rawIdemp);
  }

  return {
    actor: req.auth,
    correlationId: req.correlationId || "unknown",
    ...(idempotencyKey ? { idempotencyKey } : {}),
  };
}

export function sendApiSuccess<TData>(
  req: Request,
  res: Response,
  data: TData,
  statusCode = 200,
): void {
  res.status(statusCode).json({
    ok: true,
    correlationId: req.correlationId || "unknown",
    data,
  });
}
