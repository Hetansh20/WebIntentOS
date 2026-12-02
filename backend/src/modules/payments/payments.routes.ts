import { listPaymentsQuerySchema, paymentFailureAnalysisRequestSchema } from "@intentflow/shared";
import { Router, type NextFunction, type Request, type Response } from "express";
import { buildBusinessContext, sendApiSuccess } from "../../business/http-context.js";
import type { AuthRuntimeContext } from "../auth/auth.wiring.js";
import type { PaymentsService } from "./payments.service.js";

export class PaymentsController {
  constructor(private readonly service: PaymentsService) {}

  list = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const ctx = buildBusinessContext(req);
      const query = listPaymentsQuerySchema.parse(req.query);
      const result = await this.service.listPayments(ctx, query);
      sendApiSuccess(req, res, result);
    } catch (err) {
      next(err);
    }
  };

  getById = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const ctx = buildBusinessContext(req);
      const result = await this.service.getPaymentById(ctx, String(req.params.id ?? ""));
      sendApiSuccess(req, res, { payment: result });
    } catch (err) {
      next(err);
    }
  };

  analyzeFailures = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const ctx = buildBusinessContext(req);
      const body = paymentFailureAnalysisRequestSchema.parse(req.body ?? {});
      const result = await this.service.analyzePaymentFailures(ctx, body);
      sendApiSuccess(req, res, result);
    } catch (err) {
      next(err);
    }
  };
}

export function createPaymentsRouter(
  controller: PaymentsController,
  auth: AuthRuntimeContext,
): Router {
  const router = Router();
  router.get("/", auth.requireAuth, auth.requirePermission("payments:read"), controller.list);
  router.post(
    "/analyze-failures",
    auth.requireAuth,
    auth.requireCsrf,
    auth.requirePermission("payments:read"),
    controller.analyzeFailures,
  );
  router.get("/:id", auth.requireAuth, auth.requirePermission("payments:read"), controller.getById);
  return router;
}
