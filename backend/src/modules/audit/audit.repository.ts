import type { Prisma, PrismaClient } from "../../generated/prisma/client.js";
import type { AuthenticatedUser } from "../../engines/permissions/permission.types.js";

export interface AuditListParams {
  actor: AuthenticatedUser;
  page: number;
  limit: number;
  workflowId?: string;
  actorUserId?: string;
  eventType?: string;
  outcome?: "INFO" | "ALLOWED" | "DENIED" | "SUCCEEDED" | "FAILED" | "VERIFIED";
  from?: string;
  to?: string;
  correlationId?: string;
}

export class AuditRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async list(params: AuditListParams) {
    const where: Prisma.AuditLogWhereInput = {};
    if (params.workflowId) where.workflowId = params.workflowId;
    if (params.actorUserId) where.actorUserId = params.actorUserId;
    if (params.eventType) where.eventType = { contains: params.eventType, mode: "insensitive" };
    if (params.outcome) where.outcome = params.outcome;
    if (params.correlationId) where.correlationId = params.correlationId;
    if (params.from || params.to) {
      where.createdAt = {
        ...(params.from ? { gte: new Date(params.from) } : {}),
        ...(params.to ? { lte: new Date(params.to) } : {}),
      };
    }
    const [items, total] = await Promise.all([
      this.prisma.auditLog.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (params.page - 1) * params.limit,
        take: params.limit,
      }),
      this.prisma.auditLog.count({ where }),
    ]);
    return { items, total };
  }

  async getById(id: string) {
    return this.prisma.auditLog.findUnique({ where: { id } });
  }
}
