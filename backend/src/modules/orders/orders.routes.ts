import { listOrdersQuerySchema } from "@intentflow/shared";
import { Router, type NextFunction, type Request, type Response } from "express";
import { buildBusinessContext, sendApiSuccess } from "../../business/http-context.js";
import type { AuthRuntimeContext } from "../auth/auth.wiring.js";
import type { OrdersService } from "./orders.service.js";

export class OrdersController {
  constructor(private readonly service: OrdersService) {}

  list = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const ctx = buildBusinessContext(req);
      const query = listOrdersQuerySchema.parse(req.query);
      const result = await this.service.listOrders(ctx, query);
      sendApiSuccess(req, res, result);
    } catch (err) {
      next(err);
    }
  };

  getById = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const ctx = buildBusinessContext(req);
      const result = await this.service.getOrderById(ctx, String(req.params.id ?? ""));
      sendApiSuccess(req, res, { order: result });
    } catch (err) {
      next(err);
    }
  };
}

export function createOrdersRouter(controller: OrdersController, auth: AuthRuntimeContext): Router {
  const router = Router();
  router.get("/", auth.requireAuth, auth.requirePermission("orders:read"), controller.list);
  router.get("/:id", auth.requireAuth, auth.requirePermission("orders:read"), controller.getById);
  return router;
}
