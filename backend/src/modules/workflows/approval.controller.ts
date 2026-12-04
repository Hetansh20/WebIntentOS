import {
  approveWorkflowRequestSchema,
  rejectWorkflowRequestSchema,
  uuidSchema,
} from "@intentflow/shared";
import type { NextFunction, Request, Response } from "express";
import { AppError } from "../../errors/app-error.js";
import type { ApprovalService } from "./approval.service.js";

export class ApprovalController {
  private readonly approvalService: ApprovalService;

  constructor(approvalService: ApprovalService) {
    this.approvalService = approvalService;
  }

  listApprovals = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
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
      const data = await this.approvalService.listApprovals({
        workflowId: workflowId.data,
        actor: req.auth,
      });
      res.setHeader("Cache-Control", "no-store");
      res.status(200).json({ ok: true, correlationId: req.correlationId, data });
    } catch (err) {
      next(err);
    }
  };

  getApproval = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const workflowId = uuidSchema.safeParse(req.params.workflowId);
      const approvalId = uuidSchema.safeParse(req.params.approvalId);
      if (!workflowId.success || !approvalId.success) {
        throw new AppError(
          400,
          "VALIDATION_ERROR",
          "workflowId and approvalId must be valid UUIDs.",
        );
      }
      if (!req.auth) {
        throw new AppError(401, "AUTH_UNAUTHENTICATED", "Authentication required.");
      }
      const data = await this.approvalService.getApproval({
        workflowId: workflowId.data,
        approvalId: approvalId.data,
        actor: req.auth,
      });
      res.setHeader("Cache-Control", "no-store");
      res.status(200).json({ ok: true, correlationId: req.correlationId, data });
    } catch (err) {
      next(err);
    }
  };

  approveWorkflow = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const workflowId = uuidSchema.safeParse(req.params.workflowId);
      if (!workflowId.success) {
        throw new AppError(
          400,
          "VALIDATION_ERROR",
          "workflowId path parameter must be a valid UUID.",
        );
      }
      const parsedBody = approveWorkflowRequestSchema.safeParse(req.body);
      if (!parsedBody.success) {
        throw new AppError(
          400,
          "VALIDATION_ERROR",
          parsedBody.error.issues[0]?.message ?? "Invalid approval request.",
        );
      }
      if (!req.auth) {
        throw new AppError(401, "AUTH_UNAUTHENTICATED", "Authentication required.");
      }

      const abortController = new AbortController();
      const onClose = () => abortController.abort(new Error("CLIENT_DISCONNECTED"));
      res.on("close", onClose);

      try {
        const data = await this.approvalService.approveWorkflow({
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

  rejectWorkflow = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const workflowId = uuidSchema.safeParse(req.params.workflowId);
      if (!workflowId.success) {
        throw new AppError(
          400,
          "VALIDATION_ERROR",
          "workflowId path parameter must be a valid UUID.",
        );
      }
      const parsedBody = rejectWorkflowRequestSchema.safeParse(req.body);
      if (!parsedBody.success) {
        throw new AppError(
          400,
          "VALIDATION_ERROR",
          parsedBody.error.issues[0]?.message ?? "Invalid rejection request.",
        );
      }
      if (!req.auth) {
        throw new AppError(401, "AUTH_UNAUTHENTICATED", "Authentication required.");
      }

      const data = await this.approvalService.rejectWorkflow({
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
