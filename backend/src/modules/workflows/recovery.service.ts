import crypto from "node:crypto";
import {
  normalizedIntentSchema,
  RECOVERY_ERROR_CODES,
  workflowPlanSchema,
  type RecoverWorkflowRequest,
  type WorkflowRecoveryResponseDto,
} from "@intentflow/shared";
import type { ActionRegistry } from "../../engines/action-registry/action-registry.js";
import type { PermissionEngine } from "../../engines/permissions/permission.engine.js";
import type { AuthenticatedUser } from "../../engines/permissions/permission.types.js";
import { classifyExecutionFailure } from "../../engines/recovery/failure-classifier.js";
import { RecoveryError } from "../../engines/recovery/recovery.errors.js";
import { evaluateRecoveryPolicy } from "../../engines/recovery/recovery-policy.js";
import { reconcileUnknownStepOutcome } from "../../engines/recovery/unknown-outcome-reconciler.js";
import { computeCanonicalPlanHash } from "../../engines/planner/plan-hash.js";
import { validateWorkflowPlan } from "../../engines/planner/plan-validator.js";
import { computeActionRegistryVersion } from "../../engines/planner/planner.engine.js";
import { computeReportRequestHash } from "../reports/reports.service.js";
import type { PrismaClient } from "../../generated/prisma/client.js";
import type { ExecutionService } from "./execution.service.js";
import { RecoveryRepository } from "./recovery.repository.js";

export class RecoveryService {
  private readonly prisma: PrismaClient;
  private readonly repository: RecoveryRepository;
  private readonly registry: ActionRegistry;
  private readonly permissionEngine: PermissionEngine;
  private readonly executionService: ExecutionService;
  private readonly sleepFn: (ms: number) => Promise<void>;

  constructor(params: {
    prisma: PrismaClient;
    registry: ActionRegistry;
    permissionEngine: PermissionEngine;
    executionService: ExecutionService;
    sleepFn?: (ms: number) => Promise<void>;
  }) {
    this.prisma = params.prisma;
    this.repository = new RecoveryRepository(params.prisma);
    this.registry = params.registry;
    this.permissionEngine = params.permissionEngine;
    this.executionService = params.executionService;
    this.sleepFn =
      params.sleepFn ??
      ((ms: number) => new Promise((resolve) => setTimeout(resolve, Math.min(ms, 2000))));
  }

  async getRecoveryStatus(params: {
    workflowId: string;
    actor: AuthenticatedUser;
  }): Promise<WorkflowRecoveryResponseDto> {
    const canReadAll = this.permissionEngine.evaluatePermissions(params.actor, [
      "workflows:read_all",
    ]).allowed;
    const data = await this.repository.listRecoveryAttempts({
      workflowId: params.workflowId,
      actor: params.actor,
      canReadAll,
    });
    const latest = data.attempts[0] ?? null;
    return {
      workflowId: params.workflowId,
      executionId: data.executionId,
      workflowStatus: data.workflowStatus,
      attempts: data.attempts,
      latestDecision: latest?.decision ?? null,
      reconciliationStatus: latest?.reconciliationStatus ?? null,
      requiresHumanAction: latest
        ? latest.decision !== "RETRY_SAFE" && latest.decision !== "RESUME_FROM_CHECKPOINT"
        : false,
      canRetry: latest?.decision === "RETRY_SAFE" && latest.attemptNumber < latest.maxAttempts,
      continuedExecution: null,
    };
  }

