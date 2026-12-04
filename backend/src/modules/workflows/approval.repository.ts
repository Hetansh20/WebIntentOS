import {
  APPROVAL_ERROR_CODES,
  type ApprovalStatusDto,
  type WorkflowApprovalDto,
} from "@intentflow/shared";
import { ApprovalError } from "../../engines/approval/approval.errors.js";
import { assertValidApprovalTransition } from "../../engines/approval/approval-state-machine.js";
import type { AuthenticatedUser } from "../../engines/permissions/permission.types.js";
import type { Prisma, PrismaClient, WorkflowApproval } from "../../generated/prisma/client.js";

function mapApprovalDto(row: WorkflowApproval): WorkflowApprovalDto {
  return {
    id: row.id,
    workflowId: row.workflowId,
    executionId: row.executionId,
    planHash: row.planHash,
    planVersion: row.planVersion,
    logicalStepId: row.logicalStepId,
    workflowStepId: row.workflowStepId,
    requestedByUserId: row.requestedByUserId,
    decidedByUserId: row.decidedByUserId,
    status: row.status as ApprovalStatusDto,
    decisionVersion: row.decisionVersion,
    actionId: row.actionId,
    actionVersion: row.actionVersion,
    confirmationId: row.confirmationId,
    payloadHash: row.payloadHash,
    snapshotHash: row.snapshotHash,
    preview: (row.previewJson ?? {}) as Record<string, unknown>,
    result: (row.resultJson ?? null) as Record<string, unknown> | null,
    expiresAt: row.expiresAt.toISOString(),
    decidedAt: row.decidedAt ? row.decidedAt.toISOString() : null,
    consumedAt: row.consumedAt ? row.consumedAt.toISOString() : null,
    decisionComment: row.decisionComment,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export class ApprovalRepository {
  private readonly prisma: PrismaClient;

  constructor(prisma: PrismaClient) {
    this.prisma = prisma;
  }

  async listApprovalsForWorkflow(params: {
    workflowId: string;
    actor: AuthenticatedUser;
    canReadAll: boolean;
  }): Promise<WorkflowApprovalDto[]> {
    const workflow = await this.prisma.workflow.findUnique({
      where: { id: params.workflowId },
      select: { id: true, ownerUserId: true },
    });
    if (!workflow) {
      throw new ApprovalError(404, APPROVAL_ERROR_CODES.APPROVAL_NOT_FOUND, "Workflow not found.");
    }
    if (workflow.ownerUserId !== params.actor.userId && !params.canReadAll) {
      throw new ApprovalError(
        403,
        APPROVAL_ERROR_CODES.APPROVAL_ACCESS_DENIED,
        "You do not have permission to view approvals for this workflow.",
      );
    }

    const rows = await this.prisma.workflowApproval.findMany({
      where: { workflowId: params.workflowId },
      orderBy: { createdAt: "desc" },
    });
    return rows.map(mapApprovalDto);
  }

  async getApprovalById(params: {
    workflowId: string;
    approvalId: string;
    actor: AuthenticatedUser;
    canReadAll: boolean;
  }): Promise<WorkflowApprovalDto> {
    const row = await this.prisma.workflowApproval.findFirst({
      where: { id: params.approvalId, workflowId: params.workflowId },
      include: { workflow: { select: { ownerUserId: true } } },
    });
    if (!row) {
      throw new ApprovalError(404, APPROVAL_ERROR_CODES.APPROVAL_NOT_FOUND, "Approval not found.");
    }
    if (row.workflow.ownerUserId !== params.actor.userId && !params.canReadAll) {
      throw new ApprovalError(
        403,
        APPROVAL_ERROR_CODES.APPROVAL_ACCESS_DENIED,
        "You do not have permission to view this approval.",
      );
    }
    return mapApprovalDto(row);
  }

  async approvePendingApproval(params: {
    workflowId: string;
    approvalId?: string;
    expectedDecisionVersion: number;
    expectedPayloadHash: string;
    expectedSnapshotHash: string;
    comment?: string;
    actor: AuthenticatedUser;
    correlationId: string;
    assertActionAuthorized: (actionId: string, confirmationId: string) => void;
  }): Promise<{ approval: WorkflowApprovalDto; workflowStatus: string }> {
    const now = new Date();
    return this.prisma.$transaction(async (tx) => {
      const workflow = await tx.workflow.findUnique({
        where: { id: params.workflowId },
        select: { id: true, ownerUserId: true, status: true },
      });
      if (!workflow) {
        throw new ApprovalError(
          404,
          APPROVAL_ERROR_CODES.APPROVAL_NOT_FOUND,
          "Workflow not found.",
        );
      }
      if (workflow.ownerUserId !== params.actor.userId) {
        await tx.auditLog.create({
          data: {
            workflowId: workflow.id,
            actorUserId: params.actor.userId,
            correlationId: params.correlationId,
            eventType: "WORKFLOW_APPROVAL_DENIED",
            actorRole: params.actor.role,
            targetEntity: "Workflow",
            targetId: workflow.id,
            outcome: "DENIED",
            detailsJson: { reason: "WORKFLOW_OWNERSHIP_MISMATCH" },
          },
        });
        throw new ApprovalError(
          403,
          APPROVAL_ERROR_CODES.APPROVAL_ACCESS_DENIED,
          "You do not have permission to approve this workflow.",
        );
      }

      if (workflow.status !== "AWAITING_APPROVAL") {
        throw new ApprovalError(
          409,
          APPROVAL_ERROR_CODES.APPROVAL_NOT_PENDING,
          `Workflow status '${workflow.status}' is not awaiting approval.`,
        );
      }

      const approval = await tx.workflowApproval.findFirst({
        where: {
          workflowId: params.workflowId,
          ...(params.approvalId ? { id: params.approvalId } : {}),
        },
        orderBy: { createdAt: "desc" },
      });

      if (!approval) {
        throw new ApprovalError(
          404,
          APPROVAL_ERROR_CODES.APPROVAL_NOT_FOUND,
          "No approval request found for this workflow.",
        );
      }

      assertValidApprovalTransition(approval.status as ApprovalStatusDto, "APPROVED");

      if (approval.expiresAt.getTime() <= now.getTime()) {
        await this.prisma.workflowApproval.updateMany({
          where: { id: approval.id, status: "PENDING" },
          data: { status: "EXPIRED" },
        });
        throw new ApprovalError(
          410,
          APPROVAL_ERROR_CODES.APPROVAL_EXPIRED,
          "Approval request has expired. Generate a fresh preview.",
        );
      }

      if (approval.decisionVersion !== params.expectedDecisionVersion) {
        throw new ApprovalError(
          409,
          APPROVAL_ERROR_CODES.APPROVAL_VERSION_CONFLICT,
          `Approval decisionVersion mismatch: expected ${params.expectedDecisionVersion}, found ${approval.decisionVersion}.`,
        );
      }

      if (approval.payloadHash !== params.expectedPayloadHash) {
        throw new ApprovalError(
          409,
          APPROVAL_ERROR_CODES.APPROVAL_PAYLOAD_MISMATCH,
          "Approval payloadHash does not match the prepared operation.",
        );
      }

      if (approval.snapshotHash !== params.expectedSnapshotHash) {
        throw new ApprovalError(
          409,
          APPROVAL_ERROR_CODES.APPROVAL_SNAPSHOT_STALE,
          "Approval snapshotHash does not match the prepared resource snapshot.",
        );
      }

      if (!approval.confirmationId) {
        throw new ApprovalError(
          409,
          APPROVAL_ERROR_CODES.APPROVAL_CONFIRMATION_MISSING,
          "Approval is missing a bound OperationConfirmation.",
        );
      }

      const confirmation = await tx.operationConfirmation.findFirst({
        where: {
          id: approval.confirmationId,
          workflowId: params.workflowId,
          status: "PENDING",
          expiresAt: { gt: now },
        },
      });
      if (!confirmation) {
        throw new ApprovalError(
          410,
          APPROVAL_ERROR_CODES.APPROVAL_EXPIRED,
          "Bound OperationConfirmation is missing, consumed, or expired.",
        );
      }

      params.assertActionAuthorized(approval.actionId, approval.confirmationId);

      const updated = await tx.workflowApproval.updateMany({
        where: {
          id: approval.id,
          status: "PENDING",
          decisionVersion: params.expectedDecisionVersion,
          expiresAt: { gt: now },
        },
        data: {
          status: "APPROVED",
          decidedByUserId: params.actor.userId,
          decidedAt: now,
          decisionComment: params.comment ?? null,
          decisionVersion: { increment: 1 },
        },
      });

      if (updated.count !== 1) {
        throw new ApprovalError(
          409,
          APPROVAL_ERROR_CODES.APPROVAL_VERSION_CONFLICT,
          "Approval was decided concurrently.",
        );
      }

      const refreshed = await tx.workflowApproval.findUniqueOrThrow({ where: { id: approval.id } });

      await tx.auditLog.create({
        data: {
          workflowId: workflow.id,
          actorUserId: params.actor.userId,
          correlationId: params.correlationId,
          eventType: "WORKFLOW_APPROVAL_GRANTED",
          actorRole: params.actor.role,
          actionId: approval.actionId,
          targetEntity: "WorkflowApproval",
          targetId: approval.id,
          outcome: "ALLOWED",
          detailsJson: {
            executionId: approval.executionId,
            logicalStepId: approval.logicalStepId,
            confirmationId: approval.confirmationId,
            payloadHash: approval.payloadHash,
          } as Prisma.InputJsonValue,
        },
      });

      return {
        approval: mapApprovalDto(refreshed),
        workflowStatus: workflow.status,
      };
    });
  }

  async rejectPendingApproval(params: {
    workflowId: string;
    approvalId?: string;
    expectedDecisionVersion: number;
    reason: string;
    actor: AuthenticatedUser;
    correlationId: string;
  }): Promise<{ approval: WorkflowApprovalDto; workflowStatus: string }> {
    const now = new Date();
    return this.prisma.$transaction(async (tx) => {
      const workflow = await tx.workflow.findUnique({
        where: { id: params.workflowId },
        select: { id: true, ownerUserId: true, status: true },
      });
      if (!workflow) {
        throw new ApprovalError(
          404,
          APPROVAL_ERROR_CODES.APPROVAL_NOT_FOUND,
          "Workflow not found.",
        );
      }
      if (workflow.ownerUserId !== params.actor.userId) {
        throw new ApprovalError(
          403,
          APPROVAL_ERROR_CODES.APPROVAL_ACCESS_DENIED,
          "You do not have permission to reject this workflow.",
        );
      }

      if (workflow.status !== "AWAITING_APPROVAL") {
        throw new ApprovalError(
          409,
          APPROVAL_ERROR_CODES.APPROVAL_NOT_PENDING,
          `Workflow status '${workflow.status}' is not awaiting approval.`,
        );
      }

      const approval = await tx.workflowApproval.findFirst({
        where: {
          workflowId: params.workflowId,
          ...(params.approvalId ? { id: params.approvalId } : {}),
        },
        orderBy: { createdAt: "desc" },
      });
      if (!approval) {
        throw new ApprovalError(
          404,
          APPROVAL_ERROR_CODES.APPROVAL_NOT_FOUND,
          "No approval request found for this workflow.",
        );
      }

      assertValidApprovalTransition(approval.status as ApprovalStatusDto, "REJECTED");

      if (approval.decisionVersion !== params.expectedDecisionVersion) {
        throw new ApprovalError(
          409,
          APPROVAL_ERROR_CODES.APPROVAL_VERSION_CONFLICT,
          `Approval decisionVersion mismatch: expected ${params.expectedDecisionVersion}, found ${approval.decisionVersion}.`,
        );
      }

      const updated = await tx.workflowApproval.updateMany({
        where: {
          id: approval.id,
          status: "PENDING",
          decisionVersion: params.expectedDecisionVersion,
        },
        data: {
          status: "REJECTED",
          decidedByUserId: params.actor.userId,
          decidedAt: now,
          decisionComment: params.reason,
          decisionVersion: { increment: 1 },
        },
      });
      if (updated.count !== 1) {
        throw new ApprovalError(
          409,
          APPROVAL_ERROR_CODES.APPROVAL_VERSION_CONFLICT,
          "Approval was decided concurrently.",
        );
      }

      if (approval.confirmationId) {
        await tx.operationConfirmation.updateMany({
          where: { id: approval.confirmationId, status: "PENDING" },
          data: { status: "CANCELLED" },
        });
      }

      if (approval.executionId) {
        await tx.workflowExecution.updateMany({
          where: { id: approval.executionId, status: "PAUSED_FOR_APPROVAL" },
          data: {
            status: "CANCELLED",
            cancelRequestedAt: now,
            cancelReason: `Rejected by approver: ${params.reason}`,
            completedAt: now,
          },
        });
      }

      await tx.workflow.updateMany({
        where: { id: params.workflowId, status: "AWAITING_APPROVAL" },
        data: {
          status: "CANCELLED",
          failureCategory: "AUTHORIZATION",
          failureCode: APPROVAL_ERROR_CODES.APPROVAL_REJECTED,
          failureMessage: params.reason,
          version: { increment: 1 },
        },
      });

      const refreshed = await tx.workflowApproval.findUniqueOrThrow({ where: { id: approval.id } });

      await tx.auditLog.create({
        data: {
          workflowId: workflow.id,
          actorUserId: params.actor.userId,
          correlationId: params.correlationId,
          eventType: "WORKFLOW_APPROVAL_REJECTED",
          actorRole: params.actor.role,
          actionId: approval.actionId,
          targetEntity: "WorkflowApproval",
          targetId: approval.id,
          outcome: "DENIED",
          detailsJson: {
            executionId: approval.executionId,
            logicalStepId: approval.logicalStepId,
            reason: params.reason,
          } as Prisma.InputJsonValue,
        },
      });

      return {
        approval: mapApprovalDto(refreshed),
        workflowStatus: "CANCELLED",
      };
    });
  }
}
