import { z } from "zod";
import { uuidSchema } from "@intentflow/shared";
import type { NextFunction, Request, Response } from "express";
import { AppError } from "../../errors/app-error.js";
import type { WorkflowHistoryService } from "./history.service.js";

const listQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).max(10000).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    status: z.string().trim().min(1).max(40).optional(),
    intentType: z.string().trim().min(1).max(100).optional(),
    from: z.string().trim().min(10).max(40).optional(),
    to: z.string().trim().min(10).max(40).optional(),
    search: z.string().trim().min(1).max(200).optional(),
  })
  .strict();

export class WorkflowHistoryController {
  constructor(private readonly service: WorkflowHistoryService) {}

  list = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.auth) throw new AppError(401, "AUTH_UNAUTHENTICATED", "Authentication required.");
      const parsed = listQuerySchema.safeParse(req.query);
      if (!parsed.success)
        throw new AppError(400, "VALIDATION_ERROR", "Invalid workflow history filters.");
      const data = await this.service.list({ actor: req.auth, ...parsed.data });
      res.setHeader("Cache-Control", "no-store");
      res.status(200).json({ ok: true, correlationId: req.correlationId, data });
    } catch (err) {
      next(err);
    }
  };

  detail = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.auth) throw new AppError(401, "AUTH_UNAUTHENTICATED", "Authentication required.");
      const workflowId = uuidSchema.safeParse(req.params.workflowId);
      if (!workflowId.success) throw new AppError(400, "VALIDATION_ERROR", "Invalid workflow ID.");
      const data = await this.service.getDetail({ actor: req.auth, workflowId: workflowId.data });
      res.setHeader("Cache-Control", "no-store");
      res.status(200).json({ ok: true, correlationId: req.correlationId, data });
    } catch (err) {
      next(err);
    }
  };
}
