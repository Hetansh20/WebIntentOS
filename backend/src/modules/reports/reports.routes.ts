import { listReportsQuerySchema, reportGenerateRequestSchema } from "@intentflow/shared";
import { Router, type NextFunction, type Request, type Response } from "express";
import { buildBusinessContext, sendApiSuccess } from "../../business/http-context.js";
import type { AuthRuntimeContext } from "../auth/auth.wiring.js";
import type { ReportsService } from "./reports.service.js";

export class ReportsController {
  constructor(private readonly service: ReportsService) {}

  list = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const ctx = buildBusinessContext(req);
      const query = listReportsQuerySchema.parse(req.query);
      const result = await this.service.listReports(ctx, query);
      sendApiSuccess(req, res, result);
    } catch (err) {
      next(err);
    }
  };

  generate = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const ctx = buildBusinessContext(req);
      const body = reportGenerateRequestSchema.parse(req.body);
      const report = await this.service.generateReport(ctx, body);
      sendApiSuccess(req, res, { report }, 201);
    } catch (err) {
      next(err);
    }
  };

  getById = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const ctx = buildBusinessContext(req);
      const report = await this.service.getReportById(ctx, String(req.params.id ?? ""));
      sendApiSuccess(req, res, { report });
    } catch (err) {
      next(err);
    }
  };

  download = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const ctx = buildBusinessContext(req);
      const payload = await this.service.downloadReportCsv(ctx, String(req.params.id ?? ""));
      res.setHeader("Content-Type", payload.mimeType);
      res.setHeader("Content-Disposition", `attachment; filename="${payload.fileName}"`);
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("X-Report-Sha256", payload.checksumSha256);
      res.status(200).send(payload.csvContent);
    } catch (err) {
      next(err);
    }
  };
}

export function createReportsRouter(
  controller: ReportsController,
  auth: AuthRuntimeContext,
): Router {
  const router = Router();
  router.get("/", auth.requireAuth, auth.requirePermission("reports:generate"), controller.list);
  router.post(
    "/generate",
    auth.requireAuth,
    auth.requireCsrf,
    auth.requirePermission("reports:generate"),
    controller.generate,
  );
  router.get(
    "/:id/download",
    auth.requireAuth,
    auth.requirePermission("reports:export"),
    controller.download,
  );
  router.get(
    "/:id",
    auth.requireAuth,
    auth.requirePermission("reports:generate"),
    controller.getById,
  );
  return router;
}
