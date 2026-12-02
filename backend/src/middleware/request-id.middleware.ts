import { randomUUID } from "node:crypto";
import type { NextFunction, Request, Response } from "express";

const SAFE_CORRELATION_ID = /^[a-zA-Z0-9._-]{1,64}$/;

export function requestIdMiddleware(req: Request, res: Response, next: NextFunction): void {
  const incoming = req.header("x-correlation-id");
  const correlationId =
    typeof incoming === "string" && SAFE_CORRELATION_ID.test(incoming.trim())
      ? incoming.trim()
      : randomUUID();

  req.correlationId = correlationId;
  res.setHeader("X-Correlation-Id", correlationId);
  next();
}
