import cookieParser from "cookie-parser";
import cors from "cors";
import express, { type Express, type Router } from "express";
import rateLimit from "express-rate-limit";
import helmet from "helmet";
import { pinoHttp } from "pino-http";
import swaggerUi from "swagger-ui-express";
import type { ApiErrorResponse } from "@intentflow/shared";
import {
  parseAiEnv,
  parseAllowedOrigins,
  parseFailureInjectionEnv,
  type AiEnvConfig,
  type AuthEnvConfig,
} from "./config/env.js";
import { ControlledFailureInjector } from "./engines/recovery/failure-injector.js";
import { checkDatabaseReadiness } from "./database/client.js";
import { createDatabaseExecutionContextResolver } from "./engines/action-registry/action-context.js";
import { createActionRegistry } from "./engines/action-registry/action-registry.factory.js";
import { IntentEngine } from "./engines/intent/intent.engine.js";
import type { IntentProvider } from "./engines/intent/providers/intent-provider.js";
import { createIntentProviderFromEnv } from "./engines/intent/providers/provider.factory.js";
import type { ReferenceClock } from "./engines/intent/reference-clock.js";
import type { PrismaClient } from "./generated/prisma/client.js";
import { createErrorMiddleware } from "./middleware/error.middleware.js";
import { notFoundMiddleware } from "./middleware/not-found.middleware.js";
import { requestIdMiddleware } from "./middleware/request-id.middleware.js";
import {
  buildAuthRuntime,
  type AuthRuntimeContext,
  type AuthStore,
} from "./modules/auth/auth.wiring.js";
import { buildBusinessServices, createBusinessApiRouter } from "./modules/business.wiring.js";
import { IntentsController } from "./modules/intents/intents.controller.js";
import { createIntentsRouter } from "./modules/intents/intents.routes.js";
import { IntentsService } from "./modules/intents/intents.service.js";
import { createPlannerEngine } from "./engines/planner/planner.factory.js";
import { ApprovalController } from "./modules/workflows/approval.controller.js";
import { ApprovalService } from "./modules/workflows/approval.service.js";
import { ClarificationController } from "./modules/workflows/clarification.controller.js";
import { ClarificationService } from "./modules/workflows/clarification.service.js";
import { ExecutionController } from "./modules/workflows/execution.controller.js";
import { ExecutionService } from "./modules/workflows/execution.service.js";
import { PlanningController } from "./modules/workflows/planning.controller.js";
import { createWorkflowsRouter } from "./modules/workflows/planning.routes.js";
import { PlanningService } from "./modules/workflows/planning.service.js";
import { RecoveryController } from "./modules/workflows/recovery.controller.js";
import { RecoveryService } from "./modules/workflows/recovery.service.js";
import { VerificationController } from "./modules/workflows/verification.controller.js";
import { VerificationService } from "./modules/workflows/verification.service.js";
import { AuditController } from "./modules/audit/audit.controller.js";
import { AuditService } from "./modules/audit/audit.service.js";
import { createAuditRouter } from "./modules/audit/audit.routes.js";
import { WorkflowHistoryController } from "./modules/workflows/history.controller.js";
import { WorkflowHistoryService } from "./modules/workflows/history.service.js";
import { createHistoryRoutes } from "./modules/workflows/history.routes.js";
import { WorkflowEventsController } from "./modules/workflows/workflow-events.controller.js";
import { WorkflowEventsService } from "./modules/workflows/workflow-events.service.js";
import { SavedObjectivesController } from "./modules/saved-objectives/saved-objectives.controller.js";
import { SavedObjectivesService } from "./modules/saved-objectives/saved-objectives.service.js";
import { createSavedObjectivesRouter } from "./modules/saved-objectives/saved-objectives.routes.js";
import { BenchmarksController } from "./modules/benchmarks/benchmarks.controller.js";
import { BenchmarksService } from "./modules/benchmarks/benchmarks.service.js";
import { createBenchmarksRouter } from "./modules/benchmarks/benchmarks.routes.js";
import { SystemController } from "./modules/system/system.controller.js";
import { createSystemRouter } from "./modules/system/system.routes.js";
import { SystemService, type DatabaseReadinessProbe } from "./modules/system/system.service.js";
import { buildOpenApiSpec } from "./openapi/openapi.spec.js";
import { createLogger, type AppLogger } from "./utils/logger.js";

export interface AuthAppOptions {
  authConfig: AuthEnvConfig;
  authStore: AuthStore;
  /** Test-only hook for mounting temporary RBAC/CSRF probe routes in automated test suites. */
  mountTestRoutes?: (app: Router, authContext: AuthRuntimeContext) => void;
}

export interface IntentAppOptions {
  aiConfig?: AiEnvConfig;
  intentProvider?: IntentProvider;
  referenceClock?: ReferenceClock;
}

export interface CreateAppOptions {
  nodeEnv?: "development" | "test" | "production";
  appOrigin?: string;
  logger?: AppLogger;
  checkDatabaseReady?: DatabaseReadinessProbe;
  rateLimitMax?: number;
  prisma?: PrismaClient;
  enableApiDocs?: boolean;
  auth?: AuthAppOptions;
  intent?: IntentAppOptions;
  failureInjectionEnabled?: boolean;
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
  const enableApiDocs = options.enableApiDocs ?? !isProduction;

  const app = express();
  app.disable("x-powered-by");
  if (isProduction) {
    app.set("trust proxy", 1);
  }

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
      redact: [
        "req.headers.cookie",
        "req.headers.authorization",
        "req.headers['x-csrf-token']",
        "res.headers['set-cookie']",
      ],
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

