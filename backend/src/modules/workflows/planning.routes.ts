import { Router } from "express";
import type { AuthRuntimeContext } from "../auth/auth.wiring.js";
import type { ApprovalController } from "./approval.controller.js";
import type { ClarificationController } from "./clarification.controller.js";
import type { ExecutionController } from "./execution.controller.js";
import type { PlanningController } from "./planning.controller.js";
import type { RecoveryController } from "./recovery.controller.js";
import type { VerificationController } from "./verification.controller.js";
import type { WorkflowEventsController } from "./workflow-events.controller.js";

export function createWorkflowsRouter(
  controller: PlanningController,
  authContext: AuthRuntimeContext,
  executionController?: ExecutionController,
  approvalController?: ApprovalController,
  clarificationController?: ClarificationController,
  recoveryController?: RecoveryController,
  verificationController?: VerificationController,
  eventsController?: WorkflowEventsController,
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

  if (recoveryController) {
    router.get(
      "/:workflowId/recovery",
      authContext.requireAuth,
      authContext.requirePermission("workflows:read_own"),
      recoveryController.getRecovery,
    );
    router.post(
      "/:workflowId/recover",
      authContext.requireAuth,
      authContext.requireCsrf,
      authContext.requirePermission("workflows:create"),
      recoveryController.recoverWorkflow,
    );
  }

  if (verificationController) {
    router.get(
      "/:workflowId/verification",
      authContext.requireAuth,
      authContext.requirePermission("workflows:read_own"),
      verificationController.getVerification,
    );
    router.post(
      "/:workflowId/verify",
      authContext.requireAuth,
      authContext.requireCsrf,
      authContext.requirePermission("workflows:create"),
      verificationController.verifyWorkflow,
    );
  }

  if (eventsController) {
    router.get(
      "/:workflowId/events",
      authContext.requireAuth,
      authContext.requirePermission("workflows:read_own"),
      eventsController.stream,
    );
  }

  return router;
}
