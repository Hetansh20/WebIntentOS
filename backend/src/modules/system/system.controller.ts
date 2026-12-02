import type { Request, Response } from "express";
import type { ApiSuccessResponse, HealthData, ReadinessResponse } from "@intentflow/shared";
import type { SystemService } from "./system.service.js";

export class SystemController {
  private readonly systemService: SystemService;

  constructor(systemService: SystemService) {
    this.systemService = systemService;
  }

  getHealth = (req: Request, res: Response): void => {
    const payload: ApiSuccessResponse<HealthData> = {
      ok: true,
      correlationId: req.correlationId,
      data: this.systemService.getHealth(),
    };
    res.status(200).json(payload);
  };

  getReady = async (req: Request, res: Response): Promise<void> => {
    const result = await this.systemService.getReadiness();
    if (result.ready && result.data.status === "ready") {
      const payload: ReadinessResponse = {
        ok: true,
        correlationId: req.correlationId,
        data: result.data,
      };
      res.status(200).json(payload);
      return;
    }

    const payload: ReadinessResponse = {
      ok: false,
      correlationId: req.correlationId,
      data: {
        status: "not_ready",
        checks: {
          database: "unavailable",
        },
      },
      error: {
        code: "DATABASE_UNAVAILABLE",
        message: "PostgreSQL database dependency is currently unavailable.",
      },
    };
    res.status(503).json(payload);
  };
}
