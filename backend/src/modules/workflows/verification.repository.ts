import crypto from "node:crypto";
import {
  VERIFICATION_ERROR_CODES,
  type VerificationStatusDto,
  type VerificationStrategyName,
  type WorkflowStepVerificationDto,
  type WorkflowVerificationRunDto,
} from "@intentflow/shared";
import type { WorkflowVerificationEvaluation } from "../../engines/verification/verification.engine.js";
import { VerificationError } from "../../engines/verification/verification.errors.js";
import type { AuthenticatedUser } from "../../engines/permissions/permission.types.js";
import type {
  Prisma,
  PrismaClient,
  WorkflowStatus,
  WorkflowStepVerification,
  WorkflowVerification,
} from "../../generated/prisma/client.js";

function mapStepVerificationDto(row: WorkflowStepVerification): WorkflowStepVerificationDto {
  return {
    id: row.id,
    verificationRunId: row.verificationRunId,
    workflowId: row.workflowId,
    executionId: row.executionId,
    planHash: row.planHash,
    planVersion: row.planVersion,
    logicalStepId: row.logicalStepId,
    actionId: row.actionId,
    strategy: row.strategy as VerificationStrategyName,
    requiredGoal: row.requiredGoal,
    status: row.status as VerificationStatusDto,
    expectedState: (row.expectedStateJson ?? {}) as Record<string, unknown>,
    observedState: (row.observedStateJson ?? {}) as Record<string, unknown>,
    operationRef: (row.operationRefJson ?? null) as Record<string, unknown> | null,
    explanation: row.explanation,
    observedAt: row.observedAt.toISOString(),
  };
}

function mapVerificationRunDto(
  run: WorkflowVerification & { checks: WorkflowStepVerification[] },
  workflowStatus: string,
): WorkflowVerificationRunDto {
  return {
    id: run.id,
    workflowId: run.workflowId,
    executionId: run.executionId,
    planHash: run.planHash,
    planVersion: run.planVersion,
    status: run.status as VerificationStatusDto,
    allMandatoryGoalsSatisfied: run.allMandatoryGoalsSatisfied,
    summary: run.summary,
    requiredGoals: (run.requiredGoalsJson ?? []) as string[],
    verifiedGoals: (run.verifiedGoalsJson ?? []) as string[],
    mismatchedGoals: (run.mismatchedGoalsJson ?? []) as string[],
    inconclusiveChecks: (run.inconclusiveChecksJson ?? []) as string[],
    workflowStatus,
    startedAt: run.startedAt.toISOString(),
    completedAt: run.completedAt ? run.completedAt.toISOString() : null,
    checks: run.checks.map(mapStepVerificationDto),
  };
}

export class VerificationRepository {
  private readonly prisma: PrismaClient;

  constructor(prisma: PrismaClient) {
    this.prisma = prisma;
  }

  async getLatestVerification(params: {
    workflowId: string;
    actor: AuthenticatedUser;
    canReadAll: boolean;
  }): Promise<WorkflowVerificationRunDto> {
    const workflow = await this.prisma.workflow.findUnique({
      where: { id: params.workflowId },
      select: { id: true, ownerUserId: true, status: true },
    });
    if (!workflow) {
      throw new VerificationError(
        404,
        VERIFICATION_ERROR_CODES.VERIFICATION_NOT_FOUND,
        "Workflow not found.",
      );
    }
    if (workflow.ownerUserId !== params.actor.userId && !params.canReadAll) {
      throw new VerificationError(
        403,
        VERIFICATION_ERROR_CODES.VERIFICATION_ACCESS_DENIED,
        "You do not have permission to view verification results for this workflow.",
      );
    }

    const latest = await this.prisma.workflowVerification.findFirst({
      where: { workflowId: params.workflowId },
      orderBy: { createdAt: "desc" },
      include: { checks: { orderBy: { createdAt: "asc" } } },
    });
    if (!latest) {
      throw new VerificationError(
        404,
        VERIFICATION_ERROR_CODES.VERIFICATION_NOT_FOUND,
        "No verification run found for this workflow.",
      );
    }
    return mapVerificationRunDto(latest, workflow.status);
  }

