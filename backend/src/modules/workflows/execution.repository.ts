import { randomUUID } from "node:crypto";
import {
  EXECUTION_ERROR_CODES,
  type StepExecutionSummary,
  type WorkflowExecutionResult,
  type WorkflowPlan,
} from "@intentflow/shared";
import type {
  ExecutionPersistenceAdapter,
  PersistedStepSnapshot,
  WorkflowExecutionEngine,
} from "../../engines/execution/execution.engine.js";
import { ExecutionError } from "../../engines/execution/execution.errors.js";
import type { StepAttemptRecord } from "../../engines/execution/step-executor.js";
import type { AuthenticatedUser } from "../../engines/permissions/permission.types.js";
import type { Prisma, PrismaClient } from "../../generated/prisma/client.js";

export type ClaimExecutionOutcome =
  | {
      kind: "CLAIMED";
      executionId: string;
      workflowId: string;
      plan: WorkflowPlan;
      planVersion: number;
      startedAt: Date;
      persistedSteps: PersistedStepSnapshot[];
    }
  | {
      kind: "REPLAYED";
      result: WorkflowExecutionResult;
    };

export class ExecutionRepository {
  private readonly prisma: PrismaClient;

  constructor(prisma: PrismaClient) {
    this.prisma = prisma;
  }

