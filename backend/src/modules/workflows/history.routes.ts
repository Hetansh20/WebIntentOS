import { Router } from "express";
import type { AuthRuntimeContext } from "../auth/auth.wiring.js";
import type { WorkflowHistoryController } from "./history.controller.js";

export function createHistoryRoutes(
  controller: WorkflowHistoryController,
  auth: AuthRuntimeContext,
): Router {
  const router = Router();
  router.get("/", auth.requireAuth, auth.requirePermission("workflows:read_own"), controller.list);
  router.get(
    "/:workflowId",
    auth.requireAuth,
    auth.requirePermission("workflows:read_own"),
    controller.detail,
  );
  return router;
}
