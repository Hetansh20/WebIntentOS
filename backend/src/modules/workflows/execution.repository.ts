import { createHash, randomUUID } from "node:crypto";
import {
  EXECUTION_ERROR_CODES,
  type ExecutionOutcome,
  type PlanStep,
  type StepExecutionSummary,
  type WorkflowExecutionResult,
  type WorkflowPlan,
} from "@intentflow/shared";
import { computeApprovalPayloadHash } from "../../engines/approval/approval-payload-hash.js";
import type {
  ExecutionPersistenceAdapter,
  PersistedStepSnapshot,
  WorkflowExecutionEngine,
} from "../../engines/execution/execution.engine.js";
import { ExecutionError } from "../../engines/execution/execution.errors.js";
import type { StepAttemptCompletionRecord } from "../../engines/execution/step-executor.js";
import type { AuthenticatedUser } from "../../engines/permissions/permission.types.js";
import type {
  Prisma,
  PrismaClient,
  WorkflowExecution,
  WorkflowStepAttempt,
} from "../../generated/prisma/client.js";

function computeExecutionRequestHash(params: {
  workflowId: string;
  ownerUserId: string;
  actorUserId: string;
  planHash: string;
  planVersion: number;
  expectedPlanVersion?: number;
  deadlineMs: number;
}): string {
  return createHash("sha256")
    .update(
      JSON.stringify({
        workflowId: params.workflowId,
        ownerUserId: params.ownerUserId,
        actorUserId: params.actorUserId,
        planHash: params.planHash,
        planVersion: params.planVersion,
        expectedPlanVersion: params.expectedPlanVersion ?? null,
        deadlineMs: params.deadlineMs,
      }),
    )
    .digest("hex");
}

/**
 * IF-063: Reconstructs historical execution results strictly from immutable
 * plan step descriptors + the execution's own persisted WorkflowStepAttempt rows.
 * Never falls back to mutable WorkflowStep state belonging to other executions.
 */
function buildHistoricalExecutionResult(params: {
  execution: WorkflowExecution;
  workflowStatus: string;
  planSteps: readonly PlanStep[];
  attempts: readonly WorkflowStepAttempt[];
  replayed?: boolean;
  pausedExecutionReused?: boolean;
}): WorkflowExecutionResult {
  const attemptsByLogicalKey = new Map<string, WorkflowStepAttempt[]>();
  for (const att of params.attempts) {
    if (att.executionId !== params.execution.id) continue;
    const key = `${att.actionId}:${att.scopeId ?? ""}`;
    const list = attemptsByLogicalKey.get(key) ?? [];
    list.push(att);
    attemptsByLogicalKey.set(key, list);
  }

  const steps: StepExecutionSummary[] = params.planSteps.map((planStep) => {
    const matching = (
      attemptsByLogicalKey.get(`${planStep.actionId}:${planStep.scopeId}`) ?? []
    ).sort((a, b) => a.attemptNumber - b.attemptNumber);
    const latest = matching[matching.length - 1];
    if (latest) {
      return {
        stepId: planStep.stepId,
        stepIndex: planStep.stepIndex,
        actionId: planStep.actionId,
        status: latest.status,
        outcome: latest.outcome as ExecutionOutcome,
        attemptCount: matching.length,
        durationMs: matching.reduce((acc, a) => acc + (a.durationMs ?? 0), 0),
        errorCode: latest.errorCode,
        errorMessage: latest.errorMessage,
      };
    }

    // No attempt record exists for this step in this execution:
    // Only report NOT_EXECUTED when trustworthy execution status proves invocation never occurred
    const neverInvokedByDesign =
      params.execution.status === "PAUSED_FOR_APPROVAL" ||
      params.execution.status === "CANCELLED" ||
      params.execution.status === "FAILED" ||
      params.execution.status === "OUTCOME_UNKNOWN";

    if (neverInvokedByDesign) {
      return {
        stepId: planStep.stepId,
        stepIndex: planStep.stepIndex,
        actionId: planStep.actionId,
        status: "PENDING",
        outcome: "NOT_EXECUTED",
        attemptCount: 0,
        durationMs: null,
        errorCode: null,
        errorMessage: null,
      };
    }

    return {
      stepId: planStep.stepId,
      stepIndex: planStep.stepIndex,
      actionId: planStep.actionId,
      status: "FAILED",
      outcome: "OUTCOME_UNKNOWN",
      attemptCount: 0,
      durationMs: null,
      errorCode: EXECUTION_ERROR_CODES.EXECUTION_OUTCOME_UNKNOWN,
      errorMessage: "Historical attempt record unavailable; outcome preserved as unknown.",
    };
  });

  const mappedWorkflowStatus: WorkflowExecutionResult["workflowStatus"] =
    params.execution.status === "PAUSED_FOR_APPROVAL"
      ? "AWAITING_APPROVAL"
      : params.execution.status === "AWAITING_VERIFICATION"
        ? "VERIFYING"
        : params.execution.status === "OUTCOME_UNKNOWN"
          ? "BLOCKED"
          : params.execution.status === "CANCELLED"
            ? "CANCELLED"
            : params.execution.status === "FAILED"
              ? "FAILED"
              : params.workflowStatus === "AWAITING_APPROVAL" ||
                  params.workflowStatus === "VERIFYING" ||
                  params.workflowStatus === "FAILED" ||
                  params.workflowStatus === "BLOCKED" ||
                  params.workflowStatus === "CANCELLED"
                ? (params.workflowStatus as WorkflowExecutionResult["workflowStatus"])
                : "EXECUTING";

  return {
    executionId: params.execution.id,
    workflowId: params.execution.workflowId,
    workflowStatus: mappedWorkflowStatus,
    executionStatus: params.execution.status,
    planHash: params.execution.planHash,
    planVersion: params.execution.planVersion,
    pausedAtStepId: params.execution.pausedAtStepId,
    requiresApproval: params.execution.status === "PAUSED_FOR_APPROVAL",
    readyForVerification: params.execution.status === "AWAITING_VERIFICATION",
    ...(params.replayed ? { replayed: true } : {}),
    ...(params.pausedExecutionReused ? { pausedExecutionReused: true } : {}),
    steps,
    startedAt: params.execution.startedAt.toISOString(),
    completedAt: params.execution.completedAt ? params.execution.completedAt.toISOString() : null,
  };
}