  async claimWorkflowForExecution(params: {
    workflowId: string;
    actor: AuthenticatedUser;
    correlationId: string;
    engine: WorkflowExecutionEngine;
    idempotencyKey?: string;
    expectedPlanVersion?: number;
    deadlineMs: number;
  }): Promise<ClaimExecutionOutcome> {
    const now = new Date();
    const leaseOwner = `worker:${params.correlationId}:${randomUUID().slice(0, 8)}`;
    const leaseExpiresAt = new Date(now.getTime() + Math.max(params.deadlineMs, 30_000));
    const deadlineAt = new Date(now.getTime() + params.deadlineMs);

    return this.prisma.$transaction(async (tx) => {
      const workflow = await tx.workflow.findUnique({
        where: { id: params.workflowId },
        include: {
          steps: { orderBy: { stepIndex: "asc" } },
        },
      });

      if (!workflow) {
        throw new ExecutionError({
          statusCode: 404,
          code: EXECUTION_ERROR_CODES.EXECUTION_PLAN_MISSING,
          message: "Workflow not found.",
          classification: "PERMANENT",
          outcome: "NOT_EXECUTED",
        });
      }

      if (workflow.ownerUserId !== params.actor.userId) {
        await tx.auditLog.create({
          data: {
            workflowId: workflow.id,
            actorUserId: params.actor.userId,
            correlationId: params.correlationId,
            eventType: "WORKFLOW_EXECUTION_DENIED",
            actorRole: params.actor.role,
            targetEntity: "Workflow",
            targetId: workflow.id,
            outcome: "DENIED",
            detailsJson: { reason: "WORKFLOW_OWNERSHIP_MISMATCH" },
          },
        });
        throw new ExecutionError({
          statusCode: 403,
          code: EXECUTION_ERROR_CODES.EXECUTION_PERMISSION_DENIED,
          message: "You do not have permission to execute this workflow.",
          classification: "AUTHORIZATION",
          outcome: "NOT_EXECUTED",
        });
      }

      if (params.idempotencyKey) {
        const existingExec = await tx.workflowExecution.findUnique({
          where: {
            workflowId_idempotencyKey: {
              workflowId: workflow.id,
              idempotencyKey: params.idempotencyKey,
            },
          },
        });
        if (existingExec) {
          if (existingExec.status === "CLAIMED" || existingExec.status === "RUNNING") {
            throw new ExecutionError({
              statusCode: 409,
              code: EXECUTION_ERROR_CODES.EXECUTION_CLAIM_CONFLICT,
              message: "An execution with this idempotency key is already in progress.",
              classification: "CONFLICT",
              outcome: "NOT_EXECUTED",
            });
          }
          const stepSummaries: StepExecutionSummary[] = workflow.steps.map((s) => ({
            stepId: s.logicalStepId,
            stepIndex: s.stepIndex,
            actionId: s.actionId,
            status: s.status,
            outcome: s.status === "SUCCEEDED" ? "SUCCEEDED" : "NOT_EXECUTED",
            attemptCount: s.attemptCount,
            durationMs: s.durationMs,
            errorCode: s.errorCode,
            errorMessage: s.errorMessage,
          }));
          return {
            kind: "REPLAYED",
            result: {
              executionId: existingExec.id,
              workflowId: workflow.id,
              workflowStatus:
                workflow.status === "AWAITING_APPROVAL" ||
                workflow.status === "VERIFYING" ||
                workflow.status === "FAILED" ||
                workflow.status === "BLOCKED" ||
                workflow.status === "CANCELLED"
                  ? workflow.status
                  : "EXECUTING",
              executionStatus: existingExec.status,
              planHash: existingExec.planHash,
              planVersion: existingExec.planVersion,
              pausedAtStepId: existingExec.pausedAtStepId,
              requiresApproval: existingExec.status === "PAUSED_FOR_APPROVAL",
              readyForVerification: existingExec.status === "AWAITING_VERIFICATION",
              steps: stepSummaries,
              startedAt: existingExec.startedAt.toISOString(),
              completedAt: existingExec.completedAt ? existingExec.completedAt.toISOString() : null,
            },
          };
        }
      }

      if (
        params.expectedPlanVersion !== undefined &&
        workflow.version !== params.expectedPlanVersion
      ) {
        throw new ExecutionError({
          statusCode: 409,
          code: EXECUTION_ERROR_CODES.EXECUTION_CLAIM_CONFLICT,
          message: `Workflow version mismatch: expected ${params.expectedPlanVersion}, found ${workflow.version}.`,
          classification: "CONFLICT",
          outcome: "NOT_EXECUTED",
        });
      }

      if (workflow.status !== "VALIDATING" && workflow.status !== "AWAITING_APPROVAL") {
        throw new ExecutionError({
          statusCode: 409,
          code: EXECUTION_ERROR_CODES.EXECUTION_INVALID_STATE,
          message: `Workflow in status '${workflow.status}' is not eligible for execution.`,
          classification: "CONFLICT",
          outcome: "NOT_EXECUTED",
        });
      }

      if (workflow.planJson === null) {
        throw new ExecutionError({
          statusCode: 422,
          code: EXECUTION_ERROR_CODES.EXECUTION_PLAN_MISSING,
          message: "Workflow has no persisted plan to execute.",
          classification: "PERMANENT",
          outcome: "NOT_EXECUTED",
        });
      }

      const activeLease = await tx.workflowExecution.findFirst({
        where: {
          workflowId: workflow.id,
          status: { in: ["CLAIMED", "RUNNING"] },
          leaseExpiresAt: { gt: now },
        },
      });
      if (activeLease) {
        throw new ExecutionError({
          statusCode: 409,
          code: EXECUTION_ERROR_CODES.EXECUTION_CLAIM_CONFLICT,
          message: "Workflow already has an active execution lease.",
          classification: "CONFLICT",
          outcome: "NOT_EXECUTED",
        });
      }

      const plan = params.engine.validateExecutablePlan({
        rawPlanJson: workflow.planJson,
        rawIntentJson: workflow.interpretedGoalJson,
        actor: params.actor,
      });

      const claimed = await tx.workflow.updateMany({
        where: {
          id: workflow.id,
          status: { in: ["VALIDATING", "AWAITING_APPROVAL"] },
          version: workflow.version,
        },
        data: {
          status: "EXECUTING",
          startedAt: workflow.startedAt ?? now,
          version: { increment: 1 },
        },
      });

      if (claimed.count === 0) {
        throw new ExecutionError({
          statusCode: 409,
          code: EXECUTION_ERROR_CODES.EXECUTION_CLAIM_CONFLICT,
          message: "Workflow was claimed or modified concurrently.",
          classification: "CONFLICT",
          outcome: "NOT_EXECUTED",
        });
      }

      const execution = await tx.workflowExecution.create({
        data: {
          workflowId: workflow.id,
          ownerUserId: workflow.ownerUserId,
          triggeredByUserId: params.actor.userId,
          idempotencyKey: params.idempotencyKey ?? null,
          planHash: plan.planHash,
          planVersion: workflow.version,
          status: "RUNNING",
          leaseOwner,
          leaseExpiresAt,
          deadlineAt,
          startedAt: now,
        },
      });

      await tx.auditLog.create({
        data: {
          workflowId: workflow.id,
          actorUserId: params.actor.userId,
          correlationId: params.correlationId,
          eventType: "WORKFLOW_EXECUTION_STARTED",
          actorRole: params.actor.role,
          targetEntity: "WorkflowExecution",
          targetId: execution.id,
          outcome: "INFO",
          detailsJson: {
            planHash: plan.planHash,
            planVersion: workflow.version,
            stepCount: plan.steps.length,
          },
        },
      });

      return {
        kind: "CLAIMED",
        executionId: execution.id,
        workflowId: workflow.id,
        plan,
        planVersion: workflow.version,
        startedAt: execution.startedAt,
        persistedSteps: workflow.steps.map((s) => ({
          id: s.id,
          logicalStepId: s.logicalStepId,
          stepIndex: s.stepIndex,
          actionId: s.actionId,
          status: s.status,
          outputJson: s.outputJson,
          attemptCount: s.attemptCount,
          durationMs: s.durationMs,
          errorCode: s.errorCode,
          errorMessage: s.errorMessage,
        })),
      };
    });
  }

