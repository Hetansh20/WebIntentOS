import { z } from "zod";
import { intentObjectiveTypeSchema, uuidSchema } from "@intentflow/shared";
import type { NextFunction, Request, Response } from "express";
import { AppError } from "../../errors/app-error.js";
import type { WorkflowHistoryService } from "./history.service.js";

const workflowStatusFilterSchema = z.enum([
  "CREATED",
  "INTERPRETING",
  "AWAITING_CLARIFICATION",
  "PLANNING",
  "VALIDATING",
  "AWAITING_APPROVAL",
  "EXECUTING",
  "VERIFYING",
  "RECOVERING",
  "COMPLETED",
  "FAILED",
  "BLOCKED",
  "CANCELLED",
]);

const listQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).max(10000).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    status: workflowStatusFilterSchema.optional(),
    intentType: intentObjectiveTypeSchema.optional(),
    ownerUserId: uuidSchema.optional(),
    from: z.string().trim().min(10).max(40).optional(),
    to: z.string().trim().min(10).max(40).optional(),
    search: z.string().trim().min(1).max(200).optional(),
  })
  .strict()
  .superRefine((val, ctx) => {
    const fromMs = val.from ? Date.parse(val.from) : null;
    const toMs = val.to ? Date.parse(val.to) : null;
    if (val.from && Number.isNaN(fromMs)) {
      ctx.addIssue({ code: "custom", path: ["from"], message: "Invalid from date." });
    }
    if (val.to && Number.isNaN(toMs)) {
      ctx.addIssue({ code: "custom", path: ["to"], message: "Invalid to date." });
    }
    if (
      fromMs !== null &&
      toMs !== null &&
      !Number.isNaN(fromMs) &&
      !Number.isNaN(toMs) &&
      fromMs > toMs
    ) {
      ctx.addIssue({ code: "custom", path: ["from"], message: "from must be <= to." });
    }
  });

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