export type ClaimExecutionOutcome =
  | {
      kind: "CLAIMED";
      executionId: string;
      claimToken: string;
      workflowId: string;
      ownerUserId: string;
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
    expectedRecoveryClaimToken?: string;
    deadlineMs: number;
  }): Promise<ClaimExecutionOutcome> {
    const now = new Date();
    const claimToken = randomUUID();
    const leaseOwner = `worker:${params.correlationId}:${claimToken.slice(0, 8)}`;
    const leaseExpiresAt = new Date(now.getTime() + Math.max(params.deadlineMs, 30_000));
    const deadlineAt = new Date(now.getTime() + params.deadlineMs);

    return this.prisma.$transaction(async (tx) => {
      const workflow = await tx.workflow.findUnique({
        where: { id: params.workflowId },
        include: {
          steps: {
            orderBy: { stepIndex: "asc" },
            include: {
              stepAttempts: {
                orderBy: { attemptNumber: "desc" },
                take: 1,
              },
            },
          },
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

      if (workflow.planJson === null) {
        throw new ExecutionError({
          statusCode: 422,
          code: EXECUTION_ERROR_CODES.EXECUTION_PLAN_MISSING,
          message: "Workflow has no persisted plan to execute.",
          classification: "PERMANENT",
          outcome: "NOT_EXECUTED",
        });
      }

      // Revalidate plan, registryVersion, planHash, and current actor authorization BEFORE replay or claim
      const plan = params.engine.validateExecutablePlan({
        rawPlanJson: workflow.planJson,
        rawIntentJson: workflow.interpretedGoalJson,
        actor: params.actor,
      });

      const requestHash = computeExecutionRequestHash({
        workflowId: workflow.id,
        ownerUserId: workflow.ownerUserId,
        actorUserId: params.actor.userId,
        planHash: plan.planHash,
        planVersion: workflow.version,
        expectedPlanVersion: params.expectedPlanVersion,
        deadlineMs: params.deadlineMs,
      });

      if (params.idempotencyKey) {
        const existingExec = await tx.workflowExecution.findUnique({
          where: {
            workflowId_idempotencyKey: {
              workflowId: workflow.id,
              idempotencyKey: params.idempotencyKey,
            },
          },
          include: {
            stepAttempts: { orderBy: { attemptNumber: "asc" } },
          },
        });

        if (existingExec) {
          if (
            params.expectedPlanVersion !== undefined &&
            existingExec.planVersion !== params.expectedPlanVersion
          ) {
            throw new ExecutionError({
              statusCode: 409,
              code: EXECUTION_ERROR_CODES.EXECUTION_CLAIM_CONFLICT,
              message: `Idempotent replay expectedPlanVersion (${params.expectedPlanVersion}) conflicts with original execution planVersion (${existingExec.planVersion}).`,
              classification: "CONFLICT",
              outcome: "NOT_EXECUTED",
            });
          }

          if (existingExec.planHash !== plan.planHash) {
            throw new ExecutionError({
              statusCode: 409,
              code: EXECUTION_ERROR_CODES.EXECUTION_CLAIM_CONFLICT,
              message: "Idempotency key conflicts with a different planHash.",
              classification: "CONFLICT",
              outcome: "NOT_EXECUTED",
            });
          }

          const replayFingerprint = computeExecutionRequestHash({
            workflowId: workflow.id,
            ownerUserId: workflow.ownerUserId,
            actorUserId: params.actor.userId,
            planHash: existingExec.planHash,
            planVersion: existingExec.planVersion,
            expectedPlanVersion: params.expectedPlanVersion,
            deadlineMs: params.deadlineMs,
          });
          if (existingExec.requestHash && existingExec.requestHash !== replayFingerprint) {
            throw new ExecutionError({
              statusCode: 409,
              code: EXECUTION_ERROR_CODES.EXECUTION_CLAIM_CONFLICT,
              message: "Idempotency key already used with different execution parameters.",
              classification: "CONFLICT",
              outcome: "NOT_EXECUTED",
            });
          }

          if (existingExec.status === "CLAIMED" || existingExec.status === "RUNNING") {
            throw new ExecutionError({
              statusCode: 409,
              code: EXECUTION_ERROR_CODES.EXECUTION_CLAIM_CONFLICT,
              message: "An execution with this idempotency key is already in progress.",
              classification: "CONFLICT",
              outcome: "NOT_EXECUTED",
            });
          }

          return {
            kind: "REPLAYED",
            result: buildHistoricalExecutionResult({
              execution: existingExec,
              workflowStatus: workflow.status,
              planSteps: plan.steps,
              attempts: existingExec.stepAttempts,
              replayed: true,
            }),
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

      if (workflow.status === "AWAITING_APPROVAL") {
        const pausedExec = await tx.workflowExecution.findFirst({
          where: {
            workflowId: workflow.id,
            status: "PAUSED_FOR_APPROVAL",
          },
          orderBy: { createdAt: "desc" },
          include: {
            stepAttempts: { orderBy: { attemptNumber: "asc" } },
          },
        });
        if (pausedExec) {
          const approvedForPausedStep = pausedExec.pausedAtStepId
            ? await tx.workflowApproval.findFirst({
                where: {
                  workflowId: workflow.id,
                  executionId: pausedExec.id,
                  planHash: pausedExec.planHash,
                  planVersion: pausedExec.planVersion,
                  logicalStepId: pausedExec.pausedAtStepId,
                  status: "APPROVED",
                  decidedByUserId: { not: null },
                  consumedAt: null,
                  expiresAt: { gt: now },
                },
                select: { id: true },
              })
            : null;

          if (!approvedForPausedStep) {
            return {
              kind: "REPLAYED",
              result: buildHistoricalExecutionResult({
                execution: pausedExec,
                workflowStatus: workflow.status,
                planSteps: plan.steps,
                attempts: pausedExec.stepAttempts,
                pausedExecutionReused: true,
              }),
            };
          }

          // Safe paused execution continuation: resume the ORIGINAL execution with a new fenced claimToken
          const wfClaimed = await tx.workflow.updateMany({
            where: {
              id: workflow.id,
              status: "AWAITING_APPROVAL",
              version: workflow.version,
            },
            data: {
              status: "EXECUTING",
              version: { increment: 1 },
            },
          });
          if (wfClaimed.count !== 1) {
            throw new ExecutionError({
              statusCode: 409,
              code: EXECUTION_ERROR_CODES.EXECUTION_CLAIM_CONFLICT,
              message: "Workflow was claimed concurrently during approval continuation.",
              classification: "CONFLICT",
              outcome: "NOT_EXECUTED",
            });
          }

          const execResumed = await tx.workflowExecution.updateMany({
            where: {
              id: pausedExec.id,
              status: "PAUSED_FOR_APPROVAL",
            },
            data: {
              status: "RUNNING",
              claimToken,
              leaseOwner,
              leaseExpiresAt,
              deadlineAt,
            },
          });
          if (execResumed.count !== 1) {
            throw new ExecutionError({
              statusCode: 409,
              code: EXECUTION_ERROR_CODES.EXECUTION_CLAIM_CONFLICT,
              message: "Paused execution was already resumed concurrently.",
              classification: "CONFLICT",
              outcome: "NOT_EXECUTED",
            });
          }

          await tx.auditLog.create({
            data: {
              workflowId: workflow.id,
              actorUserId: params.actor.userId,
              correlationId: params.correlationId,
              eventType: "WORKFLOW_EXECUTION_CONTINUATION_CLAIMED",
              actorRole: params.actor.role,
              targetEntity: "WorkflowExecution",
              targetId: pausedExec.id,
              outcome: "INFO",
              detailsJson: {
                planHash: pausedExec.planHash,
                planVersion: pausedExec.planVersion,
                approvalId: approvedForPausedStep.id,
                resumedFromStepId: pausedExec.pausedAtStepId,
              },
            },
          });

          return {
            kind: "CLAIMED",
            executionId: pausedExec.id,
            claimToken,
            workflowId: workflow.id,
            ownerUserId: workflow.ownerUserId,
            plan,
            planVersion: pausedExec.planVersion,
            startedAt: pausedExec.startedAt,
            persistedSteps: workflow.steps.map((s) => {
              const latest = s.stepAttempts[0];
              return {
                id: s.id,
                logicalStepId: s.logicalStepId,
                stepIndex: s.stepIndex,
                actionId: s.actionId,
                status: s.status,
                lastOutcome: s.lastOutcome as ExecutionOutcome,
                outputJson: s.outputJson,
                attemptCount: s.attemptCount,
                durationMs: s.durationMs,
                errorCode: s.errorCode,
                errorMessage: s.errorMessage,
                latestAttemptId: latest?.id ?? null,
                latestAttemptNumber: latest?.attemptNumber ?? null,
                latestAttemptPlanHash: latest?.planHash ?? null,
                latestAttemptPlanVersion: latest?.planVersion ?? null,
                latestAttemptExecutionId: latest?.executionId ?? null,
                latestAttemptActionVersion: latest?.actionVersion ?? null,
                latestAttemptScopeId: latest?.scopeId ?? null,
                latestAttemptCompleteness: latest?.completeness ?? null,
              };
            }),
          };
        }
      }

      if (workflow.status === "RECOVERING" && params.expectedRecoveryClaimToken) {
        const recoveryExec = await tx.workflowExecution.findFirst({
          where: {
            workflowId: workflow.id,
            status: "PAUSED_FOR_APPROVAL",
            claimToken: params.expectedRecoveryClaimToken,
            cancelRequestedAt: null,
          },
          orderBy: { createdAt: "desc" },
        });
        if (!recoveryExec) {
          throw new ExecutionError({
            statusCode: 409,
            code: EXECUTION_ERROR_CODES.EXECUTION_CLAIM_CONFLICT,
            message: "Recovery execution claim is stale, missing, or cancelled.",
            classification: "CONFLICT",
            outcome: "NOT_EXECUTED",
          });
        }

        const wfClaimed = await tx.workflow.updateMany({
          where: {
            id: workflow.id,
            status: "RECOVERING",
            version: workflow.version,
          },
          data: {
            status: "EXECUTING",
            version: { increment: 1 },
          },
        });
        if (wfClaimed.count !== 1) {
          throw new ExecutionError({
            statusCode: 409,
            code: EXECUTION_ERROR_CODES.EXECUTION_CLAIM_CONFLICT,
            message: "Workflow was claimed concurrently during recovery continuation.",
            classification: "CONFLICT",
            outcome: "NOT_EXECUTED",
          });
        }

        const execResumed = await tx.workflowExecution.updateMany({
          where: {
            id: recoveryExec.id,
            status: "PAUSED_FOR_APPROVAL",
            claimToken: params.expectedRecoveryClaimToken,
            cancelRequestedAt: null,
          },
          data: {
            status: "RUNNING",
            claimToken,
            leaseOwner,
            leaseExpiresAt,
            deadlineAt,
          },
        });
        if (execResumed.count !== 1) {
          throw new ExecutionError({
            statusCode: 409,
            code: EXECUTION_ERROR_CODES.EXECUTION_CLAIM_CONFLICT,
            message: "Recovery execution claim was superseded concurrently.",
            classification: "CONFLICT",
            outcome: "NOT_EXECUTED",
          });
        }

        await tx.auditLog.create({
          data: {
            workflowId: workflow.id,
            actorUserId: params.actor.userId,
            correlationId: params.correlationId,
            eventType: "WORKFLOW_EXECUTION_RECOVERY_RESUMED",
            actorRole: params.actor.role,
            targetEntity: "WorkflowExecution",
            targetId: recoveryExec.id,
            outcome: "INFO",
            detailsJson: {
              planHash: recoveryExec.planHash,
              planVersion: recoveryExec.planVersion,
            },
          },
        });

        return {
          kind: "CLAIMED",
          executionId: recoveryExec.id,
          claimToken,
          workflowId: workflow.id,
          ownerUserId: workflow.ownerUserId,
          plan,
          planVersion: recoveryExec.planVersion,
          startedAt: recoveryExec.startedAt,
          persistedSteps: workflow.steps.map((s) => {
            const latest = s.stepAttempts[0];
            return {
              id: s.id,
              logicalStepId: s.logicalStepId,
              stepIndex: s.stepIndex,
              actionId: s.actionId,
              status: s.status,
              lastOutcome: s.lastOutcome as ExecutionOutcome,
              outputJson: s.outputJson,
              attemptCount: s.attemptCount,
              durationMs: s.durationMs,
              errorCode: s.errorCode,
              errorMessage: s.errorMessage,
              latestAttemptId: latest?.id ?? null,
              latestAttemptNumber: latest?.attemptNumber ?? null,
              latestAttemptPlanHash: latest?.planHash ?? null,
              latestAttemptPlanVersion: latest?.planVersion ?? null,
              latestAttemptExecutionId: latest?.executionId ?? null,
              latestAttemptActionVersion: latest?.actionVersion ?? null,
              latestAttemptScopeId: latest?.scopeId ?? null,
              latestAttemptCompleteness: latest?.completeness ?? null,
            };
          }),
        };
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
          requestHash,
          planHash: plan.planHash,
          planVersion: workflow.version,
          claimToken,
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
        claimToken,
        workflowId: workflow.id,
        ownerUserId: workflow.ownerUserId,
        plan,
        planVersion: workflow.version,
        startedAt: execution.startedAt,
        persistedSteps: workflow.steps.map((s) => {
          const latest = s.stepAttempts[0];
          return {
            id: s.id,
            logicalStepId: s.logicalStepId,
            stepIndex: s.stepIndex,
            actionId: s.actionId,
            status: s.status,
            lastOutcome: s.lastOutcome as ExecutionOutcome,
            outputJson: s.outputJson,
            attemptCount: s.attemptCount,
            durationMs: s.durationMs,
            errorCode: s.errorCode,
            errorMessage: s.errorMessage,
            latestAttemptId: latest?.id ?? null,
            latestAttemptNumber: latest?.attemptNumber ?? null,
            latestAttemptPlanHash: latest?.planHash ?? null,
            latestAttemptPlanVersion: latest?.planVersion ?? null,
            latestAttemptExecutionId: latest?.executionId ?? null,
            latestAttemptActionVersion: latest?.actionVersion ?? null,
            latestAttemptScopeId: latest?.scopeId ?? null,
            latestAttemptCompleteness: latest?.completeness ?? null,
          };
        }),
      };
    });
  }

  createPersistenceAdapter(): ExecutionPersistenceAdapter {
    const prisma = this.prisma;
    return {
      async markStepRunning(params) {
        return prisma.$transaction(async (tx) => {
          const fenced = await tx.workflowExecution.updateMany({
            where: {
              id: params.executionId,
              claimToken: params.claimToken,
              status: { in: ["CLAIMED", "RUNNING"] },
            },
            data: { currentStepIndex: params.currentStepIndex },
          });
          if (fenced.count === 0) {
            throw new ExecutionError({
              statusCode: 409,
              code: EXECUTION_ERROR_CODES.EXECUTION_CLAIM_CONFLICT,
              message: "Stale execution claim rejected before marking step RUNNING.",
              classification: "CONFLICT",
              outcome: "NOT_EXECUTED",
            });
          }
          const step = await tx.workflowStep.update({
            where: {
              workflowId_logicalStepId: {
                workflowId: params.workflowId,
                logicalStepId: params.logicalStepId,
              },
            },
            data: {
              status: "RUNNING",
              lastExecutionId: params.executionId,
              startedAt: new Date(),
            },
          });
          return { workflowStepId: step.id };
        });
      },

      async reserveStepAttempt(params) {
        return prisma.$transaction(async (tx) => {
          const active = await tx.workflowExecution.findFirst({
            where: {
              id: params.executionId,
              claimToken: params.claimToken,
              status: { in: ["CLAIMED", "RUNNING"] },
            },
            select: { id: true },
          });
          if (!active) {
            throw new ExecutionError({
              statusCode: 409,
              code: EXECUTION_ERROR_CODES.EXECUTION_CLAIM_CONFLICT,
              message: "Stale execution claim rejected at attempt reservation.",
              classification: "CONFLICT",
              outcome: "NOT_EXECUTED",
            });
          }

          const lastAttempt = await tx.workflowStepAttempt.findFirst({
            where: {
              executionId: params.executionId,
              workflowStepId: params.workflowStepId,
            },
            orderBy: { attemptNumber: "desc" },
            select: { attemptNumber: true },
          });
          const nextAttemptNumber = Math.max(
            params.attemptNumber,
            (lastAttempt?.attemptNumber ?? 0) + 1,
          );

          const created = await tx.workflowStepAttempt.create({
            data: {
              executionId: params.executionId,
              workflowStepId: params.workflowStepId,
              attemptNumber: nextAttemptNumber,
              actionId: params.actionId,
              actionVersion: params.actionVersion,
              planHash: params.planHash,
              planVersion: params.planVersion,
              scopeId: params.scopeId,
              claimToken: params.claimToken,
              attemptState: "RESERVED",
              status: "RUNNING",
              outcome: "NOT_EXECUTED",
              resolvedInputJson: params.resolvedInput as Prisma.InputJsonValue,
              idempotencyKey: params.idempotencyKey,
            },
            select: { id: true },
          });
          return { attemptId: created.id };
        });
      },

      async markAttemptInvocationStarted(attemptId, claimToken) {
        const updated = await prisma.workflowStepAttempt.updateMany({
          where: {
            id: attemptId,
            claimToken,
            attemptState: "RESERVED",
            execution: {
              claimToken,
              status: { in: ["CLAIMED", "RUNNING"] },
            },
          },
          data: {
            attemptState: "INVOCATION_STARTED",
            outcome: "OUTCOME_UNKNOWN",
          },
        });
        if (updated.count === 0) {
          throw new ExecutionError({
            statusCode: 409,
            code: EXECUTION_ERROR_CODES.EXECUTION_CLAIM_CONFLICT,
            message: "Stale execution claim or invalid attempt state at invocation start.",
            classification: "CONFLICT",
            outcome: "NOT_EXECUTED",
          });
        }
      },

      async completeStepAttempt(
        attemptId: string,
        claimToken: string,
        record: StepAttemptCompletionRecord,
      ) {
        const updated = await prisma.workflowStepAttempt.updateMany({
          where: {
            id: attemptId,
            claimToken,
            attemptState: "INVOCATION_STARTED",
            execution: {
              claimToken,
              status: { in: ["CLAIMED", "RUNNING"] },
            },
          },
          data: {
            attemptState: record.attemptState,
            status: record.status,
            outcome: record.outcome,
            completeness: record.completeness,
            outputJson: (record.output ?? undefined) as Prisma.InputJsonValue | undefined,
            operationRefJson: (record.operationRef ?? undefined) as
              Prisma.InputJsonValue | undefined,
            errorCode: record.errorCode,
            errorCategory: record.errorCategory,
            errorMessage: record.errorMessage,
            durationMs: record.durationMs,
            reconciliationRequired: record.reconciliationRequired,
            completedAt: new Date(),
          },
        });
        if (updated.count === 0) {
          throw new ExecutionError({
            statusCode: 409,
            code: EXECUTION_ERROR_CODES.EXECUTION_CLAIM_CONFLICT,
            message: "Stale execution claim rejected during attempt completion.",
            classification: "CONFLICT",
            outcome: "OUTCOME_UNKNOWN",
          });
        }
      },

      async markAttemptReconciliationRequired(attemptId, claimToken, message) {
        await prisma.workflowStepAttempt.updateMany({
          where: { id: attemptId, claimToken },
          data: {
            attemptState: "OUTCOME_UNRESOLVED",
            status: "FAILED",
            outcome: "OUTCOME_UNKNOWN",
            reconciliationRequired: true,
            errorCode: EXECUTION_ERROR_CODES.EXECUTION_OUTCOME_UNKNOWN,
            errorCategory: "UNKNOWN_OUTCOME",
            errorMessage: message,
            completedAt: new Date(),
          },
        });
      },

      async markStepCompleted(params) {
        await prisma.$transaction(async (tx) => {
          const active = await tx.workflowExecution.findFirst({
            where: {
              id: params.executionId,
              claimToken: params.claimToken,
              status: { in: ["CLAIMED", "RUNNING"] },
            },
            select: { id: true },
          });
          if (!active) {
            throw new ExecutionError({
              statusCode: 409,
              code: EXECUTION_ERROR_CODES.EXECUTION_CLAIM_CONFLICT,
              message: "Stale execution claim rejected at step completion.",
              classification: "CONFLICT",
              outcome: "OUTCOME_UNKNOWN",
            });
          }

          const stepUpdated = await tx.workflowStep.updateMany({
            where: {
              id: params.workflowStepId,
              lastExecutionId: params.executionId,
              status: "RUNNING",
            },
            data: {
              status: params.status,
              lastOutcome: params.outcome,
              lastExecutionId: params.executionId,
              attemptCount: params.attemptCount,
              durationMs: params.durationMs,
              outputJson: (params.output ?? undefined) as Prisma.InputJsonValue | undefined,
              errorCode: params.errorCode,
              errorCategory: params.errorCategory,
              errorMessage: params.errorMessage,
              completedAt: new Date(),
            },
          });
          if (stepUpdated.count === 0) {
            throw new ExecutionError({
              statusCode: 409,
              code: EXECUTION_ERROR_CODES.EXECUTION_CLAIM_CONFLICT,
              message: "Step completion rejected due to concurrent state or claim change.",
              classification: "CONFLICT",
              outcome: "OUTCOME_UNKNOWN",
            });
          }

          if (params.status === "SUCCEEDED") {
            await tx.workflowStepAttempt.updateMany({
              where: {
                executionId: params.executionId,
                claimToken: params.claimToken,
                workflowStepId: params.workflowStepId,
                status: "SUCCEEDED",
              },
              data: {
                attemptState: "RESULT_PERSISTED",
              },
            });
          }
        });
      },

      async findApprovedApprovalForStep(params) {
        if (!params.confirmationId || !params.workflowStepId) {
          return null;
        }
        const approval = await prisma.workflowApproval.findFirst({
          where: {
            workflowId: params.workflowId,
            executionId: params.executionId,
            planHash: params.planHash,
            planVersion: params.planVersion,
            logicalStepId: params.logicalStepId,
            workflowStepId: params.workflowStepId,
            actionId: params.actionId,
            actionVersion: params.actionVersion,
            confirmationId: params.confirmationId,
            status: "APPROVED",
            decidedByUserId: { not: null },
            consumedAt: null,
            expiresAt: { gt: new Date() },
            workflow: {
              ownerUserId: params.workflowOwnerUserId,
            },
          },
          select: { id: true },
        });
        return approval;
      },

      async createPendingApprovalAndPause(params) {
        await prisma.$transaction(async (tx) => {
          const updatedExec = await tx.workflowExecution.updateMany({
            where: {
              id: params.executionId,
              claimToken: params.claimToken,
              status: { in: ["CLAIMED", "RUNNING"] },
            },
            data: {
              status: "PAUSED_FOR_APPROVAL",
              pausedAtStepId: params.logicalStepId,
            },
          });
          if (updatedExec.count === 0) {
            throw new ExecutionError({
              statusCode: 409,
              code: EXECUTION_ERROR_CODES.EXECUTION_CLAIM_CONFLICT,
              message: "Stale execution worker cannot create pending approval or pause.",
              classification: "CONFLICT",
              outcome: "NOT_EXECUTED",
            });
          }

          const confirmation = await tx.operationConfirmation.findFirst({
            where: {
              id: params.confirmationId,
              workflowId: params.workflowId,
              status: "PENDING",
              expiresAt: { gt: new Date() },
            },
          });
          if (!confirmation) {
            throw new ExecutionError({
              statusCode: 409,
              code: EXECUTION_ERROR_CODES.EXECUTION_INVALID_STATE,
              message:
                "Prepared confirmation is missing, expired, or does not belong to this workflow.",
              classification: "CONFLICT",
              outcome: "NOT_EXECUTED",
            });
          }

          const existingPending = await tx.workflowApproval.findFirst({
            where: {
              workflowId: params.workflowId,
              executionId: params.executionId,
              logicalStepId: params.logicalStepId,
              status: "PENDING",
            },
            select: { id: true },
          });

          let approvalId = existingPending?.id;
          if (!existingPending) {
            const payloadHash = computeApprovalPayloadHash({
              workflowId: params.workflowId,
              executionId: params.executionId,
              logicalStepId: params.logicalStepId,
              planHash: params.planHash,
              planVersion: params.planVersion,
              actionId: params.actionId,
              actionVersion: params.actionVersion,
              confirmationId: params.confirmationId,
              confirmationPayloadHash: confirmation.payloadHash,
            });

            const created = await tx.workflowApproval.create({
              data: {
                workflowId: params.workflowId,
                executionId: params.executionId,
                planHash: params.planHash,
                planVersion: params.planVersion,
                logicalStepId: params.logicalStepId,
                workflowStepId: params.workflowStepId,
                requestedByUserId: params.actor.userId,
                status: "PENDING",
                actionId: params.actionId,
                actionVersion: params.actionVersion,
                confirmationId: params.confirmationId,
                payloadJson: (params.previewOutput ??
                  confirmation.previewJson) as Prisma.InputJsonValue,
                payloadHash,
                snapshotHash: confirmation.snapshotHash,
                expectedVersionsJson: {},
                previewJson: (params.previewOutput ??
                  confirmation.previewJson) as Prisma.InputJsonValue,
                expiresAt: confirmation.expiresAt,
              },
              select: { id: true },
            });
            approvalId = created.id;
          }

          await tx.workflow.updateMany({
            where: {
              id: params.workflowId,
              status: "EXECUTING",
            },
            data: {
              status: "AWAITING_APPROVAL",
              version: { increment: 1 },
            },
          });

          await tx.auditLog.create({
            data: {
              workflowId: params.workflowId,
              actorUserId: params.actor.userId,
              correlationId: params.correlationId,
              eventType: "WORKFLOW_APPROVAL_REQUESTED",
              actorRole: params.actor.role,
              actionId: params.actionId,
              targetEntity: "WorkflowApproval",
              targetId: approvalId ?? params.executionId,
              outcome: "INFO",
              detailsJson: {
                executionId: params.executionId,
                logicalStepId: params.logicalStepId,
                confirmationId: params.confirmationId,
                planHash: params.planHash,
              },
            },
          });
        });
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
          const updatedExec = await tx.workflowExecution.updateMany({
            where: {
              id: params.executionId,
              claimToken: params.claimToken,
              status: { in: ["CLAIMED", "RUNNING"] },
            },
            data: {
              status: params.executionStatus,
              pausedAtStepId: params.pausedAtStepId,
              failureCategory: params.failureCategory ?? null,
              failureCode: params.failureCode ?? null,
              failureMessage: params.failureMessage ?? null,
              completedAt: params.executionStatus === "PAUSED_FOR_APPROVAL" ? null : now,
            },
          });

          if (updatedExec.count === 0) {
            throw new ExecutionError({
              statusCode: 409,
              code: EXECUTION_ERROR_CODES.EXECUTION_CLAIM_CONFLICT,
              message:
                "Stale execution worker attempted to finalize an already-finalized or superseded execution.",
              classification: "CONFLICT",
              outcome: "NOT_EXECUTED",
            });
          }

          await tx.workflow.updateMany({
            where: {
              id: params.workflowId,
              status: "EXECUTING",
            },
            data: {
              status: params.workflowStatus,
              failureCategory: params.failureCategory ?? null,
              failureCode: params.failureCode ?? null,
              failureMessage: params.failureMessage ?? null,
              version: { increment: 1 },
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