  createPersistenceAdapter(): ExecutionPersistenceAdapter {
    const prisma = this.prisma;
    return {
      async markStepRunning(params) {
        return prisma.$transaction(async (tx) => {
          const step = await tx.workflowStep.update({
            where: {
              workflowId_logicalStepId: {
                workflowId: params.workflowId,
                logicalStepId: params.logicalStepId,
              },
            },
            data: {
              status: "RUNNING",
              startedAt: new Date(),
            },
          });
          await tx.workflowExecution.update({
            where: { id: params.executionId },
            data: { currentStepIndex: params.currentStepIndex },
          });
          return { workflowStepId: step.id };
        });
      },

      async recordStepAttempt(params: {
        executionId: string;
        workflowStepId: string;
        actionId: string;
        record: StepAttemptRecord;
      }) {
        await prisma.workflowStepAttempt.create({
          data: {
            executionId: params.executionId,
            workflowStepId: params.workflowStepId,
            attemptNumber: params.record.attemptNumber,
            actionId: params.actionId,
            status: params.record.status,
            outcome: params.record.outcome,
            resolvedInputJson: params.record.resolvedInput as Prisma.InputJsonValue,
            outputJson: (params.record.output ?? undefined) as Prisma.InputJsonValue | undefined,
            errorCode: params.record.errorCode,
            errorCategory: params.record.errorCategory,
            errorMessage: params.record.errorMessage,
            idempotencyKey: params.record.idempotencyKey,
            durationMs: params.record.durationMs,
            completedAt: new Date(),
          },
        });
      },

      async markStepCompleted(params) {
        await prisma.workflowStep.update({
          where: { id: params.workflowStepId },
          data: {
            status: params.status,
            attemptCount: params.attemptCount,
            durationMs: params.durationMs,
            outputJson: (params.output ?? undefined) as Prisma.InputJsonValue | undefined,
            errorCode: params.errorCode,
            errorCategory: params.errorCategory,
            errorMessage: params.errorMessage,
            completedAt: new Date(),
          },
        });
      },

      async findApprovedApprovalForStep(params) {
        const approval = await prisma.workflowApproval.findFirst({
          where: {
            workflowId: params.workflowId,
            actionId: params.actionId,
            status: "APPROVED",
            consumedAt: null,
            expiresAt: { gt: new Date() },
          },
          select: { id: true },
        });
        return approval;
      },

      async isCancellationRequested(executionId) {
        const exec = await prisma.workflowExecution.findUnique({
          where: { id: executionId },
          select: { cancelRequestedAt: true },
        });
        return exec?.cancelRequestedAt !== null;
      },

      async finalizeExecution(params) {
        const now = new Date();
        await prisma.$transaction(async (tx) => {
          await tx.workflow.update({
            where: { id: params.workflowId },
            data: {
              status: params.workflowStatus,
              failureCategory: params.failureCategory ?? null,
              failureCode: params.failureCode ?? null,
              failureMessage: params.failureMessage ?? null,
              version: { increment: 1 },
            },
          });

          await tx.workflowExecution.update({
            where: { id: params.executionId },
            data: {
              status: params.executionStatus,
              pausedAtStepId: params.pausedAtStepId,
              failureCategory: params.failureCategory ?? null,
              failureCode: params.failureCode ?? null,
              failureMessage: params.failureMessage ?? null,
              completedAt:
                params.executionStatus === "PAUSED_FOR_APPROVAL" ? null : now,
            },
          });

          await tx.auditLog.create({
            data: {
              workflowId: params.workflowId,
              actorUserId: params.actor.userId,
              correlationId: params.correlationId,
              eventType: params.auditEventType,
              actorRole: params.actor.role,
              targetEntity: "WorkflowExecution",
              targetId: params.executionId,
              outcome: params.auditOutcome,
              detailsJson: params.detailsJson as Prisma.InputJsonValue,
            },
          });
        });
      },
    };
  }

