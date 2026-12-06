import type { AuditEventDto, PaginationMeta } from "@intentflow/shared";
import type { AuthenticatedUser } from "../../engines/permissions/permission.types.js";
import type { PermissionEngine } from "../../engines/permissions/permission.engine.js";
import { AppError } from "../../errors/app-error.js";
import { redactAuditValue } from "../../engines/audit/audit-redaction.js";
import {
  getMissingPermissionsForAction,
  projectHistoricalBusinessData,
  restrictedPlaceholder,
} from "../../engines/audit/historical-data-auth.js";
import { AuditRepository } from "./audit.repository.js";
import type { PrismaClient } from "../../generated/prisma/client.js";

export class AuditService {
  private readonly repository: AuditRepository;

  constructor(
    prisma: PrismaClient,
    private readonly permissionEngine: PermissionEngine,
  ) {
    this.repository = new AuditRepository(prisma);
  }

  private requireGlobalAudit(actor: AuthenticatedUser) {
    if (!this.permissionEngine.evaluatePermissions(actor, ["audit:read_all"]).allowed) {
      throw new AppError(403, "PERMISSION_DENIED", "Global audit access requires audit:read_all.");
    }
  }

  async list(params: {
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
  }): Promise<{ items: AuditEventDto[]; pagination: PaginationMeta }> {
    this.requireGlobalAudit(params.actor);
    const result = await this.repository.list(params);
    const items = result.items.map((item) => {
      const missing = getMissingPermissionsForAction(params.actor, item.actionId);
      return {
        id: item.id,
        workflowId: item.workflowId,
        actorUserId: item.actorUserId,
        actorRole: item.actorRole,
        correlationId: item.correlationId,
        eventType: item.eventType,
        actionId: item.actionId,
        targetEntity: item.targetEntity,
        targetId: item.targetId,
        outcome: item.outcome,
        details: (missing.length > 0
          ? restrictedPlaceholder(missing)
          : projectHistoricalBusinessData(
              params.actor,
              redactAuditValue(item.detailsJson),
            )) as Record<string, unknown>,
        createdAt: item.createdAt.toISOString(),
      };
    });
    return {
      items,
      pagination: {
        page: params.page,
        limit: params.limit,
        totalItems: result.total,
        totalPages: Math.max(1, Math.ceil(result.total / params.limit)),
      },
    };
  }

  async getById(params: { actor: AuthenticatedUser; auditId: string }): Promise<AuditEventDto> {
    this.requireGlobalAudit(params.actor);
    const item = await this.repository.getById(params.auditId);
    if (!item) throw new AppError(404, "NOT_FOUND", "Audit event was not found.");
    const missing = getMissingPermissionsForAction(params.actor, item.actionId);
    return {
      id: item.id,
      workflowId: item.workflowId,
      actorUserId: item.actorUserId,
      actorRole: item.actorRole,
      correlationId: item.correlationId,
      eventType: item.eventType,
      actionId: item.actionId,
      targetEntity: item.targetEntity,
      targetId: item.targetId,
      outcome: item.outcome,
      details: (missing.length > 0
        ? restrictedPlaceholder(missing)
        : projectHistoricalBusinessData(
            params.actor,
            redactAuditValue(item.detailsJson),
          )) as Record<string, unknown>,
      createdAt: item.createdAt.toISOString(),
    };
  }
}
