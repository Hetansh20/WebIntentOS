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
}

export class WorkflowsRepository {
  private readonly prisma: PrismaClient;

  constructor(prisma: PrismaClient) {
    this.prisma = prisma;
  }

  async findWorkflowForPlanning(workflowId: string): Promise<WorkflowForPlanningRecord | null> {
    return this.prisma.workflow.findUnique({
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
      },
    });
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
      const updated = await tx.workflow.updateMany({
        where: {
          id: params.workflowId,
          ownerUserId: params.ownerUserId,
          version: params.expectedVersion,
          status: { in: ["PLANNING", "AWAITING_APPROVAL"] },
        },
        data: {
          status: params.workflowStatus,
          planJson: params.plan ? (params.plan as unknown as Prisma.InputJsonValue) : undefined,
          totalPlannedCost: params.plan ? Math.round(params.plan.totalCost) : null,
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

      if (params.outcome === "PLANNED" && params.plan) {
        await tx.workflowStep.deleteMany({
          where: { workflowId: params.workflowId },
        });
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
          detailsJson: (params.plan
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