  async requestCancellation(params: {
    workflowId: string;
    actor: AuthenticatedUser;
    correlationId: string;
    reason?: string;
  }): Promise<{ workflowId: string; executionId: string; cancelRequestedAt: string }> {
    return this.prisma.$transaction(async (tx) => {
      const workflow = await tx.workflow.findUnique({
        where: { id: params.workflowId },
        select: { id: true, ownerUserId: true },
      });
      if (!workflow) {
        throw new ExecutionError({
          statusCode: 404,
          code: EXECUTION_ERROR_CODES.EXECUTION_PLAN_MISSING,
          message: "Workflow not found.",
          classification: "PERMANENT",
          outcome: "NOT_EXECUTED",
        });
      }
      if (workflow.ownerUserId !== params.actor.userId) {
        throw new ExecutionError({
          statusCode: 403,
          code: EXECUTION_ERROR_CODES.EXECUTION_PERMISSION_DENIED,
          message: "You do not have permission to cancel this workflow.",
          classification: "AUTHORIZATION",
          outcome: "NOT_EXECUTED",
        });
      }

      const activeExec = await tx.workflowExecution.findFirst({
        where: {
          workflowId: workflow.id,
          status: { in: ["CLAIMED", "RUNNING"] },
        },
        orderBy: { createdAt: "desc" },
      });
      if (!activeExec) {
        throw new ExecutionError({
          statusCode: 409,
          code: EXECUTION_ERROR_CODES.EXECUTION_INVALID_STATE,
          message: "No active workflow execution found to cancel.",
          classification: "CONFLICT",
          outcome: "NOT_EXECUTED",
        });
      }

      const now = activeExec.cancelRequestedAt ?? new Date();
      await tx.workflowExecution.update({
        where: { id: activeExec.id },
        data: {
          cancelRequestedAt: now,
          cancelReason: params.reason ?? activeExec.cancelReason ?? "Cancelled by owner",
        },
      });

      await tx.auditLog.create({
        data: {
          workflowId: workflow.id,
          actorUserId: params.actor.userId,
          correlationId: params.correlationId,
          eventType: "WORKFLOW_EXECUTION_CANCEL_REQUESTED",
          actorRole: params.actor.role,
          targetEntity: "WorkflowExecution",
          targetId: activeExec.id,
          outcome: "INFO",
          detailsJson: { reason: params.reason ?? "Cancelled by owner" },
        },
      });

      return {
        workflowId: workflow.id,
        executionId: activeExec.id,
        cancelRequestedAt: now.toISOString(),
      };
    });
  }
}
