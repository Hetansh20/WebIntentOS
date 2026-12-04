import { recoverWorkflowRequestSchema, uuidSchema } from "@intentflow/shared";
import type { NextFunction, Request, Response } from "express";
import { AppError } from "../../errors/app-error.js";
import type { RecoveryService } from "./recovery.service.js";

export class RecoveryController {
  private readonly recoveryService: RecoveryService;

  constructor(recoveryService: RecoveryService) {
    this.recoveryService = recoveryService;
  }

  getRecovery = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const workflowId = uuidSchema.safeParse(req.params.workflowId);
      if (!workflowId.success) {
        throw new AppError(
          400,
          "VALIDATION_ERROR",
          "workflowId path parameter must be a valid UUID.",
        );
      }
      if (!req.auth) {
        throw new AppError(401, "AUTH_UNAUTHENTICATED", "Authentication required.");
      }
      const data = await this.recoveryService.getRecoveryStatus({
        workflowId: workflowId.data,
        actor: req.auth,
      });
      res.setHeader("Cache-Control", "no-store");
      res.status(200).json({ ok: true, correlationId: req.correlationId, data });
    } catch (err) {
      next(err);
    }
  };

  recoverWorkflow = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const workflowId = uuidSchema.safeParse(req.params.workflowId);
      if (!workflowId.success) {
        throw new AppError(
          400,
          "VALIDATION_ERROR",
          "workflowId path parameter must be a valid UUID.",
        );
      }
      const parsedBody = recoverWorkflowRequestSchema.safeParse(req.body ?? {});
      if (!parsedBody.success) {
        throw new AppError(
          400,
          "VALIDATION_ERROR",
          parsedBody.error.issues[0]?.message ?? "Invalid recovery request.",
        );
      }
      if (!req.auth) {
        throw new AppError(401, "AUTH_UNAUTHENTICATED", "Authentication required.");
      }

      const abortController = new AbortController();
      const onClose = () => abortController.abort(new Error("CLIENT_DISCONNECTED"));
      res.on("close", onClose);

      try {
        const data = await this.recoveryService.recoverWorkflow({
          workflowId: workflowId.data,
          actor: req.auth,
          correlationId: req.correlationId,
          request: parsedBody.data,
          signal: abortController.signal,
        });
        res.setHeader("Cache-Control", "no-store");
        res.status(200).json({ ok: true, correlationId: req.correlationId, data });
      } finally {
        res.off("close", onClose);
      }
    } catch (err) {
      next(err);
    }
  };
}
