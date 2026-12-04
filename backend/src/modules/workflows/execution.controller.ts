import {
  idempotencyKeySchema,
  uuidSchema,
  workflowCancelRequestSchema,
  workflowExecuteRequestSchema,
} from "@intentflow/shared";
import type { NextFunction, Request, Response } from "express";
import { AppError } from "../../errors/app-error.js";
import type { ExecutionService } from "./execution.service.js";

export class ExecutionController {
  private readonly executionService: ExecutionService;

  constructor(executionService: ExecutionService) {
    this.executionService = executionService;
  }

  executeWorkflow = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const workflowIdParsed = uuidSchema.safeParse(req.params.workflowId);
      if (!workflowIdParsed.success) {
        throw new AppError(
          400,
          "VALIDATION_ERROR",
          "workflowId path parameter must be a valid UUID.",
        );
      }

      const parsedBody = workflowExecuteRequestSchema.safeParse(req.body ?? {});
      if (!parsedBody.success) {
        throw new AppError(
          400,
          "VALIDATION_ERROR",
          parsedBody.error.issues[0]?.message ?? "Invalid workflow execution request.",
        );
      }

      const headerIdem = req.header("Idempotency-Key");
      let idempotencyKey = parsedBody.data.idempotencyKey;
      if (headerIdem !== undefined) {
        const parsedHeader = idempotencyKeySchema.safeParse(headerIdem);
        if (!parsedHeader.success) {
          throw new AppError(
            400,
            "VALIDATION_ERROR",
            parsedHeader.error.issues[0]?.message ?? "Invalid Idempotency-Key header.",
          );
        }
        idempotencyKey = parsedHeader.data;
      }

      if (!req.auth) {
        throw new AppError(401, "AUTH_UNAUTHENTICATED", "Authentication required.");
      }

      const abortController = new AbortController();
      const onClose = () => abortController.abort(new Error("CLIENT_DISCONNECTED"));
      res.on("close", onClose);

      try {
        const result = await this.executionService.executeWorkflow({
          workflowId: workflowIdParsed.data,
          actor: req.auth,
          correlationId: req.correlationId,
          request: {
            ...parsedBody.data,
            ...(idempotencyKey ? { idempotencyKey } : {}),
          },
          signal: abortController.signal,
        });

        res.setHeader("Cache-Control", "no-store");
        res.status(200).json({
          ok: true,
          correlationId: req.correlationId,
          data: result,
        });
      } finally {
        res.off("close", onClose);
      }
    } catch (err) {
      next(err);
    }
  };

  cancelWorkflow = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const workflowIdParsed = uuidSchema.safeParse(req.params.workflowId);
      if (!workflowIdParsed.success) {
        throw new AppError(
          400,
          "VALIDATION_ERROR",
          "workflowId path parameter must be a valid UUID.",
        );
      }

      const parsedBody = workflowCancelRequestSchema.safeParse(req.body ?? {});
      if (!parsedBody.success) {
        throw new AppError(
          400,
          "VALIDATION_ERROR",
          parsedBody.error.issues[0]?.message ?? "Invalid workflow cancellation request.",
        );
      }

      if (!req.auth) {
        throw new AppError(401, "AUTH_UNAUTHENTICATED", "Authentication required.");
      }

      const result = await this.executionService.cancelWorkflow({
        workflowId: workflowIdParsed.data,
        actor: req.auth,
        correlationId: req.correlationId,
        request: parsedBody.data,
      });

      res.setHeader("Cache-Control", "no-store");
      res.status(200).json({
        ok: true,
        correlationId: req.correlationId,
        data: result,
      });
    } catch (err) {
      next(err);
    }
  };
}
