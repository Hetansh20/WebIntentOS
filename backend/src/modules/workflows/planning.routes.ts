import { Router } from "express";
import type { AuthRuntimeContext } from "../auth/auth.wiring.js";
import type { PlanningController } from "./planning.controller.js";

export function createWorkflowsRouter(
  controller: PlanningController,
  authContext: AuthRuntimeContext,
): Router {
  const router = Router();

  router.post(
    "/:workflowId/plan",
    authContext.requireAuth,
    authContext.requireCsrf,
    authContext.requirePermission("workflows:create"),
    controller.planWorkflow,
  );

  return router;
}
