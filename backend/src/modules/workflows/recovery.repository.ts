import {
  RECOVERY_ERROR_CODES,
  type FailureCategory,
  type ReconciliationStatusDto,
  type RecoveryDecisionDto,
  type RecoveryStatusDto,
  type WorkflowRecoveryAttemptDto,
} from "@intentflow/shared";
import { RecoveryError } from "../../engines/recovery/recovery.errors.js";
import type { AuthenticatedUser } from "../../engines/permissions/permission.types.js";
import type {
  Prisma,
  PrismaClient,
  WorkflowRecoveryAttempt,
} from "../../generated/prisma/client.js";

function mapRecoveryAttemptDto(row: WorkflowRecoveryAttempt): WorkflowRecoveryAttemptDto {
  return {
    id: row.id,
    workflowId: row.workflowId,
    executionId: row.executionId,
    planHash: row.planHash,
    planVersion: row.planVersion,
    logicalStepId: row.logicalStepId,
    workflowStepId: row.workflowStepId,
    failedAttemptId: row.failedAttemptId,
    actionId: row.actionId,
    attemptNumber: row.attemptNumber,
    maxAttempts: row.maxAttempts,
    failureCategory: row.failureCategory as FailureCategory,
    outcomeClassification: row.outcomeClassification,
    decision: row.decision as RecoveryDecisionDto,
    status: row.status as RecoveryStatusDto,
    reason: row.reason,
    reconciliationStatus: (row.reconciliationStatus ?? null) as ReconciliationStatusDto | null,
    nextRetryAt: row.nextRetryAt ? row.nextRetryAt.toISOString() : null,
    backoffMs: row.backoffMs,
    resolvedAt: row.resolvedAt ? row.resolvedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export class RecoveryRepository {
  private readonly prisma: PrismaClient;

  constructor(prisma: PrismaClient) {
    this.prisma = prisma;
  }

  async listRecoveryAttempts(params: {
    workflowId: string;
    actor: AuthenticatedUser;
    canReadAll: boolean;
  }): Promise<{
    workflowStatus: string;
    executionId: string | null;
    attempts: WorkflowRecoveryAttemptDto[];
  }> {
    const workflow = await this.prisma.workflow.findUnique({
      where: { id: params.workflowId },
      select: { id: true, ownerUserId: true, status: true },
    });
    if (!workflow) {
      throw new RecoveryError(404, RECOVERY_ERROR_CODES.RECOVERY_NOT_FOUND, "Workflow not found.");
    }
    if (workflow.ownerUserId !== params.actor.userId && !params.canReadAll) {
      throw new RecoveryError(
        403,
        RECOVERY_ERROR_CODES.RECOVERY_ACCESS_DENIED,
        "You do not have permission to inspect recovery state for this workflow.",
      );
    }

    const latestExec = await this.prisma.workflowExecution.findFirst({
      where: { workflowId: params.workflowId },
      orderBy: { createdAt: "desc" },
      select: { id: true },
    });

    const rows = await this.prisma.workflowRecoveryAttempt.findMany({
      where: { workflowId: params.workflowId },
      orderBy: { createdAt: "desc" },
    });

    return {
      workflowStatus: workflow.status,
      executionId: latestExec?.id ?? null,
      attempts: rows.map(mapRecoveryAttemptDto),
    };
  }

  async recordRecoveryAttempt(params: {
    id: string;
    workflowId: string;
    executionId: string;
    planHash: string;
    planVersion: number;
    logicalStepId: string;
    workflowStepId: string | null;
    failedAttemptId: string | null;
    actionId: string;
    attemptNumber: number;
    maxAttempts: number;
    failureCategory: FailureCategory;
    outcomeClassification: string;
    decision: RecoveryDecisionDto;
    status: RecoveryStatusDto;
    reason: string;
    reconciliationStatus: ReconciliationStatusDto | null;
    reconciliationEvidenceJson?: Record<string, unknown>;
    claimToken?: string | null;
    nextRetryAt?: Date | null;
    backoffMs?: number | null;
    resolvedAt?: Date | null;
    actor: AuthenticatedUser;
    correlationId: string;
    auditEventType: string;
  }): Promise<WorkflowRecoveryAttemptDto> {
    return this.prisma.$transaction(async (tx) => {
      const created = await tx.workflowRecoveryAttempt.create({
        data: {
          id: params.id,
          workflowId: params.workflowId,
          executionId: params.executionId,
          planHash: params.planHash,
          planVersion: params.planVersion,
          logicalStepId: params.logicalStepId,
          workflowStepId: params.workflowStepId,
          failedAttemptId: params.failedAttemptId,
          actionId: params.actionId,
          attemptNumber: params.attemptNumber,
          maxAttempts: params.maxAttempts,
          failureCategory: params.failureCategory,
          outcomeClassification: params.outcomeClassification,
          decision: params.decision,
          status: params.status,
          reason: params.reason,
          reconciliationStatus: params.reconciliationStatus,
          reconciliationEvidenceJson: (params.reconciliationEvidenceJson ?? undefined) as
            Prisma.InputJsonValue | undefined,
          claimToken: params.claimToken ?? null,
          nextRetryAt: params.nextRetryAt ?? null,
          backoffMs: params.backoffMs ?? null,
          resolvedAt: params.resolvedAt ?? null,
        },
      });

      await tx.auditLog.create({
        data: {
          workflowId: params.workflowId,
          actorUserId: params.actor.userId,
          correlationId: params.correlationId,
          eventType: params.auditEventType,
          actorRole: params.actor.role,
          actionId: params.actionId,
          targetEntity: "WorkflowRecoveryAttempt",
          targetId: created.id,
          outcome: params.status === "SUCCEEDED" ? "SUCCEEDED" : "FAILED",
          detailsJson: {
            executionId: params.executionId,
            logicalStepId: params.logicalStepId,
            decision: params.decision,
            failureCategory: params.failureCategory,
            reconciliationStatus: params.reconciliationStatus,
          },
        },
      });

      return mapRecoveryAttemptDto(created);
    });
  }

  async applyReconciledStepOutput(params: {
    workflowId: string;
    executionId: string;
    claimToken: string;
    planHash: string;
    planVersion: number;
    workflowStepId: string;
    failedAttemptId: string;
    recoveredOutput: Record<string, unknown>;
  }): Promise<void> {
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      const exec = await tx.workflowExecution.findFirst({
        where: {
          id: params.executionId,
          workflowId: params.workflowId,
          claimToken: params.claimToken,
          planHash: params.planHash,
          planVersion: params.planVersion,
          status: "PAUSED_FOR_APPROVAL",
        },
        select: { id: true },
      });
      if (!exec) {
        throw new RecoveryError(
          409,
          RECOVERY_ERROR_CODES.RECOVERY_CLAIM_CONFLICT,
          "Stale recovery claim rejected before applying reconciled output.",
        );
      }

      const attemptUpdated = await tx.workflowStepAttempt.updateMany({
        where: {
          id: params.failedAttemptId,
          executionId: params.executionId,
          workflowStepId: params.workflowStepId,
          OR: [
            { status: "FAILED" },
            { outcome: { in: ["OUTCOME_UNKNOWN", "COMMITTED_OUTPUT_INVALID"] } },
          ],
        },
        data: {
          status: "SUCCEEDED",
          outcome: "SUCCEEDED",
          outputJson: params.recoveredOutput as Prisma.InputJsonValue,
          reconciliationRequired: false,
          errorCode: null,
          errorCategory: null,
          errorMessage: null,
          completedAt: now,
        },
      });
      if (attemptUpdated.count !== 1) {
        throw new RecoveryError(
          409,
          RECOVERY_ERROR_CODES.RECOVERY_CLAIM_CONFLICT,
          "Attempt state changed concurrently during reconciliation.",
        );
      }

      await tx.workflowStep.update({
        where: { id: params.workflowStepId },
        data: {
          status: "SUCCEEDED",
          outputJson: params.recoveredOutput as Prisma.InputJsonValue,
          errorMessage: null,
          completedAt: now,
        },
      });
    });
  }

  async claimRecoveryForExecution(params: {
    workflowId: string;
    executionId: string;
    actorUserId: string;
    newClaimToken: string;
  }): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const wfUpdated = await tx.workflow.updateMany({
        where: {
          id: params.workflowId,
          ownerUserId: params.actorUserId,
          status: { in: ["FAILED", "BLOCKED", "RECOVERING", "VERIFYING"] },
        },
        data: {
          status: "RECOVERING",
          failureCategory: null,
          failureCode: null,
          failureMessage: null,
          version: { increment: 1 },
        },
      });
      if (wfUpdated.count !== 1) {
        throw new RecoveryError(
          409,
          RECOVERY_ERROR_CODES.RECOVERY_INVALID_STATE,
          "Workflow is not in a recoverable state.",
        );
      }

      const execUpdated = await tx.workflowExecution.updateMany({
        where: {
          id: params.executionId,
          workflowId: params.workflowId,
          cancelRequestedAt: null,
          status: { in: ["FAILED", "OUTCOME_UNKNOWN", "AWAITING_VERIFICATION"] },
        },
        data: {
          status: "PAUSED_FOR_APPROVAL",
          claimToken: params.newClaimToken,
        },
      });
      if (execUpdated.count !== 1) {
        throw new RecoveryError(
          409,
          RECOVERY_ERROR_CODES.RECOVERY_CLAIM_CONFLICT,
          "Execution could not be claimed for recovery (active, cancelled, or concurrently recovered).",
        );
      }
    });
  }
}
