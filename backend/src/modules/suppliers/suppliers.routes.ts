import { listSuppliersQuerySchema } from "@intentflow/shared";
import { Router, type NextFunction, type Request, type Response } from "express";
import { buildBusinessContext, sendApiSuccess } from "../../business/http-context.js";
import type { AuthRuntimeContext } from "../auth/auth.wiring.js";
import type { SuppliersService } from "./suppliers.service.js";

export class SuppliersController {
  constructor(private readonly service: SuppliersService) {}

  list = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const ctx = buildBusinessContext(req);
      const query = listSuppliersQuerySchema.parse(req.query);
      const result = await this.service.listSuppliers(ctx, query);
      sendApiSuccess(req, res, result);
    } catch (err) {
      next(err);
    }
  };

  getById = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const ctx = buildBusinessContext(req);
      const result = await this.service.getSupplierById(ctx, String(req.params.id ?? ""));
      sendApiSuccess(req, res, { supplier: result });
    } catch (err) {
      next(err);
    }
  };
}

export function createSuppliersRouter(
  controller: SuppliersController,
  auth: AuthRuntimeContext,
): Router {
  const router = Router();
  router.get("/", auth.requireAuth, auth.requirePermission("suppliers:read"), controller.list);
  router.get(
    "/:id",
    auth.requireAuth,
    auth.requirePermission("suppliers:read"),
    controller.getById,
  );
  return router;
}
