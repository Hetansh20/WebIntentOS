import type { NextFunction, Request, Response } from "express";
import { AppError } from "../../errors/app-error.js";
import type { BenchmarksService } from "./benchmarks.service.js";

export class BenchmarksController {
  constructor(private readonly service: BenchmarksService) {}

  getLatest = (req: Request, res: Response, next: NextFunction): void => {
    try {
      if (!req.auth) throw new AppError(401, "AUTH_UNAUTHENTICATED", "Authentication required.");
      const data = this.service.getLatestReport(req.auth);
      res.status(200).json({ ok: true, correlationId: req.correlationId, data });
    } catch (err) {
      next(err);
    }
  };

  exportReport = (req: Request, res: Response, next: NextFunction): void => {
    try {
      if (!req.auth) throw new AppError(401, "AUTH_UNAUTHENTICATED", "Authentication required.");
      const format = req.query.format === "csv" ? "csv" : "json";
      if (format === "csv") {
        const csv = this.service.exportCsv(req.auth);
        res.setHeader("Content-Type", "text/csv; charset=utf-8");
        res.setHeader("Content-Disposition", 'attachment; filename="intentflow-benchmarks.csv"');
        res.status(200).send(csv);
        return;
      }
      const data = this.service.getLatestReport(req.auth);
      if (!data.available || !data.report) {
        throw new AppError(404, "NOT_FOUND", "No verified benchmark report is available.");
      }
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.setHeader("Content-Disposition", 'attachment; filename="intentflow-benchmarks.json"');
      res.status(200).send(JSON.stringify(data.report, null, 2));
    } catch (err) {
      next(err);
    }
  };
}
