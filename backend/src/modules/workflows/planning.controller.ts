import { planWorkflowRequestSchema } from "@intentflow/shared";
import type { NextFunction, Request, Response } from "express";
import { z } from "zod";
import { AppError } from "../../errors/app-error.js";
import type { PlanningService } from "./planning.service.js";

const workflowIdParamSchema = z
  .object({
    workflowId: z.string().uuid(),
  })
  .strict();

export class PlanningController {
  private readonly planningService: PlanningService;

  constructor(planningService: PlanningService) {
    this.planningService = planningService;
  }

  planWorkflow = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const paramParse = workflowIdParamSchema.safeParse(req.params);
      if (!paramParse.success) {
        throw new AppError(400, "VALIDATION_ERROR", "Invalid workflowId parameter.");
      }

      const bodyParse = planWorkflowRequestSchema.safeParse(req.body ?? {});
      if (!bodyParse.success) {
        throw new AppError(400, "VALIDATION_ERROR", "Invalid planning request payload.", {
          issues: bodyParse.error.issues,
        });
      }

      const actor = req.auth!;
      const controller = new AbortController();
      req.on("close", () => {
        if (!res.writableEnded) controller.abort();
      });

      const data = await this.planningService.planWorkflow({
        workflowId: paramParse.data.workflowId,
        actor,
        correlationId: req.correlationId,
        request: bodyParse.data,
        signal: controller.signal,
      });

      res.status(200).json({ ok: true, correlationId: req.correlationId, data });
    } catch (error) {
      next(error);
    }
  };
}
