import type { PaginationMeta, WorkflowDetailDto, WorkflowSummaryDto } from "@intentflow/shared";
import type { PrismaClient } from "../../generated/prisma/client.js";
import type { PermissionEngine } from "../../engines/permissions/permission.engine.js";
import type { AuthenticatedUser } from "../../engines/permissions/permission.types.js";
import { AppError } from "../../errors/app-error.js";
import { redactAuditValue } from "../../engines/audit/audit-redaction.js";
import {
  getMissingPermissionsForAction,
  projectHistoricalBusinessData,
  restrictedPlaceholder,
  sanitizeHistoricalActionPayload,
} from "../../engines/audit/historical-data-auth.js";
import { buildOptimizationExplanation } from "../../engines/optimization-explanation/explain.js";
import { WorkflowHistoryRepository } from "./history.repository.js";

export class WorkflowHistoryService {
  private readonly repository: WorkflowHistoryRepository;

  constructor(
    prisma: PrismaClient,
    private readonly permissionEngine: PermissionEngine,
  ) {
    this.repository = new WorkflowHistoryRepository(prisma);
  }

  async list(params: {
    actor: AuthenticatedUser;
    page: number;
    limit: number;
    status?: string;
    intentType?: string;
    ownerUserId?: string;
    from?: string;
    to?: string;
    search?: string;
  }): Promise<{ items: WorkflowSummaryDto[]; pagination: PaginationMeta }> {
    const canReadAll = this.permissionEngine.evaluatePermissions(params.actor, [
      "workflows:read_all",
    ]).allowed;
    if (!canReadAll && params.ownerUserId && params.ownerUserId !== params.actor.userId) {
      throw new AppError(
        403,
        "PERMISSION_DENIED",
        "You cannot filter workflow history by another owner.",
      );
    }
    const result = await this.repository.list({
      ownerUserId: canReadAll ? params.ownerUserId : params.actor.userId,
      canReadAll,
      page: params.page,
      limit: params.limit,
      status: params.status,
      intentType: params.intentType,
      from: params.from,
      to: params.to,
      search: params.search,
    });
    const items = result.items.map((wf) => {
      const approvalState = wf.approvals.some((a) => a.status === "PENDING")
        ? "AWAITING_APPROVAL"
        : wf.approvals.some((a) => a.status === "CONSUMED")
          ? "CONSUMED"
          : "NONE";
      const recoveryState =
        wf.recoveryAttempts.find((r) => r.status === "BLOCKED" || r.status === "EXHAUSTED")
          ?.status ??
        wf.recoveryAttempts.find((r) => r.status === "SUCCEEDED")?.status ??
        "NONE";
      return {
        id: wf.id,
        ownerUserId: wf.ownerUserId,
        rawObjective: wf.rawObjective,
        intentType: wf.intentType,
        status: wf.status,
        verificationStatus: wf.verificationStatus,
        createdAt: wf.createdAt.toISOString(),
        updatedAt: wf.updatedAt.toISOString(),
        completedAt: wf.completedAt?.toISOString() ?? null,
        stepCount: wf.steps.length,
        completedStepCount: wf.steps.filter((step) => step.status === "SUCCEEDED").length,
        approvalState,
        recoveryState,
        executionId: wf.executions[0]?.id ?? null,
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

  async getDetail(params: {
    actor: AuthenticatedUser;
    workflowId: string;
  }): Promise<WorkflowDetailDto> {
    const wf = await this.repository.findDetail(params.workflowId);
    if (!wf) throw new AppError(404, "NOT_FOUND", "Workflow was not found.");
    const canReadAll = this.permissionEngine.evaluatePermissions(params.actor, [
      "workflows:read_all",
    ]).allowed;
    if (wf.ownerUserId !== params.actor.userId && !canReadAll) {
      throw new AppError(403, "PERMISSION_DENIED", "You cannot inspect this workflow.");
    }
    const workflowMissing = new Set<string>();
    for (const step of wf.steps) {
      for (const missing of getMissingPermissionsForAction(params.actor, step.actionId)) {
        workflowMissing.add(missing);
      }
    }
    for (const report of wf.reports) {
      for (const missing of getMissingPermissionsForAction(
        params.actor,
        "reports.generate",
        report.requiredPermissions,
      )) {
        workflowMissing.add(missing);
      }
      if (report.requiredPermissions.length === 0) {
        workflowMissing.add("REPORT_PERMISSIONS_UNAVAILABLE");
      }
    }
    const workflowRestrictions = [...workflowMissing];
    const summary: WorkflowSummaryDto = {
      id: wf.id,
      ownerUserId: wf.ownerUserId,
      rawObjective: wf.rawObjective,
      intentType: wf.intentType,
      status: wf.status,
      verificationStatus: wf.verificationStatus,
      createdAt: wf.createdAt.toISOString(),
      updatedAt: wf.updatedAt.toISOString(),
      completedAt: wf.completedAt?.toISOString() ?? null,
      stepCount: wf.steps.length,
      completedStepCount: wf.steps.filter((step) => step.status === "SUCCEEDED").length,
      approvalState: wf.approvals.some((a) => a.status === "PENDING")
        ? "AWAITING_APPROVAL"
        : wf.approvals.some((a) => a.status === "CONSUMED")
          ? "CONSUMED"
          : "NONE",
      recoveryState: wf.recoveryAttempts.length > 0 ? "RECOVERY_RECORDED" : "NONE",
      executionId: wf.executions[0]?.id ?? null,
    };
    const timeline = wf.auditLogs.map((event) => {
      const missing = getMissingPermissionsForAction(params.actor, event.actionId);
      return {
        id: event.id,
        type: event.eventType,
        outcome: event.outcome,
        correlationId: event.correlationId,
        actionId: event.actionId,
        targetEntity: event.targetEntity,
        targetId: event.targetId,
        details:
          missing.length > 0
            ? restrictedPlaceholder(missing)
            : projectHistoricalBusinessData(params.actor, redactAuditValue(event.detailsJson)),
        timestamp: event.createdAt.toISOString(),
      };
    });
    return {
      workflow: summary,
      interpretedGoal:
        wf.interpretedGoalJson === null
          ? null
          : workflowRestrictions.length > 0
            ? restrictedPlaceholder(workflowRestrictions)
            : (projectHistoricalBusinessData(
                params.actor,
                redactAuditValue(wf.interpretedGoalJson),
              ) as Record<string, unknown>),
      plan:
        wf.planJson === null
          ? null
          : workflowRestrictions.length > 0
            ? restrictedPlaceholder(workflowRestrictions)
            : (projectHistoricalBusinessData(params.actor, redactAuditValue(wf.planJson)) as Record<
                string,
                unknown
              >),
      planHash: wf.executions[0]?.planHash ?? null,
      planVersion: wf.executions[0]?.planVersion ?? null,
      optimizationExplanation: buildOptimizationExplanation({
        workflowId: wf.id,
        planJson: wf.planJson,
        planHash: wf.executions[0]?.planHash ?? null,
        planVersion: wf.executions[0]?.planVersion ?? null,
        executionDurationMs:
          wf.executions[0]?.startedAt && wf.executions[0]?.completedAt
            ? Math.max(
                0,
                wf.executions[0].completedAt.getTime() - wf.executions[0].startedAt.getTime(),
              )
            : null,
      }),
      steps: wf.steps.map((step) => {
        const redacted = redactAuditValue(step) as Record<string, unknown>;
        return {
          ...redacted,
          inputJson: sanitizeHistoricalActionPayload({
            actor: params.actor,
            actionId: step.actionId,
            payload: step.inputJson,
          }),
          outputJson: sanitizeHistoricalActionPayload({
            actor: params.actor,
            actionId: step.actionId,
            payload: step.outputJson,
          }),
          checkpointJson: sanitizeHistoricalActionPayload({
            actor: params.actor,
            actionId: step.actionId,
            payload: step.checkpointJson,
          }),
          verificationMetaJson: sanitizeHistoricalActionPayload({
            actor: params.actor,
            actionId: step.actionId,
            payload: step.verificationMetaJson,
          }),
        };
      }),
      executions: wf.executions.map((execution) => {
        const redactedExec = redactAuditValue(execution) as Record<string, unknown>;
        return {
          ...redactedExec,
          stepAttempts: execution.stepAttempts.map((att) => ({
            ...(redactAuditValue(att) as Record<string, unknown>),
            resolvedInputJson: sanitizeHistoricalActionPayload({
              actor: params.actor,
              actionId: att.actionId,
              payload: att.resolvedInputJson,
            }),
            outputJson: sanitizeHistoricalActionPayload({
              actor: params.actor,
              actionId: att.actionId,
              payload: att.outputJson,
            }),
            operationRefJson: sanitizeHistoricalActionPayload({
              actor: params.actor,
              actionId: att.actionId,
              payload: att.operationRefJson,
            }),
          })),
        };
      }),
      approvals: wf.approvals.map((approval) => ({
        ...(redactAuditValue(approval) as Record<string, unknown>),
        previewJson: sanitizeHistoricalActionPayload({
          actor: params.actor,
          actionId: approval.actionId,
          payload: approval.previewJson,
        }),
        resultJson: sanitizeHistoricalActionPayload({
          actor: params.actor,
          actionId: approval.actionId,
          payload: approval.resultJson,
        }),
        payloadJson: sanitizeHistoricalActionPayload({
          actor: params.actor,
          actionId: approval.actionId,
          payload: approval.payloadJson,
        }),
        expectedVersionsJson: sanitizeHistoricalActionPayload({
          actor: params.actor,
          actionId: approval.actionId,
          payload: approval.expectedVersionsJson,
        }),
      })),
      clarifications: wf.clarifications.map((item) => {
        const redacted = redactAuditValue(item) as Record<string, unknown>;
        const projectIntent = (value: unknown) =>
          workflowRestrictions.length > 0
            ? restrictedPlaceholder(workflowRestrictions)
            : projectHistoricalBusinessData(params.actor, value);
        return {
          ...redacted,
          partialIntentJson: projectIntent(item.partialIntentJson),
          questionsJson: projectIntent(item.questionsJson),
          answersJson: projectIntent(item.answersJson),
          resolvedIntentJson: projectIntent(item.resolvedIntentJson),
        };
      }),
      recoveryAttempts: wf.recoveryAttempts.map((item) => ({
        ...(redactAuditValue(item) as Record<string, unknown>),
        reconciliationEvidenceJson: sanitizeHistoricalActionPayload({
          actor: params.actor,
          actionId: item.actionId,
          payload: item.reconciliationEvidenceJson,
        }),
      })),
      verifications: wf.verifications.map((item) => {
        const redacted = redactAuditValue(item) as Record<string, unknown>;
        const checks = item.checks.map((check) => {
          const checkRedacted = redactAuditValue(check) as Record<string, unknown>;
          return {
            ...checkRedacted,
            expectedStateJson: sanitizeHistoricalActionPayload({
              actor: params.actor,
              actionId: check.actionId,
              payload: check.expectedStateJson,
            }),
            observedStateJson: sanitizeHistoricalActionPayload({
              actor: params.actor,
              actionId: check.actionId,
              payload: check.observedStateJson,
            }),
            operationRefJson: sanitizeHistoricalActionPayload({
              actor: params.actor,
              actionId: check.actionId,
              payload: check.operationRefJson,
            }),
          };
        });
        return {
          ...redacted,
          checks,
          requiredGoalsJson:
            workflowRestrictions.length > 0
              ? restrictedPlaceholder(workflowRestrictions)
              : projectHistoricalBusinessData(params.actor, redacted.requiredGoalsJson),
          verifiedGoalsJson:
            workflowRestrictions.length > 0
              ? restrictedPlaceholder(workflowRestrictions)
              : projectHistoricalBusinessData(params.actor, redacted.verifiedGoalsJson),
          mismatchedGoalsJson:
            workflowRestrictions.length > 0
              ? restrictedPlaceholder(workflowRestrictions)
              : projectHistoricalBusinessData(params.actor, redacted.mismatchedGoalsJson),
          inconclusiveChecksJson:
            workflowRestrictions.length > 0
              ? restrictedPlaceholder(workflowRestrictions)
              : projectHistoricalBusinessData(params.actor, redacted.inconclusiveChecksJson),
        };
      }),
      reports: wf.reports.map((report) => {
        const missing = new Set(
          getMissingPermissionsForAction(
            params.actor,
            "reports.generate",
            report.requiredPermissions,
          ),
        );
        if (report.requiredPermissions.length === 0) {
          missing.add("REPORT_PERMISSIONS_UNAVAILABLE");
        }
        return {
          id: report.id,
          reportType: report.reportType,
          format: report.format,
          status: report.status,
          fileName: report.fileName,
          rowCount: report.rowCount,
          checksumSha256: report.checksumSha256,
          expiresAt: report.expiresAt?.toISOString() ?? null,
          createdAt: report.createdAt.toISOString(),
          restricted: missing.size > 0,
          missingPermissions: [...missing],
        };
      }),
      timeline,
    };
  }
}