  async persistAndFinalizeVerification(params: {
    workflowId: string;
    executionId: string;
    planHash: string;
    planVersion: number;
    expectedWorkflowVersion: number;
    claimToken: string | null;
    actor: AuthenticatedUser;
    correlationId: string;
    evaluation: WorkflowVerificationEvaluation;
  }): Promise<WorkflowVerificationRunDto> {
    const now = new Date();
    const runId = crypto.randomUUID();

    return this.prisma.$transaction(async (tx) => {
      const workflow = await tx.workflow.findUnique({
        where: { id: params.workflowId },
        select: { id: true, ownerUserId: true, status: true, version: true },
      });
      if (!workflow) {
        throw new VerificationError(
          404,
          VERIFICATION_ERROR_CODES.VERIFICATION_NOT_FOUND,
          "Workflow not found.",
        );
      }
      if (workflow.ownerUserId !== params.actor.userId) {
        throw new VerificationError(
          403,
          VERIFICATION_ERROR_CODES.VERIFICATION_ACCESS_DENIED,
          "Only the workflow owner may finalize verification.",
        );
      }
      if (workflow.version !== params.expectedWorkflowVersion) {
        throw new VerificationError(
          409,
          VERIFICATION_ERROR_CODES.VERIFICATION_CLAIM_CONFLICT,
          "Workflow version changed concurrently during verification.",
        );
      }
      if (workflow.status === "CANCELLED") {
        throw new VerificationError(
          409,
          VERIFICATION_ERROR_CODES.VERIFICATION_INVALID_STATE,
          "Cancelled workflows cannot be marked verified or completed.",
        );
      }

      const latestExecution = await tx.workflowExecution.findFirst({
        where: { workflowId: params.workflowId },
        orderBy: { createdAt: "desc" },
        select: { id: true, planHash: true, planVersion: true, claimToken: true },
      });
      if (
        !latestExecution ||
        latestExecution.id !== params.executionId ||
        latestExecution.planHash !== params.planHash ||
        latestExecution.planVersion !== params.planVersion ||
        latestExecution.claimToken !== params.claimToken
      ) {
        throw new VerificationError(
          409,
          VERIFICATION_ERROR_CODES.VERIFICATION_CLAIM_CONFLICT,
          "Stale or obsolete execution/plan/claim cannot finalize workflow verification.",
        );
      }

      const pendingApprovals = await tx.workflowApproval.count({
        where: { workflowId: params.workflowId, status: { in: ["PENDING", "APPROVED"] } },
      });
      const openClarifications = await tx.workflowClarification.count({
        where: { workflowId: params.workflowId, status: { in: ["OPEN", "PARTIALLY_ANSWERED"] } },
      });

      const canComplete =
        params.evaluation.allMandatoryGoalsSatisfied &&
        pendingApprovals === 0 &&
        openClarifications === 0;

      const finalWorkflowStatus: WorkflowStatus = canComplete
        ? "COMPLETED"
        : params.evaluation.status === "MISMATCH"
          ? "FAILED"
          : "BLOCKED";

      const run = await tx.workflowVerification.create({
        data: {
          id: runId,
          workflowId: params.workflowId,
          executionId: params.executionId,
          planHash: params.planHash,
          planVersion: params.planVersion,
          status: params.evaluation.status,
          allMandatoryGoalsSatisfied: canComplete,
          summary: params.evaluation.summary,
          requiredGoalsJson: params.evaluation.requiredGoals as Prisma.InputJsonValue,
          verifiedGoalsJson: params.evaluation.verifiedGoals as Prisma.InputJsonValue,
          mismatchedGoalsJson: params.evaluation.mismatchedGoals as Prisma.InputJsonValue,
          inconclusiveChecksJson: params.evaluation.inconclusiveChecks as Prisma.InputJsonValue,
          claimToken: params.claimToken,
          startedAt: now,
          completedAt: now,
          checks: {
            create: params.evaluation.checks.map((chk) => ({
              id: crypto.randomUUID(),
              workflowId: params.workflowId,
              executionId: params.executionId,
              planHash: params.planHash,
              planVersion: params.planVersion,
              logicalStepId: chk.logicalStepId,
              actionId: chk.actionId,
              strategy: chk.strategy,
              requiredGoal: chk.requiredGoal,
              status: chk.outcome.status,
              expectedStateJson: chk.outcome.expectedState as Prisma.InputJsonValue,
              observedStateJson: chk.outcome.observedState as Prisma.InputJsonValue,
              operationRefJson: (chk.outcome.operationRef ?? undefined) as
                Prisma.InputJsonValue | undefined,
              explanation: chk.outcome.explanation,
              observedAt: chk.observedAt,
            })),
          },
        },
        include: { checks: { orderBy: { createdAt: "asc" } } },
      });

      const wfUpdated = await tx.workflow.updateMany({
        where: {
          id: params.workflowId,
          version: params.expectedWorkflowVersion,
          status: { not: "CANCELLED" },
        },
        data: {
          status: finalWorkflowStatus,
          verificationStatus: params.evaluation.status,
          verificationEvidenceJson: {
            verificationRunId: run.id,
            executionId: params.executionId,
            planHash: params.planHash,
            planVersion: params.planVersion,
            summary: params.evaluation.summary,
            verifiedAt: now.toISOString(),
          } as Prisma.InputJsonValue,
          ...(finalWorkflowStatus === "FAILED"
            ? {
                failureCategory: "BUSINESS_POSTCONDITION_MISMATCH",
                failureCode: VERIFICATION_ERROR_CODES.VERIFICATION_MISMATCH,
                failureMessage: params.evaluation.summary,
              }
            : {}),
          completedAt: canComplete ? now : null,
          version: { increment: 1 },
        },
      });
      if (wfUpdated.count !== 1) {
        throw new VerificationError(
          409,
          VERIFICATION_ERROR_CODES.VERIFICATION_CLAIM_CONFLICT,
          "Concurrent workflow update prevented verification finalization.",
        );
      }

      await tx.auditLog.create({
        data: {
          workflowId: params.workflowId,
          actorUserId: params.actor.userId,
          correlationId: params.correlationId,
          eventType: canComplete
            ? "WORKFLOW_VERIFIED_AND_COMPLETED"
            : "WORKFLOW_VERIFICATION_FAILED",
          actorRole: params.actor.role,
          targetEntity: "WorkflowVerification",
          targetId: run.id,
          outcome: canComplete ? "SUCCEEDED" : "FAILED",
          detailsJson: {
            executionId: params.executionId,
            planHash: params.planHash,
            planVersion: params.planVersion,
            verificationStatus: params.evaluation.status,
            finalWorkflowStatus,
            checkCount: run.checks.length,
          },
        },
      });

      return mapVerificationRunDto(run, finalWorkflowStatus);
    });
  }
}
