import type { Prisma, PrismaClient, WorkflowStatus } from "../../generated/prisma/client.js";

export class IntentsRepository {
  private readonly prisma: PrismaClient;

  constructor(prisma: PrismaClient) {
    this.prisma = prisma;
  }

  async createInterpretingWorkflow(params: {
    ownerUserId: string;
    rawObjective: string;
    idempotencyKey?: string;
  }): Promise<{ id: string }> {
    return this.prisma.workflow.create({
      data: {
        ownerUserId: params.ownerUserId,
        rawObjective: params.rawObjective,
        status: "INTERPRETING",
        startedAt: new Date(),
        ...(params.idempotencyKey ? { idempotencyKey: params.idempotencyKey } : {}),
      },
      select: { id: true },
    });
  }

  async completeInterpretation(params: {
    workflowId: string;
    workflowStatus: WorkflowStatus;
    intentType: string | null;
    interpretedGoalJson: Prisma.InputJsonValue | null;
    clarificationPrompt?: string | null;
    clarificationMetaJson?: Prisma.InputJsonValue | null;
    failureCategory?: string | null;
    failureCode?: string | null;
    failureMessage?: string | null;
  }): Promise<void> {
    await this.prisma.workflow.update({
      where: { id: params.workflowId },
      data: {
        status: params.workflowStatus,
        ...(params.intentType !== null ? { intentType: params.intentType } : {}),
        ...(params.interpretedGoalJson !== null
          ? { interpretedGoalJson: params.interpretedGoalJson }
          : {}),
        ...(params.clarificationPrompt !== undefined
          ? { clarificationPrompt: params.clarificationPrompt }
          : {}),
        ...(params.clarificationMetaJson !== undefined && params.clarificationMetaJson !== null
          ? { clarificationMetaJson: params.clarificationMetaJson }
          : {}),
        ...(params.failureCategory !== undefined
          ? { failureCategory: params.failureCategory }
          : {}),
        ...(params.failureCode !== undefined ? { failureCode: params.failureCode } : {}),
        ...(params.failureMessage !== undefined ? { failureMessage: params.failureMessage } : {}),
      },
    });
  }
}
