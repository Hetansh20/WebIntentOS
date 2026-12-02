import {
  compareProductsQuerySchema,
  listProductsQuerySchema,
  priceConfirmRequestSchema,
  pricePreviewRequestSchema,
} from "@intentflow/shared";
import { Router, type NextFunction, type Request, type Response } from "express";
import { buildBusinessContext, sendApiSuccess } from "../../business/http-context.js";
import type { AuthRuntimeContext } from "../auth/auth.wiring.js";
import type { ProductsService } from "./products.service.js";

export class ProductsController {
  constructor(private readonly service: ProductsService) {}

  list = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const ctx = buildBusinessContext(req);
      const query = listProductsQuerySchema.parse(req.query);
      const result = await this.service.listProducts(ctx, query);
      sendApiSuccess(req, res, result);
    } catch (err) {
      next(err);
    }
  };

  compare = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const ctx = buildBusinessContext(req);
      const query = compareProductsQuerySchema.parse(req.query);
      const result = await this.service.compareProducts(ctx, query.ids);
      sendApiSuccess(req, res, result);
    } catch (err) {
      next(err);
    }
  };

  getById = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const ctx = buildBusinessContext(req);
      const result = await this.service.getProductById(ctx, String(req.params.id ?? ""));
      sendApiSuccess(req, res, { product: result });
    } catch (err) {
      next(err);
    }
  };

  previewPrices = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const ctx = buildBusinessContext(req);
      const body = pricePreviewRequestSchema.parse(req.body);
      const result = await this.service.previewPriceAdjustment(ctx, body);
      sendApiSuccess(req, res, result);
    } catch (err) {
      next(err);
    }
  };

  confirmPrices = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const ctx = buildBusinessContext(req);
      const body = priceConfirmRequestSchema.parse(req.body);
      const result = await this.service.confirmPriceAdjustment(ctx, body);
      sendApiSuccess(req, res, result);
    } catch (err) {
      next(err);
    }
  };
}

export function createProductsRouter(
  controller: ProductsController,
  auth: AuthRuntimeContext,
): Router {
  const router = Router();
  router.get("/", auth.requireAuth, auth.requirePermission("products:read"), controller.list);
  // Register /compare strictly before /:id so Express never treats "compare" as a product UUID
  router.get(
    "/compare",
    auth.requireAuth,
    auth.requirePermission("products:read"),
    controller.compare,
  );
  router.get("/:id", auth.requireAuth, auth.requirePermission("products:read"), controller.getById);

  router.post(
    "/prices/preview",
    auth.requireAuth,
    auth.requireCsrf,
    auth.requireAllPermissions(["products:read", "products:update_price"]),
    controller.previewPrices,
  );
  router.post(
    "/prices/confirm",
    auth.requireAuth,
    auth.requireCsrf,
    auth.requireAllPermissions(["products:read", "products:update_price"]),
    controller.confirmPrices,
  );
  return router;
}
