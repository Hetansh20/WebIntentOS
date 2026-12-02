import { listCategoriesQuerySchema } from "@intentflow/shared";
import { Router, type NextFunction, type Request, type Response } from "express";
import { buildBusinessContext, sendApiSuccess } from "../../business/http-context.js";
import type { AuthRuntimeContext } from "../auth/auth.wiring.js";
import type { CategoriesService } from "./categories.service.js";

export class CategoriesController {
  constructor(private readonly service: CategoriesService) {}

  list = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const ctx = buildBusinessContext(req);
      const query = listCategoriesQuerySchema.parse(req.query);
      const result = await this.service.listCategories(ctx, query);
      sendApiSuccess(req, res, result);
    } catch (err) {
      next(err);
    }
  };

  getById = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const ctx = buildBusinessContext(req);
      const result = await this.service.getCategoryById(ctx, String(req.params.id ?? ""));
      sendApiSuccess(req, res, { category: result });
    } catch (err) {
      next(err);
    }
  };
}

export function createCategoriesRouter(
  controller: CategoriesController,
  auth: AuthRuntimeContext,
): Router {
  const router = Router();
  router.get("/", auth.requireAuth, auth.requirePermission("products:read"), controller.list);
  router.get("/:id", auth.requireAuth, auth.requirePermission("products:read"), controller.getById);
  return router;
}
