import { Router, type NextFunction, type Request, type Response } from "express";
import { buildBusinessContext, sendApiSuccess } from "../../business/http-context.js";
import type { AuthRuntimeContext } from "../auth/auth.wiring.js";
import type { DashboardService } from "./dashboard.service.js";

export class DashboardController {
  constructor(private readonly service: DashboardService) {}

  summary = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const ctx = buildBusinessContext(req);
      const result = await this.service.getDashboardSummary(ctx);
      sendApiSuccess(req, res, result);
    } catch (err) {
      next(err);
    }
  };
}

export function createDashboardRouter(
  controller: DashboardController,
  auth: AuthRuntimeContext,
): Router {
  const router = Router();
  router.get(
    "/summary",
    auth.requireAuth,
    auth.requirePermission("products:read"),
    controller.summary,
  );
  return router;
}
