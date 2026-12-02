import { Router, type RequestHandler } from "express";
import type { AuthController } from "./auth.controller.js";

export interface AuthRouterMiddleware {
  optionalAuth: RequestHandler;
  optionalLogoutAuth: RequestHandler;
  requireAuth: RequestHandler;
  requireCsrf: RequestHandler;
  loginRateLimit: RequestHandler;
}

export function createAuthRouter(
  controller: AuthController,
  middleware: AuthRouterMiddleware,
): Router {
  const router = Router();

  router.get("/csrf", middleware.optionalAuth, controller.getCsrf);
  router.post(
    "/login",
    middleware.loginRateLimit,
    middleware.optionalAuth,
    middleware.requireCsrf,
    controller.login,
  );
  router.get("/me", middleware.requireAuth, controller.me);
  router.post("/logout", middleware.optionalLogoutAuth, middleware.requireCsrf, controller.logout);

  return router;
}
