import {
  salesCompareRequestSchema,
  salesSummaryQuerySchema,
  salesTopProductsQuerySchema,
  salesTrendsQuerySchema,
} from "@intentflow/shared";
import { Router, type NextFunction, type Request, type Response } from "express";
import { buildBusinessContext, sendApiSuccess } from "../../business/http-context.js";
import type { AuthRuntimeContext } from "../auth/auth.wiring.js";
import type { SalesService } from "./sales.service.js";

export class SalesController {
  constructor(private readonly service: SalesService) {}

  summary = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const ctx = buildBusinessContext(req);
      const query = salesSummaryQuerySchema.parse(req.query);
      const result = await this.service.getSalesSummary(ctx, query);
      sendApiSuccess(req, res, result);
    } catch (err) {
      next(err);
    }
  };

  trends = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const ctx = buildBusinessContext(req);
      const query = salesTrendsQuerySchema.parse(req.query);
      const result = await this.service.getSalesTrends(ctx, query);
      sendApiSuccess(req, res, result);
    } catch (err) {
      next(err);
    }
  };

  topProducts = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const ctx = buildBusinessContext(req);
      const query = salesTopProductsQuerySchema.parse(req.query);
      const result = await this.service.getTopProducts(ctx, query);
      sendApiSuccess(req, res, result);
    } catch (err) {
      next(err);
    }
  };

  compare = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const ctx = buildBusinessContext(req);
      const body = salesCompareRequestSchema.parse(req.body);
      const result = await this.service.compareSalesPeriods(ctx, body);
      sendApiSuccess(req, res, result);
    } catch (err) {
      next(err);
    }
  };
}

export function createSalesRouter(controller: SalesController, auth: AuthRuntimeContext): Router {
  const router = Router();
  router.get(
    "/summary",
    auth.requireAuth,
    auth.requirePermission("sales:read"),
    controller.summary,
  );
  router.get("/trends", auth.requireAuth, auth.requirePermission("sales:read"), controller.trends);
  router.get(
    "/top-products",
    auth.requireAuth,
    auth.requirePermission("sales:read"),
    controller.topProducts,
  );
  router.post(
    "/compare",
    auth.requireAuth,
    auth.requireCsrf,
    auth.requirePermission("sales:read"),
    controller.compare,
  );
  return router;
}
