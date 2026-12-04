import {
  PLAN_ERROR_CODES,
  type PlanningOutcomeStatus,
  type WorkflowPlan,
} from "@intentflow/shared";
import type { AuthenticatedUser } from "../../engines/permissions/permission.types.js";
import { PlannerError } from "../../engines/planner/planner.errors.js";
import type { Prisma, PrismaClient, WorkflowStatus } from "../../generated/prisma/client.js";

export interface WorkflowForPlanningRecord {
  id: string;
  ownerUserId: string;
  status: WorkflowStatus;
  intentType: string | null;
  interpretedGoalJson: Prisma.JsonValue | null;
  planJson: Prisma.JsonValue | null;
  totalPlannedCost: number | null;
  version: number;
  nonPendingStepCount: number;
  approvalCount: number;
}

export class WorkflowsRepository {
  private readonly prisma: PrismaClient;

  constructor(prisma: PrismaClient) {
    this.prisma = prisma;
  }

  async findWorkflowForPlanning(workflowId: string): Promise<WorkflowForPlanningRecord | null> {
    const wf = await this.prisma.workflow.findUnique({
      where: { id: workflowId },
      select: {
        id: true,
        ownerUserId: true,
        status: true,
        intentType: true,
        interpretedGoalJson: true,
        planJson: true,
        totalPlannedCost: true,
        version: true,
        _count: {
          select: {
            approvals: true,
          },
        },
      },
    });
    if (!wf) return null;

    const nonPendingStepCount = await this.prisma.workflowStep.count({
      where: {
        workflowId,
        status: { not: "PENDING" },
      },
    });

    return {
      id: wf.id,
      ownerUserId: wf.ownerUserId,
      status: wf.status,
      intentType: wf.intentType,
      interpretedGoalJson: wf.interpretedGoalJson,
      planJson: wf.planJson,
      totalPlannedCost: wf.totalPlannedCost,
      version: wf.version,
      nonPendingStepCount,
      approvalCount: wf._count.approvals,
    };
  }

  async recordAccessDenied(params: {
    workflowId: string;
    actor: AuthenticatedUser;
    correlationId: string;
    reason: string;
  }): Promise<void> {
    await this.prisma.auditLog.create({
      data: {
        workflowId: params.workflowId,
        actorUserId: params.actor.userId,
        correlationId: params.correlationId,
        eventType: "WORKFLOW_PLAN_DENIED",
        actorRole: params.actor.role,
        targetEntity: "Workflow",
        targetId: params.workflowId,
        outcome: "DENIED",
        detailsJson: {
          reason: params.reason,
        },
      },
    });
  }

  async persistPlanOutcome(params: {
    workflowId: string;
    ownerUserId: string;
    expectedVersion: number;
    actor: AuthenticatedUser;
    correlationId: string;
    workflowStatus: WorkflowStatus;
    outcome: PlanningOutcomeStatus;
    plan: WorkflowPlan | null;
    failureCode?: string;
    failureMessage?: string;
  }): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      // Guard against any non-PENDING execution steps or approval records
      const [nonPendingSteps, existingApprovals] = await Promise.all([
        tx.workflowStep.count({
          where: { workflowId: params.workflowId, status: { not: "PENDING" } },
        }),
        tx.workflowApproval.count({
          where: { workflowId: params.workflowId },
        }),
      ]);
      if (nonPendingSteps > 0 || existingApprovals > 0) {
        throw new PlannerError({
          statusCode: 409,
          code: PLAN_ERROR_CODES.PLAN_CONFLICT,
          message: "Cannot modify plan after execution steps or approval records exist.",
          classification: "CONFLICT",
        });
      }

      const isPlanned = params.outcome === "PLANNED" && params.plan !== null;
      const updated = await tx.workflow.updateMany({
        where: {
          id: params.workflowId,
          ownerUserId: params.ownerUserId,
          version: params.expectedVersion,
          status: { in: ["PLANNING", "VALIDATING", "AWAITING_APPROVAL"] },
        },
        data: {
          status: params.workflowStatus,
          // IF-049: Never leave stale executable planJson when replan fails or is blocked
          planJson: isPlanned
            ? (params.plan as unknown as Prisma.InputJsonValue)
            : (null as unknown as Prisma.InputJsonValue),
          totalPlannedCost: isPlanned ? Math.round(params.plan!.totalCost) : null,
          failureCategory: params.failureCode ? "PLANNING" : null,
          failureCode: params.failureCode ?? null,
          failureMessage: params.failureMessage ?? null,
          version: { increment: 1 },
        },
      });

      if (updated.count === 0) {
        throw new PlannerError({
          statusCode: 409,
          code: PLAN_ERROR_CODES.PLAN_CONFLICT,
          message: "Workflow was modified concurrently during planning.",
          classification: "CONFLICT",
        });
      }

      // Only delete PENDING steps; never delete historical non-PENDING steps
      await tx.workflowStep.deleteMany({
        where: { workflowId: params.workflowId, status: "PENDING" },
      });

      if (isPlanned && params.plan) {
        await tx.workflowStep.createMany({
          data: params.plan.steps.map((step) => ({
            workflowId: params.workflowId,
            stepIndex: step.stepIndex,
            logicalStepId: step.stepId,
            actionId: step.actionId,
            dependsOnStepIndices: step.dependsOnStepIndices,
            status: "PENDING",
            inputJson: {
              concreteInput: step.concreteInput,
              symbolicBindings: step.symbolicBindings,
            } as unknown as Prisma.InputJsonValue,
            cost: Math.round(step.cost.totalCost),
            attemptCount: 0,
            maxRetries: 1,
          })),
        });
      }

      await tx.auditLog.create({
        data: {
          workflowId: params.workflowId,
          actorUserId: params.actor.userId,
          correlationId: params.correlationId,
          eventType:
            params.outcome === "PLANNED"
              ? "WORKFLOW_PLANNED"
              : params.outcome === "PERMISSION_DENIED"
                ? "WORKFLOW_PLAN_DENIED"
                : "WORKFLOW_PLAN_FAILED",
          actorRole: params.actor.role,
          targetEntity: "Workflow",
          targetId: params.workflowId,
          outcome:
            params.outcome === "PLANNED"
              ? "SUCCEEDED"
              : params.outcome === "PERMISSION_DENIED"
                ? "DENIED"
                : "FAILED",
          detailsJson: (isPlanned && params.plan
            ? {
                planHash: params.plan.planHash,
                totalCost: params.plan.totalCost,
                stepCount: params.plan.steps.length,
                optimality: params.plan.optimization.optimality,
                requiresFutureApproval: params.plan.approvalRequirements.length > 0,
              }
            : {
                outcome: params.outcome,
                failureCode: params.failureCode ?? null,
              }) as Prisma.InputJsonValue,
        },
      });
    });
  }
}
