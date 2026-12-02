import rateLimit from "express-rate-limit";
import { AUTH_ERROR_CODES, type ApiErrorResponse } from "@intentflow/shared";

export interface AuthRateLimitOptions {
  windowMs: number;
  max: number;
}

export function createAuthRateLimiter(options: AuthRateLimitOptions) {
  return rateLimit({
    windowMs: options.windowMs,
    limit: options.max,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    handler: (req, res) => {
      const retryAfterSeconds = Math.max(1, Math.ceil(options.windowMs / 1000));
      res.setHeader("Retry-After", String(retryAfterSeconds));
      const payload: ApiErrorResponse = {
        ok: false,
        correlationId: req.correlationId || "unknown",
        error: {
          code: AUTH_ERROR_CODES.RATE_LIMIT_EXCEEDED,
          message: "Too many authentication attempts. Please try again later.",
        },
      };
      res.status(429).json(payload);
    },
  });
}
