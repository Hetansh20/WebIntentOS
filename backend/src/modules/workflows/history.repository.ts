import type { Prisma, PrismaClient } from "../../generated/prisma/client.js";

export interface WorkflowHistoryParams {
  ownerUserId?: string;
  canReadAll: boolean;
  page: number;
  limit: number;
  status?: string;
  intentType?: string;
  from?: string;
  to?: string;
  search?: string;
}

export class WorkflowHistoryRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async list(params: WorkflowHistoryParams) {
    const where: Prisma.WorkflowWhereInput = {};
    if (!params.canReadAll) where.ownerUserId = params.ownerUserId;
    else if (params.ownerUserId) where.ownerUserId = params.ownerUserId;
    if (params.status) where.status = params.status as Prisma.EnumWorkflowStatusFilter;
    if (params.intentType) where.intentType = { equals: params.intentType, mode: "insensitive" };
    if (params.search) where.rawObjective = { contains: params.search, mode: "insensitive" };
    if (params.from || params.to) {
      where.createdAt = {
        ...(params.from ? { gte: new Date(params.from) } : {}),
        ...(params.to ? { lte: new Date(params.to) } : {}),
      };
    }
    const [items, total] = await Promise.all([
      this.prisma.workflow.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (params.page - 1) * params.limit,
        take: params.limit,
        include: {
          steps: { select: { id: true, status: true } },
          executions: {
            orderBy: [{ createdAt: "desc" }],
            take: 1,
            select: { id: true, status: true },
          },
          approvals: { select: { status: true } },
          recoveryAttempts: { select: { decision: true, status: true } },
        },
      }),
      this.prisma.workflow.count({ where }),
    ]);
    return { items, total };
  }

  async findDetail(workflowId: string) {
    return this.prisma.workflow.findUnique({
      where: { id: workflowId },
      include: {
        steps: { orderBy: { stepIndex: "asc" } },
        executions: {
          orderBy: [{ createdAt: "desc" }],
          include: { stepAttempts: { orderBy: [{ attemptNumber: "desc" }] } },
        },
        approvals: { orderBy: [{ createdAt: "desc" }] },
        clarifications: { orderBy: [{ createdAt: "desc" }] },
        recoveryAttempts: { orderBy: [{ createdAt: "desc" }] },
        verifications: { orderBy: [{ createdAt: "desc" }] },
        reports: { orderBy: [{ createdAt: "desc" }] },
        auditLogs: { orderBy: [{ createdAt: "asc" }, { id: "asc" }] },
      },
    });
  }
}
