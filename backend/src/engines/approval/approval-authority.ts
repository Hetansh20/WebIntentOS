import { ACTION_ERROR_CODES, APPROVAL_ERROR_CODES, type ActionId } from "@intentflow/shared";
import { createInternalTxToken, revokeInternalTxToken } from "../../business/tx-bridge.js";
import type { Prisma, PrismaClient } from "../../generated/prisma/client.js";
import { ActionRegistryError } from "../action-registry/action-registry.errors.js";
import type { ActionExecutionContext, ApprovalAuthority } from "../action-registry/action.types.js";

export class DatabaseApprovalAuthority implements ApprovalAuthority {
  private readonly prisma: PrismaClient;

  constructor(prisma: PrismaClient) {
    this.prisma = prisma;
  }

  async assertApproved(params: {
    actionId: ActionId;
    validatedInput: unknown;
    ctx: ActionExecutionContext;
  }): Promise<void> {
    const inputObj = params.validatedInput as { mode?: string; confirmationId?: string } | null;
    if (!inputObj || inputObj.mode !== "EXECUTE") {
      return;
    }

    const { ctx } = params;
    if (
      !ctx.approvalEvidenceId ||
      !ctx.workflowId ||
      !ctx.executionId ||
      !ctx.claimToken ||
      !ctx.planHash ||
      ctx.planVersion === undefined ||
      !ctx.stepId ||
      !ctx.workflowStepId ||
      !inputObj.confirmationId
    ) {
      throw new ActionRegistryError({
        statusCode: 403,
        code: ACTION_ERROR_CODES.ACTION_APPROVAL_REQUIRED,
        message: `Execution of '${params.actionId}' requires complete workflow, execution, claim, step, confirmation, and approval bindings.`,
        classification: "AUTHORIZATION",
        executionOutcome: "NOT_EXECUTED",
      });
    }

    const now = new Date();
    const approval = await this.prisma.workflowApproval.findFirst({
      where: {
        id: ctx.approvalEvidenceId,
        workflowId: ctx.workflowId,
        executionId: ctx.executionId,
        planHash: ctx.planHash,
        planVersion: ctx.planVersion,
        logicalStepId: ctx.stepId,
        workflowStepId: ctx.workflowStepId,
        actionId: params.actionId,
        confirmationId: inputObj.confirmationId,
        status: "APPROVED",
        decidedByUserId: { not: null },
        consumedAt: null,
        expiresAt: { gt: now },
        workflow: {
          ownerUserId: ctx.actor.userId,
        },
      },
      select: { id: true },
    });

    if (!approval) {
      throw new ActionRegistryError({
        statusCode: 403,
        code: ACTION_ERROR_CODES.ACTION_APPROVAL_REQUIRED,
        message: `No valid, unexpired, unconsumed approval exists for '${params.actionId}' at step '${ctx.stepId}'.`,
        classification: "AUTHORIZATION",
        executionOutcome: "NOT_EXECUTED",
      });
    }
  }

