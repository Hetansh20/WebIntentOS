import type { ApiErrorResponse } from "@intentflow/shared";
import express, { Router } from "express";
import rateLimit from "express-rate-limit";
import type { AiEnvConfig } from "../../config/env.js";
import type { AuthRuntimeContext } from "../auth/auth.wiring.js";
import type { IntentsController } from "./intents.controller.js";

export function createIntentsRouter(
  controller: IntentsController,
  auth: AuthRuntimeContext,
  aiConfig: AiEnvConfig,
): Router {
  const router = Router();

  const aiRateLimiter = rateLimit({
    windowMs: aiConfig.aiRateLimitWindowMs,
    limit: aiConfig.aiRateLimitMax,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    keyGenerator: (req) => req.auth?.userId ?? "unauthenticated",
    validate: { keyGeneratorIpFallback: false },
    handler: (req, res) => {
      const payload: ApiErrorResponse = {
        ok: false,
        correlationId: req.correlationId || "unknown",
        error: {
          code: "AI_RATE_LIMITED",
          message: "AI intent interpretation rate limit exceeded. Please try again shortly.",
        },
      };
      res.status(429).json(payload);
    },
  });

  router.post(
    "/",
    express.json({ limit: "16kb" }),
    auth.requireAuth,
    auth.requirePermission("workflows:create"),
    auth.requireCsrf,
    aiRateLimiter,
    controller.interpret,
  );

  return router;
}