  async recoverWorkflow(params: {
    workflowId: string;
    actor: AuthenticatedUser;
    correlationId: string;
    request: RecoverWorkflowRequest;
    signal?: AbortSignal;
  }): Promise<WorkflowRecoveryResponseDto> {
    const workflow = await this.prisma.workflow.findUnique({
      where: { id: params.workflowId },
      include: {
        steps: { orderBy: { stepIndex: "asc" } },
        executions: {
          where: params.request.executionId ? { id: params.request.executionId } : undefined,
          orderBy: { createdAt: "desc" },
          take: 1,
          include: {
            stepAttempts: {
              orderBy: { attemptNumber: "desc" },
            },
          },
        },
      },
    });

    if (!workflow) {
      throw new RecoveryError(404, RECOVERY_ERROR_CODES.RECOVERY_NOT_FOUND, "Workflow not found.");
    }
    if (workflow.ownerUserId !== params.actor.userId) {
      throw new RecoveryError(
        403,
        RECOVERY_ERROR_CODES.RECOVERY_ACCESS_DENIED,
        "Only the workflow owner may trigger recovery.",
      );
    }

    if (workflow.status === "COMPLETED" || workflow.status === "CANCELLED") {
      throw new RecoveryError(
        409,
        RECOVERY_ERROR_CODES.RECOVERY_INVALID_STATE,
        `Workflow in status ${workflow.status} cannot be recovered.`,
      );
    }

    const execution = workflow.executions[0];
    if (!execution || !workflow.planJson) {
      throw new RecoveryError(
        409,
        RECOVERY_ERROR_CODES.RECOVERY_INVALID_STATE,
        "Workflow has no execution or plan to recover.",
      );
    }

    if (
      params.request.expectedPlanVersion !== undefined &&
      execution.planVersion !== params.request.expectedPlanVersion
    ) {
      throw new RecoveryError(
        409,
        RECOVERY_ERROR_CODES.RECOVERY_CLAIM_CONFLICT,
        "Execution planVersion does not match expectedPlanVersion.",
      );
    }

    const parsedPlan = workflowPlanSchema.safeParse(workflow.planJson);
    if (!parsedPlan.success) {
      throw new RecoveryError(
        500,
        RECOVERY_ERROR_CODES.RECOVERY_INVALID_STATE,
        "Persisted workflow plan is invalid.",
      );
    }
    const parsedIntent = workflow.interpretedGoalJson
      ? normalizedIntentSchema.safeParse(workflow.interpretedGoalJson)
      : null;
    if (!parsedIntent || !parsedIntent.success) {
      throw new RecoveryError(
        422,
        RECOVERY_ERROR_CODES.RECOVERY_INVALID_STATE,
        "Persisted normalized intent is missing or invalid.",
      );
    }
    const plan = parsedPlan.data;
    const canonicalPlanHash = computeCanonicalPlanHash(plan);
    if (canonicalPlanHash !== plan.planHash || execution.planHash !== plan.planHash) {
      throw new RecoveryError(
        409,
        RECOVERY_ERROR_CODES.RECOVERY_CLAIM_CONFLICT,
        "Execution planHash does not match the trusted canonical plan.",
      );
    }
    if (plan.registryVersion !== computeActionRegistryVersion(this.registry)) {
      throw new RecoveryError(
        409,
        RECOVERY_ERROR_CODES.RECOVERY_CLAIM_CONFLICT,
        "Persisted plan uses an obsolete Action Registry version.",
      );
    }
    const planValidation = validateWorkflowPlan({
      plan,
      intent: parsedIntent.data,
      registry: this.registry,
      actor: params.actor,
      permissionEngine: this.permissionEngine,
    });
    if (!planValidation.valid) {
      const containsPermissionRevocation = planValidation.errors.some((error) =>
        error.includes("Actor lacks required permissions"),
      );
      if (!containsPermissionRevocation) {
        throw new RecoveryError(
          409,
          RECOVERY_ERROR_CODES.RECOVERY_INVALID_STATE,
          planValidation.errors[0] ?? "Persisted plan semantic validation failed.",
        );
      }
    }

    const stepById = new Map(workflow.steps.map((s) => [s.id, s]));
    const matchingAttempts = execution.stepAttempts.filter(
      (a) =>
        Boolean(a.planHash) &&
        a.planHash === execution.planHash &&
        a.planVersion === execution.planVersion &&
        Boolean(a.resolvedInputJson),
    );
    const latestByStepId = new Map<string, (typeof matchingAttempts)[number]>();
    for (const attempt of matchingAttempts) {
      const existing = latestByStepId.get(attempt.workflowStepId);
      if (!existing || attempt.attemptNumber > existing.attemptNumber) {
        latestByStepId.set(attempt.workflowStepId, attempt);
      }
    }

    let targetAttempt: (typeof matchingAttempts)[number] | undefined;
    for (const step of workflow.steps) {
      const latest = latestByStepId.get(step.id);
      if (
        latest &&
        (latest.status === "FAILED" ||
          latest.outcome === "OUTCOME_UNKNOWN" ||
          latest.outcome === "COMMITTED_OUTPUT_INVALID")
      ) {
        targetAttempt = latest;
        break;
      }
    }

    if (!targetAttempt) {
      throw new RecoveryError(
        409,
        RECOVERY_ERROR_CODES.RECOVERY_INVALID_STATE,
        "No failed or uncertain step attempt requires recovery.",
      );
    }

    const ws = stepById.get(targetAttempt.workflowStepId);
    const logicalStepId = ws?.logicalStepId ?? targetAttempt.actionId;
    const actionMeta = this.registry.getPublicMetadata(targetAttempt.actionId);
    const resolvedInput = (targetAttempt.resolvedInputJson ?? {}) as Record<string, unknown>;
    const actionMode = resolvedInput.mode as "PREPARE" | "EXECUTE" | undefined;

    // Count all attempts for this logical step in this execution (survives restarts)
    const stepAttemptsCount = execution.stepAttempts.filter(
      (a) => a.workflowStepId === targetAttempt.workflowStepId,
    ).length;
    const durableAttemptCount = Math.max(1, stepAttemptsCount);

    let actorAuthorized = true;
    try {
      this.registry.checkAuthorization(targetAttempt.actionId, params.actor, resolvedInput);
    } catch {
      actorAuthorized = false;
    }

    const cancelRequested = execution.cancelRequestedAt !== null;

    if (cancelRequested) {
      const attempt = await this.repository.recordRecoveryAttempt({
        id: crypto.randomUUID(),
        workflowId: workflow.id,
        executionId: execution.id,
        planHash: execution.planHash,
        planVersion: execution.planVersion,
        logicalStepId,
        workflowStepId: targetAttempt.workflowStepId,
        failedAttemptId: targetAttempt.id,
        actionId: targetAttempt.actionId,
        attemptNumber: durableAttemptCount,
        maxAttempts: actionMeta.retryPolicy.maxAttempts,
        failureCategory: "CANCELLATION",
        outcomeClassification: targetAttempt.outcome,
        decision: "CANCELLED",
        status: "CANCELLED",
        reason: "Workflow cancellation requested; recovery stopped.",
        reconciliationStatus: "NOT_NEEDED",
        actor: params.actor,
        correlationId: params.correlationId,
        auditEventType: "WORKFLOW_RECOVERY_BLOCKED",
      });
      return {
        workflowId: workflow.id,
        executionId: execution.id,
        workflowStatus: workflow.status,
        attempts: [attempt],
        latestDecision: "CANCELLED",
        reconciliationStatus: "NOT_NEEDED",
        requiresHumanAction: false,
        canRetry: false,
        continuedExecution: null,
      };
    }

    // Reconcile unknown or committed-invalid outcomes first
    if (
      targetAttempt.outcome === "OUTCOME_UNKNOWN" ||
      targetAttempt.outcome === "COMMITTED_OUTPUT_INVALID"
    ) {
      if (!actorAuthorized) {
        const deniedAttempt = await this.repository.recordRecoveryAttempt({
          id: crypto.randomUUID(),
          workflowId: workflow.id,
          executionId: execution.id,
          planHash: execution.planHash,
          planVersion: execution.planVersion,
          logicalStepId,
          workflowStepId: targetAttempt.workflowStepId,
          failedAttemptId: targetAttempt.id,
          actionId: targetAttempt.actionId,
          attemptNumber: durableAttemptCount,
          maxAttempts: actionMeta.retryPolicy.maxAttempts,
          failureCategory: "AUTHORIZATION_REVOKED",
          outcomeClassification: targetAttempt.outcome,
          decision: "STOP_UNAUTHORIZED",
          status: "BLOCKED",
          reason: "Current actor lacks authorization to reconcile or resume this operation.",
          reconciliationStatus: "OUTCOME_UNKNOWN",
          actor: params.actor,
          correlationId: params.correlationId,
          auditEventType: "WORKFLOW_RECOVERY_BLOCKED",
        });
        return {
          workflowId: workflow.id,
          executionId: execution.id,
          workflowStatus: workflow.status,
          attempts: [deniedAttempt],
          latestDecision: "STOP_UNAUTHORIZED",
          reconciliationStatus: "OUTCOME_UNKNOWN",
          requiresHumanAction: true,
          canRetry: false,
          continuedExecution: null,
        };
      }

      const reconciled = await reconcileUnknownStepOutcome({
        prisma: this.prisma,
        registry: this.registry,
        actor: params.actor,
        workflowId: workflow.id,
        executionId: execution.id,
        logicalStepId,
        actionId: targetAttempt.actionId,
        idempotencyKey: targetAttempt.idempotencyKey,
        resolvedInput,
        operationRef: targetAttempt.operationRefJson as Record<string, unknown> | null,
        expectedRequestHash:
          targetAttempt.actionId === "reports.generate" &&
          typeof resolvedInput.reportType === "string"
            ? computeReportRequestHash({
                reportType: resolvedInput.reportType as
                  "FAILED_PAYMENTS" | "INVENTORY_REPLENISHMENT" | "SALES_SUMMARY",
                format: "CSV",
                title: typeof resolvedInput.title === "string" ? resolvedInput.title : undefined,
                filters: ((resolvedInput.filters as Record<string, unknown> | undefined) ??
                  {}) as never,
              })
            : undefined,
        expectedReportType:
          targetAttempt.actionId === "reports.generate"
            ? (resolvedInput.reportType as string | undefined)
            : undefined,
        expectedReportFormat: targetAttempt.actionId === "reports.generate" ? "CSV" : undefined,
        expectedSourceScope:
          targetAttempt.actionId === "reports.generate"
            ? (resolvedInput.filters as Record<string, unknown> | undefined)
            : undefined,
      });

      if (
        (reconciled.status === "CONFIRMED_COMMITTED" ||
          reconciled.status === "COMMITTED_OUTPUT_UNAVAILABLE") &&
        reconciled.recoveredOutput
      ) {
        const newClaim = crypto.randomUUID();
        await this.repository.claimRecoveryForExecution({
          workflowId: workflow.id,
          executionId: execution.id,
          actorUserId: params.actor.userId,
          newClaimToken: newClaim,
        });

        await this.repository.applyReconciledStepOutput({
          workflowId: workflow.id,
          executionId: execution.id,
          claimToken: newClaim,
          planHash: execution.planHash,
          planVersion: execution.planVersion,
          workflowStepId: targetAttempt.workflowStepId,
          failedAttemptId: targetAttempt.id,
          recoveredOutput: reconciled.recoveredOutput,
        });

        const continued = await this.executionService.executeWorkflow({
          workflowId: workflow.id,
          actor: params.actor,
          correlationId: params.correlationId,
          request: {
            idempotencyKey: params.request.idempotencyKey,
          },
          expectedRecoveryClaimToken: newClaim,
          signal: params.signal,
        });

        const recAttempt = await this.repository.recordRecoveryAttempt({
          id: crypto.randomUUID(),
          workflowId: workflow.id,
          executionId: execution.id,
          planHash: execution.planHash,
          planVersion: execution.planVersion,
          logicalStepId,
          workflowStepId: targetAttempt.workflowStepId,
          failedAttemptId: targetAttempt.id,
          actionId: targetAttempt.actionId,
          attemptNumber: durableAttemptCount,
          maxAttempts: actionMeta.retryPolicy.maxAttempts,
          failureCategory: "OUTPUT_PERSISTENCE_FAILURE",
          outcomeClassification: targetAttempt.outcome,
          decision: "RESUME_FROM_CHECKPOINT",
          status: "SUCCEEDED",
          reason: "Reconciled committed operation output from PostgreSQL and resumed checkpoint.",
          reconciliationStatus: reconciled.status,
          reconciliationEvidenceJson: reconciled.evidence,
          claimToken: newClaim,
          resolvedAt: new Date(),
          actor: params.actor,
          correlationId: params.correlationId,
          auditEventType: "WORKFLOW_RECONCILIATION_SUCCEEDED",
        });

        return {
          workflowId: workflow.id,
          executionId: execution.id,
          workflowStatus: continued.workflowStatus,
          attempts: [recAttempt],
          latestDecision: "RESUME_FROM_CHECKPOINT",
          reconciliationStatus: reconciled.status,
          requiresHumanAction: false,
          canRetry: false,
          continuedExecution: continued as unknown as Record<string, unknown>,
        };
      }

      if (reconciled.status !== "CONFIRMED_ROLLED_BACK") {
        const unknownAttempt = await this.repository.recordRecoveryAttempt({
          id: crypto.randomUUID(),
          workflowId: workflow.id,
          executionId: execution.id,
          planHash: execution.planHash,
          planVersion: execution.planVersion,
          logicalStepId,
          workflowStepId: targetAttempt.workflowStepId,
          failedAttemptId: targetAttempt.id,
          actionId: targetAttempt.actionId,
          attemptNumber: durableAttemptCount,
          maxAttempts: actionMeta.retryPolicy.maxAttempts,
          failureCategory: "UNKNOWN_TRANSACTION_OUTCOME",
          outcomeClassification: targetAttempt.outcome,
          decision: "STOP_OUTCOME_UNKNOWN",
          status: "BLOCKED",
          reason:
            "Operation outcome remains unknown after reconciliation; blind retry is forbidden.",
          reconciliationStatus: reconciled.status,
          reconciliationEvidenceJson: reconciled.evidence,
          actor: params.actor,
          correlationId: params.correlationId,
          auditEventType: "WORKFLOW_OUTCOME_UNKNOWN_PRESERVED",
        });
        return {
          workflowId: workflow.id,
          executionId: execution.id,
          workflowStatus: workflow.status,
          attempts: [unknownAttempt],
          latestDecision: "STOP_OUTCOME_UNKNOWN",
          reconciliationStatus: reconciled.status,
          requiresHumanAction: true,
          canRetry: false,
          continuedExecution: null,
        };
      }
    }

    const failureCategory = classifyExecutionFailure({
      errorCode: targetAttempt.errorCode,
      errorMessage: targetAttempt.errorMessage,
      outcomeClassification: targetAttempt.outcome,
      cancelRequested,
    });

    let approvalValidAndUnconsumed = false;
    let snapshotValid = false;
    if (
      (targetAttempt.actionId === "products.update_price" ||
        targetAttempt.actionId === "purchase_orders.create_draft") &&
      actionMode === "EXECUTE"
    ) {
      const confId = resolvedInput.confirmationId as string | undefined;
      if (confId) {
        const approval = await this.prisma.workflowApproval.findFirst({
          where: {
            workflowId: workflow.id,
            executionId: execution.id,
            logicalStepId,
            confirmationId: confId,
            status: "APPROVED",
            expiresAt: { gt: new Date() },
          },
        });
        approvalValidAndUnconsumed = Boolean(approval);
        snapshotValid = failureCategory !== "STALE_RESOURCE_SNAPSHOT";
      }
    }

    const nowMs = Date.now();
    const policy = evaluateRecoveryPolicy({
      actionMeta,
      actionMode,
      failureCategory,
      outcomeClassification: targetAttempt.outcome,
      currentAttemptsUsed: stepAttemptsCount,
      nowMs,
      deadlineMs: execution.deadlineAt?.getTime() ?? null,
      cancelRequested,
      actorAuthorized,
      approvalValidAndUnconsumed,
      snapshotValid,
    });

    if (policy.decision !== "RETRY_SAFE") {
      const stoppedAttempt = await this.repository.recordRecoveryAttempt({
        id: crypto.randomUUID(),
        workflowId: workflow.id,
        executionId: execution.id,
        planHash: execution.planHash,
        planVersion: execution.planVersion,
        logicalStepId,
        workflowStepId: targetAttempt.workflowStepId,
        failedAttemptId: targetAttempt.id,
        actionId: targetAttempt.actionId,
        attemptNumber: durableAttemptCount,
        maxAttempts: policy.maxAttempts,
        failureCategory,
        outcomeClassification: targetAttempt.outcome,
        decision: policy.decision,
        status:
          policy.decision === "STOP_RETRY_EXHAUSTED"
            ? "EXHAUSTED"
            : policy.decision === "STOP_PERMANENT_FAILURE"
              ? "FAILED"
              : "BLOCKED",
        reason: policy.reason,
        reconciliationStatus: "NOT_NEEDED",
        actor: params.actor,
        correlationId: params.correlationId,
        auditEventType: "WORKFLOW_RECOVERY_STOPPED",
      });
      return {
        workflowId: workflow.id,
        executionId: execution.id,
        workflowStatus: workflow.status,
        attempts: [stoppedAttempt],
        latestDecision: policy.decision,
        reconciliationStatus: "NOT_NEEDED",
        requiresHumanAction: policy.requiresHumanAction,
        canRetry: false,
        continuedExecution: null,
      };
    }

    if (policy.backoffMs && policy.backoffMs > 0) {
      await this.sleepFn(policy.backoffMs);
    }

    const newClaim = crypto.randomUUID();
    await this.repository.claimRecoveryForExecution({
      workflowId: workflow.id,
      executionId: execution.id,
      actorUserId: params.actor.userId,
      newClaimToken: newClaim,
    });

    const continued = await this.executionService.executeWorkflow({
      workflowId: workflow.id,
      actor: params.actor,
      correlationId: params.correlationId,
      request: {
        idempotencyKey: params.request.idempotencyKey,
      },
      expectedRecoveryClaimToken: newClaim,
      signal: params.signal,
    });

    const succeededAttempt = await this.repository.recordRecoveryAttempt({
      id: crypto.randomUUID(),
      workflowId: workflow.id,
      executionId: execution.id,
      planHash: execution.planHash,
      planVersion: execution.planVersion,
      logicalStepId,
      workflowStepId: targetAttempt.workflowStepId,
      failedAttemptId: targetAttempt.id,
      actionId: targetAttempt.actionId,
      attemptNumber: Math.min(stepAttemptsCount + 1, policy.maxAttempts),
      maxAttempts: policy.maxAttempts,
      failureCategory,
      outcomeClassification: targetAttempt.outcome,
      decision: "RETRY_SAFE",
      status: continued.workflowStatus === "VERIFYING" ? "SUCCEEDED" : "FAILED",
      reason: policy.reason,
      reconciliationStatus: "CONFIRMED_NO_EFFECT",
      claimToken: newClaim,
      backoffMs: policy.backoffMs,
      nextRetryAt: policy.backoffMs ? new Date(nowMs + policy.backoffMs) : null,
      resolvedAt: new Date(),
      actor: params.actor,
      correlationId: params.correlationId,
      auditEventType:
        continued.workflowStatus === "VERIFYING"
          ? "WORKFLOW_RETRY_SUCCEEDED"
          : "WORKFLOW_RETRY_FAILED",
    });

    return {
      workflowId: workflow.id,
      executionId: execution.id,
      workflowStatus: continued.workflowStatus,
      attempts: [succeededAttempt],
      latestDecision: "RETRY_SAFE",
      reconciliationStatus: "CONFIRMED_NO_EFFECT",
      requiresHumanAction: false,
      canRetry: false,
      continuedExecution: continued as unknown as Record<string, unknown>,
    };
  }
}
