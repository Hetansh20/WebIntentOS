import {
  CLARIFICATION_ERROR_CODES,
  type ClarificationAnswerInput,
  type ClarificationQuestion,
  type ClarificationStatusDto,
  type NormalizedIntent,
  type WorkflowClarificationDto,
} from "@intentflow/shared";
import { ClarificationError } from "../../engines/clarification/clarification.errors.js";
import { mergeClarificationAnswers } from "../../engines/clarification/clarification-merger.js";
import { assertValidClarificationTransition } from "../../engines/clarification/clarification-state-machine.js";
import type { AuthenticatedUser } from "../../engines/permissions/permission.types.js";
import type {
  Prisma,
  PrismaClient,
  WorkflowClarification,
  WorkflowStatus,
} from "../../generated/prisma/client.js";

function mapClarificationDto(row: WorkflowClarification): WorkflowClarificationDto {
  return {
    id: row.id,
    workflowId: row.workflowId,
    revision: row.revision,
    status: row.status as ClarificationStatusDto,
    originalObjective: row.originalObjective,
    referenceTimestampIso: row.referenceTimestampIso,
    missingFields: row.missingFields,
    questions: (row.questionsJson ?? []) as unknown as ClarificationQuestion[],
    answers: (row.answersJson ?? []) as unknown as ClarificationAnswerInput[],
    expiresAt: row.expiresAt.toISOString(),
    resolvedAt: row.resolvedAt ? row.resolvedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export class ClarificationRepository {
  private readonly prisma: PrismaClient;

  constructor(prisma: PrismaClient) {
    this.prisma = prisma;
  }

  async listClarificationsForWorkflow(params: {
    workflowId: string;
    actor: AuthenticatedUser;
    canReadAll: boolean;
  }): Promise<WorkflowClarificationDto[]> {
    const workflow = await this.prisma.workflow.findUnique({
      where: { id: params.workflowId },
      select: { id: true, ownerUserId: true },
    });
    if (!workflow) {
      throw new ClarificationError(
        404,
        CLARIFICATION_ERROR_CODES.CLARIFICATION_NOT_FOUND,
        "Workflow not found.",
      );
    }
    if (workflow.ownerUserId !== params.actor.userId && !params.canReadAll) {
      throw new ClarificationError(
        403,
        CLARIFICATION_ERROR_CODES.CLARIFICATION_ENTITY_FORBIDDEN,
        "You do not have permission to view clarifications for this workflow.",
      );
    }

    const rows = await this.prisma.workflowClarification.findMany({
      where: { workflowId: params.workflowId },
      orderBy: { revision: "desc" },
    });
    return rows.map(mapClarificationDto);
  }

  async submitClarificationAnswers(params: {
    workflowId: string;
    clarificationId?: string;
    expectedRevision: number;
    answers: ClarificationAnswerInput[];
    actor: AuthenticatedUser;
    correlationId: string;
    validateEntities: (answers: ClarificationAnswerInput[]) => Promise<void>;
  }): Promise<{
    clarification: WorkflowClarificationDto;
    workflowStatus: string;
    isResolved: boolean;
    resolvedIntent: NormalizedIntent | null;
  }> {
    await params.validateEntities(params.answers);

    const now = new Date();
    return this.prisma.$transaction(async (tx) => {
      const workflow = await tx.workflow.findUnique({
        where: { id: params.workflowId },
        select: { id: true, ownerUserId: true, status: true },
      });
      if (!workflow) {
        throw new ClarificationError(
          404,
          CLARIFICATION_ERROR_CODES.CLARIFICATION_NOT_FOUND,
          "Workflow not found.",
        );
      }
      if (workflow.ownerUserId !== params.actor.userId) {
        throw new ClarificationError(
          403,
          CLARIFICATION_ERROR_CODES.CLARIFICATION_ENTITY_FORBIDDEN,
          "You do not have permission to clarify this workflow.",
        );
      }
      if (workflow.status !== "AWAITING_CLARIFICATION") {
        throw new ClarificationError(
          409,
          CLARIFICATION_ERROR_CODES.CLARIFICATION_ALREADY_RESOLVED,
          `Workflow in status '${workflow.status}' is not awaiting clarification.`,
        );
      }

      const clarification = await tx.workflowClarification.findFirst({
        where: {
          workflowId: params.workflowId,
          ...(params.clarificationId ? { id: params.clarificationId } : {}),
        },
        orderBy: { revision: "desc" },
      });
      if (!clarification) {
        throw new ClarificationError(
          404,
          CLARIFICATION_ERROR_CODES.CLARIFICATION_NOT_FOUND,
          "Clarification context not found for workflow.",
        );
      }

      const targetStatusPreview =
        clarification.status === "OPEN" || clarification.status === "PARTIALLY_ANSWERED"
          ? "PARTIALLY_ANSWERED"
          : "RESOLVED";
      assertValidClarificationTransition(
        clarification.status as ClarificationStatusDto,
        targetStatusPreview,
      );

      if (clarification.revision !== params.expectedRevision) {
        throw new ClarificationError(
          409,
          CLARIFICATION_ERROR_CODES.CLARIFICATION_VERSION_CONFLICT,
          `Clarification revision mismatch: expected ${params.expectedRevision}, found ${clarification.revision}.`,
        );
      }

      if (clarification.expiresAt.getTime() <= now.getTime()) {
        await this.prisma.workflowClarification.updateMany({
          where: { id: clarification.id, status: { in: ["OPEN", "PARTIALLY_ANSWERED"] } },
          data: { status: "EXPIRED" },
        });
        throw new ClarificationError(
          410,
          CLARIFICATION_ERROR_CODES.CLARIFICATION_VERSION_CONFLICT,
          "Clarification context has expired.",
        );
      }

      const questions = (clarification.questionsJson ?? []) as unknown as ClarificationQuestion[];
      const previousAnswers = (clarification.answersJson ??
        []) as unknown as ClarificationAnswerInput[];
      const partialIntentRaw = (clarification.partialIntentJson ?? {}) as Record<string, unknown>;

      const mergeResult = mergeClarificationAnswers({
        partialIntentRaw,
        questions,
        previousAnswers,
        newAnswers: params.answers,
        referenceTimestampIso: clarification.referenceTimestampIso,
      });

      const nextStatus: ClarificationStatusDto = mergeResult.isResolved
        ? "RESOLVED"
        : "PARTIALLY_ANSWERED";

      const updated = await tx.workflowClarification.updateMany({
        where: {
          id: clarification.id,
          revision: params.expectedRevision,
          status: { in: ["OPEN", "PARTIALLY_ANSWERED"] },
        },
        data: {
          revision: { increment: 1 },
          status: nextStatus,
          partialIntentJson: mergeResult.partialIntentJson as Prisma.InputJsonValue,
          answersJson: mergeResult.mergedAnswers as unknown as Prisma.InputJsonValue,
          missingFields: mergeResult.remainingQuestions.map((q) => q.field),
          resolvedIntentJson: (mergeResult.resolvedIntent ?? undefined) as
            Prisma.InputJsonValue | undefined,
          resolvedAt: mergeResult.isResolved ? now : null,
        },
      });
      if (updated.count !== 1) {
        throw new ClarificationError(
          409,
          CLARIFICATION_ERROR_CODES.CLARIFICATION_VERSION_CONFLICT,
          "Clarification was updated concurrently.",
        );
      }

      let nextWorkflowStatus: WorkflowStatus = workflow.status;
      if (mergeResult.isResolved && mergeResult.resolvedIntent) {
        await tx.workflow.updateMany({
          where: { id: workflow.id, status: "AWAITING_CLARIFICATION" },
          data: {
            status: "PLANNING",
            intentType: mergeResult.resolvedIntent.objectiveType,
            interpretedGoalJson: mergeResult.resolvedIntent as unknown as Prisma.InputJsonValue,
            clarificationPrompt: null,
            version: { increment: 1 },
          },
        });
        nextWorkflowStatus = "PLANNING";
      }

      await tx.auditLog.create({
        data: {
          workflowId: workflow.id,
          actorUserId: params.actor.userId,
          correlationId: params.correlationId,
          eventType: mergeResult.isResolved
            ? "WORKFLOW_CLARIFICATION_RESOLVED"
            : "WORKFLOW_CLARIFICATION_ANSWERED",
          actorRole: params.actor.role,
          targetEntity: "WorkflowClarification",
          targetId: clarification.id,
          outcome: "SUCCEEDED",
          detailsJson: {
            revision: params.expectedRevision + 1,
            remainingQuestionCount: mergeResult.remainingQuestions.length,
            resolved: mergeResult.isResolved,
          } as Prisma.InputJsonValue,
        },
      });

      const refreshed = await tx.workflowClarification.findUniqueOrThrow({
        where: { id: clarification.id },
      });

      return {
        clarification: mapClarificationDto(refreshed),
        workflowStatus: nextWorkflowStatus,
        isResolved: mergeResult.isResolved,
        resolvedIntent: mergeResult.resolvedIntent,
      };
    });
  }
}
