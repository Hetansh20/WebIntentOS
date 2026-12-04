import { Router } from "express";
import type { AuthRuntimeContext } from "../auth/auth.wiring.js";
import type { ApprovalController } from "./approval.controller.js";
import type { ClarificationController } from "./clarification.controller.js";
import type { ExecutionController } from "./execution.controller.js";
import type { PlanningController } from "./planning.controller.js";

export function createWorkflowsRouter(
  controller: PlanningController,
  authContext: AuthRuntimeContext,
  executionController?: ExecutionController,
  approvalController?: ApprovalController,
  clarificationController?: ClarificationController,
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

  if (approvalController) {
    router.get(
      "/:workflowId/approvals",
      authContext.requireAuth,
      authContext.requirePermission("workflows:read_own"),
      approvalController.listApprovals,
    );
    router.get(
      "/:workflowId/approvals/:approvalId",
      authContext.requireAuth,
      authContext.requirePermission("workflows:read_own"),
      approvalController.getApproval,
    );
    router.post(
      "/:workflowId/approve",
      authContext.requireAuth,
      authContext.requireCsrf,
      authContext.requirePermission("workflows:create"),
      approvalController.approveWorkflow,
    );
    router.post(
      "/:workflowId/reject",
      authContext.requireAuth,
      authContext.requireCsrf,
      authContext.requirePermission("workflows:create"),
      approvalController.rejectWorkflow,
    );
  }

  if (clarificationController) {
    router.get(
      "/:workflowId/clarifications",
      authContext.requireAuth,
      authContext.requirePermission("workflows:read_own"),
      clarificationController.listClarifications,
    );
    router.post(
      "/:workflowId/clarify",
      authContext.requireAuth,
      authContext.requireCsrf,
      authContext.requirePermission("workflows:create"),
      clarificationController.submitClarification,
    );
  }

  return router;
}
