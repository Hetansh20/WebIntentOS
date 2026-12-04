import {
  PLAN_ERROR_CODES,
  type PlanWorkflowRequest,
  type PlanWorkflowResponseData,
} from "@intentflow/shared";
import { createActionExecutionContext } from "../../engines/action-registry/action-context.js";
import type { AuthenticatedUser } from "../../engines/permissions/permission.types.js";
import type { PlannerEngine } from "../../engines/planner/planner.engine.js";
import { PlannerError } from "../../engines/planner/planner.errors.js";
import type { PrismaClient, WorkflowStatus } from "../../generated/prisma/client.js";
import type { AppLogger } from "../../utils/logger.js";
import { WorkflowsRepository } from "./workflows.repository.js";

export class PlanningService {
  private readonly repository: WorkflowsRepository;
  private readonly plannerEngine: PlannerEngine;
  private readonly logger: AppLogger;

  constructor(prisma: PrismaClient, plannerEngine: PlannerEngine, logger: AppLogger) {
    this.repository = new WorkflowsRepository(prisma);
    this.plannerEngine = plannerEngine;
    this.logger = logger;
  }

  async planWorkflow(params: {
    workflowId: string;
    actor: AuthenticatedUser;
    correlationId: string;
    request: PlanWorkflowRequest;
    signal?: AbortSignal;
  }): Promise<PlanWorkflowResponseData> {
    const workflow = await this.repository.findWorkflowForPlanning(params.workflowId);
    if (!workflow) {
      throw new PlannerError({
        statusCode: 404,
        code: PLAN_ERROR_CODES.PLAN_WORKFLOW_NOT_FOUND,
        message: "Workflow not found.",
        classification: "NOT_FOUND",
      });
    }

    if (workflow.ownerUserId !== params.actor.userId) {
      await this.repository.recordAccessDenied({
        workflowId: workflow.id,
        actor: params.actor,
        correlationId: params.correlationId,
        reason: "WORKFLOW_OWNERSHIP_MISMATCH",
      });
      throw new PlannerError({
        statusCode: 403,
        code: PLAN_ERROR_CODES.PLAN_PERMISSION_DENIED,
        message: "You do not have permission to plan this workflow.",
        classification: "AUTHORIZATION",
      });
    }

    const eligibleForReplan =
      workflow.status === "PLANNING" ||
      ((workflow.status === "VALIDATING" || workflow.status === "AWAITING_APPROVAL") &&
        Boolean(params.request.forceReplan));

    if (!eligibleForReplan) {
      throw new PlannerError({
        statusCode: 409,
        code: PLAN_ERROR_CODES.PLAN_INVALID_WORKFLOW_STATE,
        message: `Workflow in status '${workflow.status}' is not eligible for planning.`,
        classification: "CONFLICT",
      });
    }

    if (workflow.nonPendingStepCount > 0 || workflow.approvalCount > 0) {
      throw new PlannerError({
        statusCode: 409,
        code: PLAN_ERROR_CODES.PLAN_CONFLICT,
        message: "Workflow cannot be replanned after execution steps or approval records exist.",
        classification: "CONFLICT",
      });
    }

    if (workflow.planJson !== null && !params.request.forceReplan) {
      throw new PlannerError({
        statusCode: 409,
        code: PLAN_ERROR_CODES.PLAN_CONFLICT,
        message: "Workflow already has a validated plan. Pass forceReplan=true to replan.",
        classification: "CONFLICT",
      });
    }

    const ctx = createActionExecutionContext({
      actor: params.actor,
      correlationId: params.correlationId,
      workflowId: workflow.id,
      signal: params.signal,
    });

    const result = await this.plannerEngine.planWorkflow({
      workflowId: workflow.id,
      ownerUserId: workflow.ownerUserId,
      trustedIntent: workflow.interpretedGoalJson,
      ctx,
    });

    const nextWorkflowStatus: WorkflowStatus =
      result.outcome === "PLANNED" && result.plan
        ? result.plan.approvalRequirements.length > 0
          ? "AWAITING_APPROVAL"
          : "VALIDATING"
        : result.outcome === "PERMISSION_DENIED"
          ? "BLOCKED"
          : "FAILED";

    await this.repository.persistPlanOutcome({
      workflowId: workflow.id,
      ownerUserId: workflow.ownerUserId,
      expectedVersion: workflow.version,
      actor: result.authorizationActor,
      correlationId: params.correlationId,
      workflowStatus: nextWorkflowStatus,
      outcome: result.outcome,
      plan: result.plan,
      ...(result.outcome !== "PLANNED"
        ? {
            failureCode: result.outcome,
            failureMessage: `Workflow planning ended with outcome '${result.outcome}'.`,
          }
        : {}),
    });

    this.logger.info(
      {
        event: "workflow.planned",
        correlationId: params.correlationId,
        workflowId: workflow.id,
        outcome: result.outcome,
        workflowStatus: nextWorkflowStatus,
        totalCost: result.plan?.totalCost ?? null,
      },
      "Workflow planning completed",
    );

    if (result.outcome === "PERMISSION_DENIED") {
      throw new PlannerError({
        statusCode: 403,
        code: PLAN_ERROR_CODES.PLAN_PERMISSION_DENIED,
        message: "Current account lacks permission for one or more required workflow actions.",
        classification: "AUTHORIZATION",
      });
    }

    if (result.outcome !== "PLANNED" || !result.plan) {
      throw new PlannerError({
        statusCode: 422,
        code:
          result.outcome === "SEARCH_LIMIT_REACHED"
            ? PLAN_ERROR_CODES.PLAN_SEARCH_LIMIT_REACHED
            : result.outcome === "PLAN_VALIDATION_FAILED"
              ? PLAN_ERROR_CODES.PLAN_VALIDATION_FAILED
              : PLAN_ERROR_CODES.PLAN_NO_FEASIBLE_PLAN,
        message: `Workflow planning failed with outcome '${result.outcome}'.`,
        classification: "PLANNING",
      });
    }

    return {
      workflowId: workflow.id,
      workflowStatus: nextWorkflowStatus,
      planningOutcome: "PLANNED",
      plan: result.plan,
      planHash: result.plan.planHash,
      totalPlannedCost: Math.round(result.plan.totalCost),
      pendingStepCount: result.plan.steps.length,
      requiresHumanApproval: result.plan.approvalRequirements.length > 0,
      autonomousExecutionBlockedByPhase: true,
      diagnostics: result.diagnostics,
    };
  }
}
