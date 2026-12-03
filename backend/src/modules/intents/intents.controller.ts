import { interpretIntentRequestSchema, type ApiSuccessResponse } from "@intentflow/shared";
import type { NextFunction, Request, Response } from "express";
import { buildBusinessContext } from "../../business/http-context.js";
import type { IntentsService } from "./intents.service.js";

export class IntentsController {
  private readonly service: IntentsService;

  constructor(service: IntentsService) {
    this.service = service;
  }

  interpret = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const input = interpretIntentRequestSchema.parse(req.body);
      const bCtx = buildBusinessContext(req);
      const actor = bCtx.actor;
      const idempotencyKey = bCtx.idempotencyKey;

      const controller = new AbortController();
      res.on("close", () => {
        if (!res.writableFinished) {
          controller.abort();
        }
      });

      const result = await this.service.interpretAndPersist({
        actor,
        correlationId: req.correlationId,
        request: input,
        idempotencyKey,
        signal: controller.signal,
      });

      const envelope: ApiSuccessResponse<typeof result> = {
        ok: true,
        correlationId: req.correlationId,
        data: result,
      };
      res.setHeader("Cache-Control", "no-store");
      res.status(200).json(envelope);
    } catch (err) {
      next(err);
    }
  };
}
