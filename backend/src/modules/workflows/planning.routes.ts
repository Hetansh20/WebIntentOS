import { Router } from "express";
import type { AuthRuntimeContext } from "../auth/auth.wiring.js";
import type { ExecutionController } from "./execution.controller.js";
import type { PlanningController } from "./planning.controller.js";

export function createWorkflowsRouter(
  controller: PlanningController,
  authContext: AuthRuntimeContext,
  executionController?: ExecutionController,
): Router {
  const router = Router();

  router.post(
    "/:workflowId/plan",
    authContext.requireAuth,
    authContext.requireCsrf,
    authContext.requirePermission("workflows:create"),
    controller.planWorkflow,
  );

  if (executionController) {
    router.post(
      "/:workflowId/execute",
      authContext.requireAuth,
      authContext.requireCsrf,
      authContext.requirePermission("workflows:create"),
      executionController.executeWorkflow,
    );

    router.post(
      "/:workflowId/cancel",
      authContext.requireAuth,
      authContext.requireCsrf,
      authContext.requirePermission("workflows:create"),
      executionController.cancelWorkflow,
    );
  }

  return router;
}