  app.use(cookieParser());
  app.use(express.json({ limit: "100kb" }));
  app.use(express.urlencoded({ extended: false, limit: "100kb" }));

  const systemService = new SystemService(checkDatabaseReady);
  const systemController = new SystemController(systemService);
  app.use(createSystemRouter(systemController));

  app.get("/api/v1/health", systemController.getHealth);
  app.get("/api/v1/ready", systemController.getReady);

  if (enableApiDocs) {
    const openApiDocument = buildOpenApiSpec();
    app.get("/api-docs/openapi.json", (_req, res) => {
      res.setHeader("Cache-Control", "no-store");
      res.status(200).json(openApiDocument);
    });
    app.use("/api-docs", swaggerUi.serve, swaggerUi.setup(openApiDocument));
  }

  if (options.auth) {
    const authRuntime = buildAuthRuntime({
      authConfig: options.auth.authConfig,
      authStore: options.auth.authStore,
      allowedOrigins,
      logger,
    });
    app.use("/api/v1/auth", authRuntime.authRouter);

    if (options.prisma) {
      const businessServices = buildBusinessServices(options.prisma, authRuntime);
      app.use("/api/v1", createBusinessApiRouter(businessServices, authRuntime));

      const aiConfig = options.intent?.aiConfig ?? parseAiEnv(process.env);
      const executionContextResolver = createDatabaseExecutionContextResolver(options.prisma);
      const actionRegistry = createActionRegistry(businessServices, authRuntime.permissionEngine, {
        prisma: options.prisma,
        executionContextResolver,
      });
      const intentProvider =
        options.intent?.intentProvider ?? createIntentProviderFromEnv(aiConfig);
      const intentEngine = new IntentEngine({
        registry: actionRegistry,
        permissionEngine: authRuntime.permissionEngine,
        executionContextResolver,
        services: businessServices,
        provider: intentProvider,
        aiConfig,
        clock: options.intent?.referenceClock,
      });
      const intentsService = new IntentsService(options.prisma, intentEngine, logger);
      app.use(
        "/api/v1/intents",
        createIntentsRouter(new IntentsController(intentsService), authRuntime, aiConfig),
      );

      const plannerEngine = createPlannerEngine({
        registry: actionRegistry,
        permissionEngine: authRuntime.permissionEngine,
        executionContextResolver,
      });
      const planningService = new PlanningService(options.prisma, plannerEngine, logger);
      const failureInjectionConfig =
        options.failureInjectionEnabled !== undefined
          ? parseFailureInjectionEnv({
              NODE_ENV: nodeEnv,
              DEMO_FAILURE_INJECTION_ENABLED: options.failureInjectionEnabled ? "true" : "false",
            })
          : parseFailureInjectionEnv(process.env);
      const failureInjector = new ControlledFailureInjector(failureInjectionConfig);

      const executionService = new ExecutionService({
        prisma: options.prisma,
        registry: actionRegistry,
        permissionEngine: authRuntime.permissionEngine,
        logger,
        failureInjector,
      });
      const approvalService = new ApprovalService({
        prisma: options.prisma,
        registry: actionRegistry,
        permissionEngine: authRuntime.permissionEngine,
        executionService,
      });
      const clarificationService = new ClarificationService({
        prisma: options.prisma,
        permissionEngine: authRuntime.permissionEngine,
        planningService,
      });
      const recoveryService = new RecoveryService({
        prisma: options.prisma,
        registry: actionRegistry,
        permissionEngine: authRuntime.permissionEngine,
        executionService,
      });
      const verificationService = new VerificationService({
        prisma: options.prisma,
        permissionEngine: authRuntime.permissionEngine,
        registry: actionRegistry,
      });
      const historyService = new WorkflowHistoryService(
        options.prisma,
        authRuntime.permissionEngine,
      );
      app.use(
        "/api/v1/workflows",
        createHistoryRoutes(new WorkflowHistoryController(historyService), authRuntime),
      );
      const auditService = new AuditService(options.prisma, authRuntime.permissionEngine);
      app.use(
        "/api/v1/audit-logs",
        createAuditRouter(new AuditController(auditService), authRuntime),
      );
      const savedObjectivesService = new SavedObjectivesService(
        options.prisma,
        authRuntime.permissionEngine,
      );
      app.use(
        "/api/v1/saved-objectives",
        createSavedObjectivesRouter(
          new SavedObjectivesController(savedObjectivesService),
          authRuntime,
        ),
      );
      const benchmarksService = new BenchmarksService(authRuntime.permissionEngine);
      app.use(
        "/api/v1/benchmarks",
        createBenchmarksRouter(new BenchmarksController(benchmarksService), authRuntime),
      );
      const eventsService = new WorkflowEventsService(options.prisma, authRuntime.permissionEngine);
      const eventsController = new WorkflowEventsController(eventsService);
      app.use(
        "/api/v1/workflows",
        createWorkflowsRouter(
          new PlanningController(planningService),
          authRuntime,
          new ExecutionController(executionService),
          new ApprovalController(approvalService),
          new ClarificationController(clarificationService),
          new RecoveryController(recoveryService),
          new VerificationController(verificationService),
          eventsController,
        ),
      );
    }

    if (options.auth.mountTestRoutes && nodeEnv === "test") {
      options.auth.mountTestRoutes(app, authRuntime);
    }
  }

  app.use(notFoundMiddleware);
  app.use(createErrorMiddleware(logger, isProduction));

  return app;
}
