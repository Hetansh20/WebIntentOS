import {
  listPurchaseOrdersQuerySchema,
  purchaseOrderConfirmRequestSchema,
  purchaseOrderPreviewRequestSchema,
} from "@intentflow/shared";
import { Router, type NextFunction, type Request, type Response } from "express";
import { buildBusinessContext, sendApiSuccess } from "../../business/http-context.js";
import type { AuthRuntimeContext } from "../auth/auth.wiring.js";
import type { PurchaseOrdersService } from "./purchase-orders.service.js";

export class PurchaseOrdersController {
  constructor(private readonly service: PurchaseOrdersService) {}

  list = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const ctx = buildBusinessContext(req);
      const query = listPurchaseOrdersQuerySchema.parse(req.query);
      const result = await this.service.listPurchaseOrders(ctx, query);
      sendApiSuccess(req, res, result);
    } catch (err) {
      next(err);
    }
  };

  getById = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const ctx = buildBusinessContext(req);
      const result = await this.service.getPurchaseOrderById(ctx, String(req.params.id ?? ""));
      sendApiSuccess(req, res, { purchaseOrder: result });
    } catch (err) {
      next(err);
    }
  };

  preview = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const ctx = buildBusinessContext(req);
      const body = purchaseOrderPreviewRequestSchema.parse(req.body ?? {});
      const result = await this.service.previewPurchaseOrderDrafts(ctx, body);
      sendApiSuccess(req, res, result);
    } catch (err) {
      next(err);
    }
  };

  confirm = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const ctx = buildBusinessContext(req);
      const body = purchaseOrderConfirmRequestSchema.parse(req.body);
      const result = await this.service.confirmPurchaseOrderDrafts(ctx, body);
      sendApiSuccess(req, res, result, result.idempotentReplay ? 200 : 201);
    } catch (err) {
      next(err);
    }
  };
}

export function createPurchaseOrdersRouter(
  controller: PurchaseOrdersController,
  auth: AuthRuntimeContext,
): Router {
  const router = Router();
  router.get(
    "/",
    auth.requireAuth,
    auth.requireAllPermissions(["purchase_orders:create", "suppliers:read"]),
    controller.list,
  );
  router.get(
    "/:id",
    auth.requireAuth,
    auth.requireAllPermissions(["purchase_orders:create", "suppliers:read"]),
    controller.getById,
  );
  router.post(
    "/preview",
    auth.requireAuth,
    auth.requireCsrf,
    auth.requireAllPermissions(["purchase_orders:create", "inventory:read", "suppliers:read"]),
    controller.preview,
  );
  router.post(
    "/confirm",
    auth.requireAuth,
    auth.requireCsrf,
    auth.requireAllPermissions(["purchase_orders:create", "inventory:read", "suppliers:read"]),
    controller.confirm,
  );
  return router;
}