  async executeWithinApprovedTransaction<TOutput>(params: {
    actionId: ActionId;
    validatedInput: unknown;
    ctx: ActionExecutionContext;
    invokeHandler: (txCtx: ActionExecutionContext) => Promise<TOutput>;
  }): Promise<TOutput> {
    const inputObj = params.validatedInput as { mode?: string; confirmationId?: string } | null;
    if (!inputObj || inputObj.mode !== "EXECUTE" || !inputObj.confirmationId) {
      throw new ActionRegistryError({
        statusCode: 403,
        code: ACTION_ERROR_CODES.ACTION_APPROVAL_REQUIRED,
        message: `EXECUTE mode with valid confirmationId is required for '${params.actionId}'.`,
        classification: "AUTHORIZATION",
        executionOutcome: "NOT_EXECUTED",
      });
    }

    const { ctx } = params;
    const confirmationId = inputObj.confirmationId;

    return this.prisma.$transaction(async (tx) => {
      const now = new Date();

      const activeExecution = await tx.workflowExecution.findFirst({
        where: {
          id: ctx.executionId,
          workflowId: ctx.workflowId,
          claimToken: ctx.claimToken,
          planHash: ctx.planHash,
          planVersion: ctx.planVersion,
          cancelRequestedAt: null,
          status: { in: ["CLAIMED", "RUNNING"] },
          workflow: { status: { not: "CANCELLED" } },
        },
        select: { id: true },
      });
      if (!activeExecution) {
        throw new ActionRegistryError({
          statusCode: 409,
          code: ACTION_ERROR_CODES.ACTION_CONFLICT,
          message: "Stale or inactive execution claim cannot consume approval.",
          classification: "CONFLICT",
          executionOutcome: "NOT_EXECUTED",
        });
      }

      const approval = await tx.workflowApproval.findFirst({
        where: {
          id: ctx.approvalEvidenceId,
          workflowId: ctx.workflowId,
          executionId: ctx.executionId,
          planHash: ctx.planHash,
          planVersion: ctx.planVersion,
          logicalStepId: ctx.stepId,
          workflowStepId: ctx.workflowStepId,
          actionId: params.actionId,
          confirmationId,
          workflow: {
            ownerUserId: ctx.actor.userId,
          },
        },
      });

      if (!approval) {
        throw new ActionRegistryError({
          statusCode: 403,
          code: ACTION_ERROR_CODES.ACTION_APPROVAL_REQUIRED,
          message:
            "Approval record does not match workflow, execution, step, plan, or confirmation.",
          classification: "AUTHORIZATION",
          executionOutcome: "NOT_EXECUTED",
        });
      }
      if (approval.status === "CONSUMED" || approval.consumedAt !== null) {
        throw new ActionRegistryError({
          statusCode: 409,
          code: ACTION_ERROR_CODES.ACTION_CONFLICT,
          message: "Approval has already been consumed.",
          classification: "CONFLICT",
          executionOutcome: "NOT_EXECUTED",
          details: { approvalCode: APPROVAL_ERROR_CODES.APPROVAL_ALREADY_CONSUMED },
        });
      }
      if (approval.status !== "APPROVED" || !approval.decidedByUserId) {
        throw new ActionRegistryError({
          statusCode: 403,
          code: ACTION_ERROR_CODES.ACTION_APPROVAL_REQUIRED,
          message: `Approval status '${approval.status}' cannot authorize execution.`,
          classification: "AUTHORIZATION",
          executionOutcome: "NOT_EXECUTED",
        });
      }
      if (approval.expiresAt.getTime() <= now.getTime()) {
        throw new ActionRegistryError({
          statusCode: 410,
          code: ACTION_ERROR_CODES.ACTION_APPROVAL_REQUIRED,
          message: "Approval has expired.",
          classification: "AUTHORIZATION",
          executionOutcome: "NOT_EXECUTED",
          details: { approvalCode: APPROVAL_ERROR_CODES.APPROVAL_EXPIRED },
        });
      }

      const consumed = await tx.workflowApproval.updateMany({
        where: {
          id: approval.id,
          status: "APPROVED",
          consumedAt: null,
          decisionVersion: approval.decisionVersion,
          expiresAt: { gt: now },
        },
        data: {
          status: "CONSUMED",
          consumedAt: now,
          consumedByExecutionId: ctx.executionId ?? null,
          consumedByAttemptId: ctx.attemptId ?? null,
          decisionVersion: { increment: 1 },
        },
      });
      if (consumed.count !== 1) {
        throw new ActionRegistryError({
          statusCode: 409,
          code: ACTION_ERROR_CODES.ACTION_CONFLICT,
          message: "Concurrent approval consumption conflict.",
          classification: "CONFLICT",
          executionOutcome: "NOT_EXECUTED",
          details: { approvalCode: APPROVAL_ERROR_CODES.APPROVAL_ALREADY_CONSUMED },
        });
      }

      const txToken = createInternalTxToken(tx);
      const txCtx: ActionExecutionContext = Object.freeze({
        ...ctx,
        txToken,
      });

      let result: TOutput;
      try {
        result = await params.invokeHandler(txCtx);
      } finally {
        revokeInternalTxToken(txToken);
      }

      await tx.workflowApproval.update({
        where: { id: approval.id },
        data: {
          resultJson: result as Prisma.InputJsonValue,
        },
      });

      await tx.auditLog.create({
        data: {
          workflowId: ctx.workflowId,
          actorUserId: ctx.actor.userId,
          correlationId: ctx.correlationId,
          eventType: "WORKFLOW_APPROVAL_CONSUMED_AND_EXECUTED",
          actorRole: ctx.actor.role,
          actionId: params.actionId,
          targetEntity: "WorkflowApproval",
          targetId: approval.id,
          outcome: "SUCCEEDED",
          detailsJson: {
            executionId: ctx.executionId,
            logicalStepId: ctx.stepId,
            confirmationId,
            planHash: ctx.planHash,
          },
        },
      });

      return result;
    });
  }
}
