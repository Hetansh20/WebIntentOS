import { z } from "zod";
import type { NextFunction, Request, Response } from "express";
import { AppError } from "../../errors/app-error.js";
import { uuidSchema } from "@intentflow/shared";
import type { AuditService } from "./audit.service.js";

const listQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).max(10000).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    workflowId: uuidSchema.optional(),
    actorUserId: uuidSchema.optional(),
    eventType: z.string().trim().min(1).max(100).optional(),
    outcome: z.enum(["INFO", "ALLOWED", "DENIED", "SUCCEEDED", "FAILED", "VERIFIED"]).optional(),
    from: z.string().trim().min(10).max(40).optional(),
    to: z.string().trim().min(10).max(40).optional(),
    correlationId: z.string().trim().min(1).max(128).optional(),
  })
  .strict();

export class AuditController {
  constructor(private readonly service: AuditService) {}

  list = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.auth) throw new AppError(401, "AUTH_UNAUTHENTICATED", "Authentication required.");
      const parsed = listQuerySchema.safeParse(req.query);
      if (!parsed.success) throw new AppError(400, "VALIDATION_ERROR", "Invalid audit filters.");
      const data = await this.service.list({ actor: req.auth, ...parsed.data });
      res.setHeader("Cache-Control", "no-store");
      res.status(200).json({ ok: true, correlationId: req.correlationId, data });
    } catch (err) {
      next(err);
    }
  };

  getById = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.auth) throw new AppError(401, "AUTH_UNAUTHENTICATED", "Authentication required.");
      const auditId = uuidSchema.safeParse(req.params.auditId);
      if (!auditId.success) throw new AppError(400, "VALIDATION_ERROR", "Invalid audit ID.");
      const data = await this.service.getById({ actor: req.auth, auditId: auditId.data });
      res.setHeader("Cache-Control", "no-store");
      res.status(200).json({ ok: true, correlationId: req.correlationId, data });
    } catch (err) {
      next(err);
    }
  };
}
