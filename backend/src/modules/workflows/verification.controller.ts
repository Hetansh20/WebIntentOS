import { uuidSchema, verifyWorkflowRequestSchema } from "@intentflow/shared";
import type { NextFunction, Request, Response } from "express";
import { AppError } from "../../errors/app-error.js";
import type { VerificationService } from "./verification.service.js";

export class VerificationController {
  private readonly verificationService: VerificationService;

  constructor(verificationService: VerificationService) {
    this.verificationService = verificationService;
  }

  getVerification = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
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
      const data = await this.verificationService.getVerification({
        workflowId: workflowId.data,
        actor: req.auth,
      });
      res.setHeader("Cache-Control", "no-store");
      res.status(200).json({ ok: true, correlationId: req.correlationId, data });
    } catch (err) {
      next(err);
    }
  };

  verifyWorkflow = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const workflowId = uuidSchema.safeParse(req.params.workflowId);
      if (!workflowId.success) {
        throw new AppError(
          400,
          "VALIDATION_ERROR",
          "workflowId path parameter must be a valid UUID.",
        );
      }
      const parsedBody = verifyWorkflowRequestSchema.safeParse(req.body ?? {});
      if (!parsedBody.success) {
        throw new AppError(
          400,
          "VALIDATION_ERROR",
          parsedBody.error.issues[0]?.message ?? "Invalid verification request.",
        );
      }
      if (!req.auth) {
        throw new AppError(401, "AUTH_UNAUTHENTICATED", "Authentication required.");
      }

      const data = await this.verificationService.verifyWorkflow({
        workflowId: workflowId.data,
        actor: req.auth,
        correlationId: req.correlationId,
        request: parsedBody.data,
      });
      res.setHeader("Cache-Control", "no-store");
      res.status(200).json({ ok: true, correlationId: req.correlationId, data });
    } catch (err) {
      next(err);
    }
  };
}
