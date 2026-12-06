import { z } from "zod";
import type { PermissionCode } from "@intentflow/shared";
import type { PrismaClient } from "../../generated/prisma/client.js";
import type { AuthenticatedUser } from "../../engines/permissions/permission.types.js";
import type { PermissionEngine } from "../../engines/permissions/permission.engine.js";
import { AppError } from "../../errors/app-error.js";

const MAX_USER_STREAMS = 4;
const MAX_TOTAL_STREAMS = 50;
const uuidValidator = z.string().uuid();

export interface CompositeEventCursor {
  createdAt: Date;
  id: string;
}

export function formatCompositeCursor(createdAt: Date, id: string): string {
  return `${createdAt.toISOString()}|${id}`;
}

export function parseCompositeCursor(raw: string | undefined): CompositeEventCursor | null {
  if (!raw || raw.length > 100) return null;
  const sep = raw.indexOf("|");
  if (sep <= 0) return null;
  const tsPart = raw.slice(0, sep);
  const idPart = raw.slice(sep + 1);
  const parsedId = uuidValidator.safeParse(idPart);
  if (!parsedId.success) return null;
  const ms = Date.parse(tsPart);
  if (Number.isNaN(ms)) return null;
  return { createdAt: new Date(ms), id: parsedId.data };
}

export class WorkflowEventsService {
  private readonly activeStreams = new Map<string, number>();
  private totalStreams = 0;

  constructor(
    private readonly prisma: PrismaClient,
    private readonly permissionEngine: PermissionEngine,
  ) {}

  getActiveStreamCounts() {
    return { total: this.totalStreams, users: this.activeStreams.size };
  }

  async assertStreamAccess(workflowId: string, actor: AuthenticatedUser) {
    const check = await this.revalidateStreamAccess(workflowId, actor);
    if (!check.authorized) {
      throw new AppError(
        check.statusCode ?? 403,
        check.code ?? "PERMISSION_DENIED",
        check.reason ?? "You cannot subscribe to this workflow.",
      );
    }
    if (this.totalStreams >= MAX_TOTAL_STREAMS) {
      throw new AppError(429, "RATE_LIMIT_EXCEEDED", "Global workflow stream capacity reached.");
    }
    const active = this.activeStreams.get(actor.userId) ?? 0;
    if (active >= MAX_USER_STREAMS) {
      throw new AppError(429, "RATE_LIMIT_EXCEEDED", "Too many active workflow streams.");
    }
    this.activeStreams.set(actor.userId, active + 1);
    this.totalStreams += 1;
  }

  releaseStream(actorUserId: string) {
    const active = this.activeStreams.get(actorUserId) ?? 0;
    if (active <= 1) this.activeStreams.delete(actorUserId);
    else this.activeStreams.set(actorUserId, active - 1);
    this.totalStreams = Math.max(0, this.totalStreams - 1);
  }

  async revalidateStreamAccess(
    workflowId: string,
    actor: AuthenticatedUser,
  ): Promise<{ authorized: boolean; statusCode?: number; code?: string; reason?: string }> {
    const session = await this.prisma.authSession.findUnique({
      where: { id: actor.sessionId },
      include: {
        user: {
          include: {
            role: {
              include: {
                rolePermissions: {
                  include: { permission: true },
                },
              },
            },
          },
        },
      },
    });
    if (
      !session ||
      session.userId !== actor.userId ||
      session.revokedAt !== null ||
      session.expiresAt <= new Date() ||
      !session.user.isActive
    ) {
      return {
        authorized: false,
        statusCode: 401,
        code: "AUTH_SESSION_REVOKED",
        reason: "Session expired or revoked.",
      };
    }
    if (actor.sessionVersion !== undefined && session.sessionVersion !== actor.sessionVersion) {
      return {
        authorized: false,
        statusCode: 401,
        code: "AUTH_SESSION_REVOKED",
        reason: "Session version superseded.",
      };
    }

    const livePerms = session.user.role.rolePermissions.map(
      (rp) => rp.permission.code as PermissionCode,
    );
    const liveActor: AuthenticatedUser = {
      ...actor,
      permissions: livePerms,
    };

    const workflow = await this.prisma.workflow.findUnique({
      where: { id: workflowId },
      select: { id: true, ownerUserId: true },
    });
    if (!workflow) {
      return {
        authorized: false,
        statusCode: 404,
        code: "NOT_FOUND",
        reason: "Workflow not found.",
      };
    }

    const canReadAll = this.permissionEngine.evaluatePermissions(liveActor, [
      "workflows:read_all",
    ]).allowed;
    const canReadOwn = this.permissionEngine.evaluatePermissions(liveActor, [
      "workflows:read_own",
    ]).allowed;

    if (!canReadAll && (!canReadOwn || workflow.ownerUserId !== actor.userId)) {
      return {
        authorized: false,
        statusCode: 403,
        code: "PERMISSION_DENIED",
        reason: "Workflow stream permission revoked.",
      };
    }
    return { authorized: true };
  }

  async validateCursorForWorkflow(
    workflowId: string,
    rawCursor: string | undefined,
  ): Promise<{ cursor: CompositeEventCursor | null; resyncRequired: boolean }> {
    if (!rawCursor) return { cursor: null, resyncRequired: false };
    const parsed = parseCompositeCursor(rawCursor);
    if (!parsed) return { cursor: null, resyncRequired: true };
    const existing = await this.prisma.auditLog.findUnique({
      where: { id: parsed.id },
      select: { workflowId: true },
    });
    if (!existing || existing.workflowId !== workflowId) {
      return { cursor: null, resyncRequired: true };
    }
    return { cursor: parsed, resyncRequired: false };
  }

  async snapshot(workflowId: string) {
    const workflow = await this.prisma.workflow.findUnique({
      where: { id: workflowId },
      include: {
        steps: { orderBy: { stepIndex: "asc" }, take: 50 },
        executions: { orderBy: [{ createdAt: "desc" }], take: 1 },
      },
    });
    if (!workflow) return null;
    return {
      workflowId: workflow.id,
      status: workflow.status,
      verificationStatus: workflow.verificationStatus,
      steps: workflow.steps.map((step) => ({
        stepId: step.logicalStepId,
        stepIndex: step.stepIndex,
        actionId: step.actionId,
        status: step.status,
        outcome: step.lastOutcome,
        attemptCount: step.attemptCount,
        durationMs: step.durationMs,
      })),
      executionId: workflow.executions[0]?.id ?? null,
    };
  }

  async latestAuditSince(workflowId: string, cursor: CompositeEventCursor | null) {
    return this.prisma.auditLog.findMany({
      where: {
        workflowId,
        ...(cursor
          ? {
              OR: [
                { createdAt: { gt: cursor.createdAt } },
                { createdAt: cursor.createdAt, id: { gt: cursor.id } },
              ],
            }
          : {}),
      },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take: 25,
    });
  }
}
