import type { PrismaClient } from "../../generated/prisma/client.js";
import type { AuthenticatedUser } from "../../engines/permissions/permission.types.js";
import type { PermissionEngine } from "../../engines/permissions/permission.engine.js";
import { AppError } from "../../errors/app-error.js";

export class WorkflowEventsService {
  private readonly activeStreams = new Map<string, number>();

  constructor(
    private readonly prisma: PrismaClient,
    private readonly permissionEngine: PermissionEngine,
  ) {}

  async assertStreamAccess(workflowId: string, actor: AuthenticatedUser) {
    const canReadAll = this.permissionEngine.evaluatePermissions(actor, [
      "workflows:read_all",
    ]).allowed;
    const workflow = await this.prisma.workflow.findUnique({
      where: { id: workflowId },
      select: { id: true, ownerUserId: true, status: true, verificationStatus: true },
    });
    if (!workflow) throw new AppError(404, "NOT_FOUND", "Workflow was not found.");
    if (!canReadAll && workflow.ownerUserId !== actor.userId) {
      throw new AppError(403, "PERMISSION_DENIED", "You cannot subscribe to this workflow.");
    }
    const active = this.activeStreams.get(actor.userId) ?? 0;
    if (active >= 4)
      throw new AppError(429, "RATE_LIMIT_EXCEEDED", "Too many active workflow streams.");
    this.activeStreams.set(actor.userId, active + 1);
  }

  releaseStream(actorUserId: string) {
    const active = this.activeStreams.get(actorUserId) ?? 0;
    if (active <= 1) this.activeStreams.delete(actorUserId);
    else this.activeStreams.set(actorUserId, active - 1);
  }

  async snapshot(workflowId: string) {
    const workflow = await this.prisma.workflow.findUnique({
      where: { id: workflowId },
      include: {
        steps: { orderBy: { stepIndex: "asc" } },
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

  async latestAuditSince(workflowId: string, cursorCreatedAt?: Date) {
    return this.prisma.auditLog.findMany({
      where: {
        workflowId,
        ...(cursorCreatedAt ? { createdAt: { gt: cursorCreatedAt } } : {}),
      },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take: 25,
    });
  }
}
