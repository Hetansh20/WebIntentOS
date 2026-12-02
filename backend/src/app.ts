import cors from "cors";
import express, { type Express } from "express";
import rateLimit from "express-rate-limit";
import helmet from "helmet";
import { pinoHttp } from "pino-http";
import type { ApiErrorResponse } from "@intentflow/shared";
import { parseAllowedOrigins } from "./config/env.js";
import { checkDatabaseReadiness } from "./database/client.js";
import { createErrorMiddleware } from "./middleware/error.middleware.js";
import { notFoundMiddleware } from "./middleware/not-found.middleware.js";
import { requestIdMiddleware } from "./middleware/request-id.middleware.js";
import { SystemController } from "./modules/system/system.controller.js";
import { createSystemRouter } from "./modules/system/system.routes.js";
import { SystemService, type DatabaseReadinessProbe } from "./modules/system/system.service.js";
import { createLogger, type AppLogger } from "./utils/logger.js";

export interface CreateAppOptions {
  nodeEnv?: "development" | "test" | "production";
  appOrigin?: string;
  logger?: AppLogger;
  checkDatabaseReady?: DatabaseReadinessProbe;
  rateLimitMax?: number;
}

export function createApp(options: CreateAppOptions = {}): Express {
  const nodeEnv =
    options.nodeEnv ?? (process.env.NODE_ENV as CreateAppOptions["nodeEnv"]) ?? "development";
  const isProduction = nodeEnv === "production";
  const allowedOrigins = parseAllowedOrigins(
    options.appOrigin ?? process.env.APP_ORIGIN ?? "http://localhost:5173",
  );
  const logger = options.logger ?? createLogger(nodeEnv === "test" ? "silent" : undefined);
  const checkDatabaseReady = options.checkDatabaseReady ?? (() => checkDatabaseReadiness(2_000));

  const app = express();
  app.disable("x-powered-by");

  app.use(requestIdMiddleware);

  app.use(
    helmet({
      // Standard Helmet defaults enabled; CSP allows self for API/future docs compatibility
      contentSecurityPolicy: isProduction ? undefined : false,
    }),
  );

  app.use(
    cors({
      origin: (origin, callback) => {
        // Allow non-browser requests with no Origin header (curl, server-to-server, Vite proxy)
        if (!origin) {
          callback(null, true);
          return;
        }
        if (allowedOrigins.includes(origin)) {
          callback(null, true);
          return;
        }
        callback(new Error("CORS_ORIGIN_DENIED"));
      },
      credentials: true,
      methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
      allowedHeaders: ["Content-Type", "X-Correlation-Id", "X-CSRF-Token", "Idempotency-Key"],
      exposedHeaders: ["X-Correlation-Id"],
    }),
  );

  app.use(
    rateLimit({
      windowMs: 60_000,
      limit: options.rateLimitMax ?? 120,
      standardHeaders: "draft-8",
      legacyHeaders: false,
      handler: (req, res) => {
        const payload: ApiErrorResponse = {
          ok: false,
          correlationId: req.correlationId || "unknown",
          error: {
            code: "RATE_LIMIT_EXCEEDED",
            message: "Too many requests. Please try again shortly.",
          },
        };
        res.status(429).json(payload);
      },
    }),
  );

  app.use(
    pinoHttp({
      logger,
      genReqId: (req) => req.correlationId,
      customLogLevel: (_req, res, err) => {
        if (err || res.statusCode >= 500) return "error";
        if (res.statusCode >= 400) return "warn";
        return "info";
      },
      serializers: {
        req: (req) => ({
          method: req.method,
          url: req.url,
        }),
        res: (res) => ({
          statusCode: res.statusCode,
        }),
      },
    }),
  );

  app.use(express.json({ limit: "100kb" }));
  app.use(express.urlencoded({ extended: false, limit: "100kb" }));

  const systemService = new SystemService(checkDatabaseReady);
  const systemController = new SystemController(systemService);
  app.use(createSystemRouter(systemController));

  // Versioned /api/v1 base probe placeholder (business routes added in Phase 03/04)
  app.get("/api/v1/health", systemController.getHealth);
  app.get("/api/v1/ready", systemController.getReady);

  app.use(notFoundMiddleware);
  app.use(createErrorMiddleware(logger, isProduction));

  return app;
}
