import {
  listInventoryQuerySchema,
  lowStockQuerySchema,
  replenishmentPreviewRequestSchema,
} from "@intentflow/shared";
import { Router, type NextFunction, type Request, type Response } from "express";
import { buildBusinessContext, sendApiSuccess } from "../../business/http-context.js";
import type { AuthRuntimeContext } from "../auth/auth.wiring.js";
import type { InventoryService } from "./inventory.service.js";

export class InventoryController {
  constructor(private readonly service: InventoryService) {}

  list = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const ctx = buildBusinessContext(req);
      const query = listInventoryQuerySchema.parse(req.query);
      const result = await this.service.listInventory(ctx, query);
      sendApiSuccess(req, res, result);
    } catch (err) {
      next(err);
    }
  };

  lowStock = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const ctx = buildBusinessContext(req);
      const query = lowStockQuerySchema.parse(req.query);
      const result = await this.service.listLowStock(ctx, query);
      sendApiSuccess(req, res, result);
    } catch (err) {
      next(err);
    }
  };

  getByProductId = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const ctx = buildBusinessContext(req);
      const result = await this.service.getInventoryByProductId(
        ctx,
        String(req.params.productId ?? ""),
      );
      sendApiSuccess(req, res, { inventory: result });
    } catch (err) {
      next(err);
    }
  };

  previewReplenishment = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const ctx = buildBusinessContext(req);
      const body = replenishmentPreviewRequestSchema.parse(req.body);
      const result = await this.service.previewReplenishment(ctx, body);
      sendApiSuccess(req, res, result);
    } catch (err) {
      next(err);
    }
  };
}

export function createInventoryRouter(
  controller: InventoryController,
  auth: AuthRuntimeContext,
): Router {
  const router = Router();
  router.get("/", auth.requireAuth, auth.requirePermission("inventory:read"), controller.list);
  // Register /low-stock before /:productId
  router.get(
    "/low-stock",
    auth.requireAuth,
    auth.requirePermission("inventory:read"),
    controller.lowStock,
  );
  router.get(
    "/:productId",
    auth.requireAuth,
    auth.requirePermission("inventory:read"),
    controller.getByProductId,
  );
  router.post(
    "/replenishment/preview",
    auth.requireAuth,
    auth.requireCsrf,
    auth.requirePermission("inventory:read"),
    controller.previewReplenishment,
  );
  return router;
}
