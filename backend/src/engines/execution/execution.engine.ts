import {
  EXECUTION_ERROR_CODES,
  normalizedIntentSchema,
  workflowPlanSchema,
  type ExecutionOutcome,
  type PlanStep,
  type PublicActionMetadata,
  type StepExecutionSummary,
  type TrustedRuntimeOutputEnvelope,
  type WorkflowExecutionResult,
  type WorkflowPlan,
} from "@intentflow/shared";
import type { ActionRegistry } from "../action-registry/action-registry.js";
import type { PermissionEngine } from "../permissions/permission.engine.js";
import type { AuthenticatedUser } from "../permissions/permission.types.js";
import { topologicalSortSteps } from "../planner/dependency-graph.js";
import { computeCanonicalPlanHash } from "../planner/plan-hash.js";
import { validateWorkflowPlan } from "../planner/plan-validator.js";
import { computeActionRegistryVersion } from "../planner/planner.engine.js";
import type {
  AllowedFailureInjectionScenario,
  ControlledFailureInjector,
} from "../recovery/failure-injector.js";
import { createExecutionDeadlineController } from "./execution-deadline.js";
import { ExecutionError } from "./execution.errors.js";
import { resolveStepRuntimeInput } from "./runtime-binding-resolver.js";
import { executePlanStepWithRetries, type StepAttemptCompletionRecord } from "./step-executor.js";

export function isStepApprovalGated(step: PlanStep, meta: PublicActionMetadata): boolean {
  if (step.concreteInput.mode === "PREPARE") {
    return false;
  }
  return (
    step.requiresFutureApproval === true ||
    step.concreteInput.mode === "EXECUTE" ||
    meta.approvalPolicy === "REQUIRED"
  );
}

export function deriveActualOutputCompleteness(
  actionId: string,
  output: Record<string, unknown>,
): string {
  if (output.isCompleteDataset === false) {
    return "BOUNDED_PAGE";
  }
  if (output.isCompleteDataset === true) {
    return "COMPLETE_SELECTION";
  }
  if (actionId === "products.compare" && Array.isArray(output.products)) {
    return "COMPLETE_SELECTION";
  }
  if (actionId === "inventory.calculate_reorder" && output.totalReorderUnits !== undefined) {
    return "COMPLETE_SELECTION";
  }
  if (actionId === "suppliers.resolve" && Array.isArray(output.suppliers)) {
    return "COMPLETE_SELECTION";
  }
  if (
    actionId === "payments.analyze_failures" ||
    actionId === "sales.get_summary" ||
    actionId === "sales.compare"
  ) {
    return "AGGREGATE_COMPLETE";
  }
  if (
    actionId === "reports.generate" &&
    typeof output.reportId === "string" &&
    output.artifactDescriptor !== null &&
    typeof output.artifactDescriptor === "object"
  ) {
    return "AGGREGATE_COMPLETE";
  }
  if (
    actionId === "reports.export" &&
    (typeof output.protectedDownloadPath === "string" || typeof output.downloadUrl === "string")
  ) {
    return "COMPLETE_SELECTION";
  }
  if (actionId === "products.update_price") {
    if (
      output.stage === "PREVIEW" &&
      output.preview &&
      typeof output.preview === "object" &&
      typeof (output.preview as Record<string, unknown>).confirmationId === "string"
    ) {
      return "VALIDATED_FILTER_SCOPE";
    }
    if (output.stage === "EXECUTED" && output.result) {
      return "VALIDATED_FILTER_SCOPE";
    }
  }
  if (actionId === "purchase_orders.create_draft") {
    if (
      output.stage === "PREVIEW" &&
      output.preview &&
      typeof output.preview === "object" &&
      typeof (output.preview as Record<string, unknown>).confirmationId === "string"
    ) {
      return "COMPLETE_SELECTION";
    }
    if (output.stage === "EXECUTED" && output.result) {
      return "COMPLETE_SELECTION";
    }
  }
  return "INCOMPLETE_OR_UNKNOWN";
}

export interface ApprovalBoundaryQuery {
  workflowId: string;
  workflowOwnerUserId: string;
  executionId: string;
  planHash: string;
  planVersion: number;
  logicalStepId: string;
  workflowStepId: string;
  actionId: string;
  actionVersion: number;
  confirmationId: string;
}

export interface ExecutionPersistenceAdapter {
  markStepRunning(params: {
    workflowId: string;
    logicalStepId: string;
    executionId: string;
    claimToken: string;
    currentStepIndex: number;
  }): Promise<{ workflowStepId: string }>;
  reserveStepAttempt(params: {
    executionId: string;
    claimToken: string;
    workflowStepId: string;
    attemptNumber: number;
    actionId: string;
    actionVersion: number;
    planHash: string;
    planVersion: number;
    scopeId: string;
    idempotencyKey: string;
    resolvedInput: Record<string, unknown>;
  }): Promise<{ attemptId: string }>;
  markAttemptInvocationStarted(attemptId: string, claimToken: string): Promise<void>;
  completeStepAttempt(
    attemptId: string,
    claimToken: string,
    record: StepAttemptCompletionRecord,
  ): Promise<void>;
  markAttemptReconciliationRequired(
    attemptId: string,
    claimToken: string,
    message: string,
  ): Promise<void>;
  markStepCompleted(params: {
    workflowStepId: string;
    executionId: string;
    claimToken: string;
    status: "SUCCEEDED" | "FAILED";
    outcome: ExecutionOutcome;
    attemptCount: number;
    durationMs: number;
    output: Record<string, unknown> | null;
    errorCode: string | null;
    errorCategory: string | null;
    errorMessage: string | null;
  }): Promise<void>;
  findApprovedApprovalForStep(params: ApprovalBoundaryQuery): Promise<{ id: string } | null>;
  createPendingApprovalAndPause(params: {
    workflowId: string;
    executionId: string;
    claimToken: string;
    planHash: string;
    planVersion: number;
    logicalStepId: string;
    workflowStepId: string;
    actionId: string;
    actionVersion: number;
    confirmationId: string;
    previewOutput: Record<string, unknown> | null;
    actor: AuthenticatedUser;
    correlationId: string;
  }): Promise<void>;
  isCancellationRequested(executionId: string): Promise<boolean>;
  finalizeExecution(params: {
    workflowId: string;
    executionId: string;
    claimToken: string;
    workflowStatus: "AWAITING_APPROVAL" | "VERIFYING" | "FAILED" | "BLOCKED" | "CANCELLED";
    executionStatus:
      "PAUSED_FOR_APPROVAL" | "AWAITING_VERIFICATION" | "FAILED" | "OUTCOME_UNKNOWN" | "CANCELLED";
    pausedAtStepId: string | null;
    failureCategory?: string | null;
    failureCode?: string | null;
    failureMessage?: string | null;
    actor: AuthenticatedUser;
    correlationId: string;
    auditEventType: string;
    auditOutcome: "SUCCEEDED" | "FAILED" | "INFO";
    detailsJson: Record<string, unknown>;
  }): Promise<void>;
}

export interface PersistedStepSnapshot {
  id: string;
  logicalStepId: string;
  stepIndex: number;
  actionId: string;
  status: "PENDING" | "RUNNING" | "SUCCEEDED" | "FAILED" | "RETRYING" | "SKIPPED" | "CANCELLED";
  lastOutcome: ExecutionOutcome;
  outputJson: unknown;
  attemptCount: number;
  durationMs: number | null;
  errorCode: string | null;
  errorMessage: string | null;
  latestAttemptId?: string | null;
  latestAttemptNumber?: number | null;
  latestAttemptPlanHash?: string | null;
  latestAttemptPlanVersion?: number | null;
  latestAttemptExecutionId?: string | null;
  latestAttemptActionVersion?: number | null;
  latestAttemptScopeId?: string | null;
  latestAttemptCompleteness?: string | null;
}

export class WorkflowExecutionEngine {
  private readonly registry: ActionRegistry;
  private readonly permissionEngine: PermissionEngine;

  constructor(params: { registry: ActionRegistry; permissionEngine: PermissionEngine }) {
    this.registry = params.registry;
    this.permissionEngine = params.permissionEngine;
  }

  validateExecutablePlan(params: {
    rawPlanJson: unknown;
    rawIntentJson: unknown;
    actor: AuthenticatedUser;
  }): WorkflowPlan {
    const parsedPlan = workflowPlanSchema.safeParse(params.rawPlanJson);
    if (!parsedPlan.success) {
      throw new ExecutionError({
        statusCode: 422,
        code: EXECUTION_ERROR_CODES.EXECUTION_PLAN_INVALID,
        message: "Workflow plan failed schema validation before execution.",
        classification: "PERMANENT",
        outcome: "NOT_EXECUTED",
      });
    }
    const plan = parsedPlan.data;

    const currentRegistryVersion = computeActionRegistryVersion(this.registry);
    if (plan.registryVersion !== currentRegistryVersion) {
      throw new ExecutionError({
        statusCode: 409,
        code: EXECUTION_ERROR_CODES.EXECUTION_REGISTRY_DRIFT,
        message: `Plan registryVersion '${plan.registryVersion}' does not match current ActionRegistry '${currentRegistryVersion}'.`,
        classification: "CONFLICT",
        outcome: "NOT_EXECUTED",
      });
    }

    const expectedHash = computeCanonicalPlanHash(plan);
    if (expectedHash !== plan.planHash) {
      throw new ExecutionError({
        statusCode: 409,
        code: EXECUTION_ERROR_CODES.EXECUTION_PLAN_HASH_MISMATCH,
        message: "Workflow plan hash mismatch detected before execution.",
        classification: "CONFLICT",
        outcome: "NOT_EXECUTED",
      });
    }

    const parsedIntent = normalizedIntentSchema.safeParse(params.rawIntentJson);
    if (!parsedIntent.success) {
      throw new ExecutionError({
        statusCode: 422,
        code: EXECUTION_ERROR_CODES.EXECUTION_PLAN_INVALID,
        message: "Persisted workflow intent is invalid for execution.",
        classification: "PERMANENT",
        outcome: "NOT_EXECUTED",
      });
    }

    const validation = validateWorkflowPlan({
      plan,
      intent: parsedIntent.data,
      actor: params.actor,
      registry: this.registry,
      permissionEngine: this.permissionEngine,
    });
    if (!validation.valid) {
      throw new ExecutionError({
        statusCode: validation.currentlyAuthorized ? 422 : 403,
        code: validation.currentlyAuthorized
          ? EXECUTION_ERROR_CODES.EXECUTION_PLAN_INVALID
          : EXECUTION_ERROR_CODES.EXECUTION_PERMISSION_DENIED,
        message: `Plan failed pre-execution validation: ${validation.errors[0] ?? "invalid plan"}`,
        classification: validation.currentlyAuthorized ? "PERMANENT" : "AUTHORIZATION",
        outcome: "NOT_EXECUTED",
        details: { errors: validation.errors },
      });
    }

    return plan;
  }

  async executeClaimedWorkflow(params: {
    workflowId: string;
    ownerUserId: string;
    executionId: string;
    claimToken: string;
    plan: WorkflowPlan;
    planVersion: number;
    persistedSteps: readonly PersistedStepSnapshot[];
    actor: AuthenticatedUser;
    correlationId: string;
    deadlineMs: number;
    startedAt: Date;
    persistence: ExecutionPersistenceAdapter;
    signal?: AbortSignal;
    failureInjector?: ControlledFailureInjector;
    simulateFailure?: AllowedFailureInjectionScenario;
  }): Promise<WorkflowExecutionResult> {
    const deadline = createExecutionDeadlineController({
      deadlineMs: params.deadlineMs,
      parentSignal: params.signal,
    });

    const trustedOutputs = new Map<string, TrustedRuntimeOutputEnvelope>();
    const stepStatuses = new Map<string, string>();
    const stepSummaries = new Map<string, StepExecutionSummary>();
    const planStepById = new Map(params.plan.steps.map((s) => [s.stepId, s]));

    const persistedStepIdByLogicalId = new Map<string, string>();

    for (const ps of params.persistedSteps) {
      persistedStepIdByLogicalId.set(ps.logicalStepId, ps.id);
      stepStatuses.set(ps.logicalStepId, ps.status);
      if (
        ps.status === "SUCCEEDED" &&
        ps.outputJson !== null &&
        typeof ps.outputJson === "object" &&
        !Array.isArray(ps.outputJson) &&
        ps.latestAttemptId &&
        ps.latestAttemptNumber &&
        ps.latestAttemptExecutionId &&
        ps.latestAttemptPlanHash &&
        ps.latestAttemptPlanVersion &&
        ps.latestAttemptActionVersion &&
        ps.latestAttemptScopeId
      ) {
        const persistedOutput = ps.outputJson as Record<string, unknown>;
        trustedOutputs.set(ps.logicalStepId, {
          workflowId: params.workflowId,
          executionId: ps.latestAttemptExecutionId,
          planHash: ps.latestAttemptPlanHash,
          planVersion: ps.latestAttemptPlanVersion,
          logicalStepId: ps.logicalStepId,
          persistedStepId: ps.id,
          actionId: ps.actionId,
          actionVersion: ps.latestAttemptActionVersion,
          attemptId: ps.latestAttemptId,
          attemptNumber: ps.latestAttemptNumber,
          scopeId: ps.latestAttemptScopeId,
          completeness:
            ps.latestAttemptCompleteness ??
            deriveActualOutputCompleteness(ps.actionId, persistedOutput),
          validatedOutput: persistedOutput,
        });
      }
      stepSummaries.set(ps.logicalStepId, {
        stepId: ps.logicalStepId,
        stepIndex: ps.stepIndex,
        actionId: ps.actionId,
        status: ps.status,
        outcome: ps.lastOutcome,
        attemptCount: ps.attemptCount,
        durationMs: ps.durationMs,
        errorCode: ps.errorCode,
        errorMessage: ps.errorMessage,
      });
    }

    const topo = topologicalSortSteps(params.plan.steps, params.plan.edges);
    if (!topo.acyclic) {
      deadline.dispose();
      throw new ExecutionError({
        statusCode: 422,
        code: EXECUTION_ERROR_CODES.EXECUTION_PLAN_INVALID,
        message: "Workflow plan DAG is cyclic.",
        classification: "PERMANENT",
        outcome: "NOT_EXECUTED",
      });
    }

    try {
      for (const stepId of topo.orderedStepIds) {
        const step = planStepById.get(stepId);
        if (!step) continue;

        const existingSummary = stepSummaries.get(step.stepId);
        if (existingSummary?.status === "SUCCEEDED" && trustedOutputs.has(step.stepId)) {
          continue;
        }

        const cancelled = await params.persistence.isCancellationRequested(params.executionId);
        if (cancelled) {
          await params.persistence.finalizeExecution({
            workflowId: params.workflowId,
            executionId: params.executionId,
            claimToken: params.claimToken,
            workflowStatus: "CANCELLED",
            executionStatus: "CANCELLED",
            pausedAtStepId: null,
            actor: params.actor,
            correlationId: params.correlationId,
            auditEventType: "WORKFLOW_EXECUTION_CANCELLED",
            auditOutcome: "INFO",
            detailsJson: { haltedBeforeStepId: step.stepId },
          });
          return {
            executionId: params.executionId,
            workflowId: params.workflowId,
            workflowStatus: "CANCELLED",
            executionStatus: "CANCELLED",
            planHash: params.plan.planHash,
            planVersion: params.planVersion,
            pausedAtStepId: null,
            requiresApproval: false,
            readyForVerification: false,
            steps: [...stepSummaries.values()].sort((a, b) => a.stepIndex - b.stepIndex),
            startedAt: params.startedAt.toISOString(),
            completedAt: new Date().toISOString(),
          };
        }

        deadline.assertNotExpiredOrCancelled(false);

        const meta = this.registry.getPublicMetadata(step.actionId);
        let approvalEvidenceId: string | undefined;

        if (isStepApprovalGated(step, meta)) {
          // IF-064: Exact approval and confirmation association — missing confirmationId immediately blocks/pauses
          let boundConfirmationId: string | undefined;
          const confBinding = step.symbolicBindings.find((b) => b.targetInput === "confirmationId");
          if (confBinding) {
            const upstream = trustedOutputs.get(confBinding.sourceStepId);
            const rawConf = upstream?.validatedOutput[confBinding.sourceOutput];
            if (typeof rawConf === "string") {
              boundConfirmationId = rawConf;
            } else if (
              rawConf &&
              typeof rawConf === "object" &&
              !Array.isArray(rawConf) &&
              typeof (rawConf as Record<string, unknown>).confirmationId === "string"
            ) {
              boundConfirmationId = (rawConf as Record<string, unknown>).confirmationId as string;
            }
          } else if (typeof step.concreteInput.confirmationId === "string") {
            boundConfirmationId = step.concreteInput.confirmationId;
          }

          const persistedStepId = persistedStepIdByLogicalId.get(step.stepId);
          const approved =
            boundConfirmationId && persistedStepId
              ? await params.persistence.findApprovedApprovalForStep({
                  workflowId: params.workflowId,
                  workflowOwnerUserId: params.ownerUserId,
                  executionId: params.executionId,
                  planHash: params.plan.planHash,
                  planVersion: params.planVersion,
                  logicalStepId: step.stepId,
                  workflowStepId: persistedStepId,
                  actionId: step.actionId,
                  actionVersion: step.actionVersion,
                  confirmationId: boundConfirmationId,
                })
              : null;
          if (!approved) {
            if (boundConfirmationId && persistedStepId) {
              const confBindingUpstream = step.symbolicBindings.find(
                (b) => b.targetInput === "confirmationId",
              );
              const previewOut = confBindingUpstream
                ? (trustedOutputs.get(confBindingUpstream.sourceStepId)?.validatedOutput ?? null)
                : null;
              await params.persistence.createPendingApprovalAndPause({
                workflowId: params.workflowId,
                executionId: params.executionId,
                claimToken: params.claimToken,
                planHash: params.plan.planHash,
                planVersion: params.planVersion,
                logicalStepId: step.stepId,
                workflowStepId: persistedStepId,
                actionId: step.actionId,
                actionVersion: step.actionVersion,
                confirmationId: boundConfirmationId,
                previewOutput: previewOut,
                actor: params.actor,
                correlationId: params.correlationId,
              });
            } else {
              await params.persistence.finalizeExecution({
                workflowId: params.workflowId,
                executionId: params.executionId,
                claimToken: params.claimToken,
                workflowStatus: "AWAITING_APPROVAL",
                executionStatus: "PAUSED_FOR_APPROVAL",
                pausedAtStepId: step.stepId,
                actor: params.actor,
                correlationId: params.correlationId,
                auditEventType: "WORKFLOW_PAUSED_FOR_APPROVAL",
                auditOutcome: "INFO",
                detailsJson: {
                  pausedAtStepId: step.stepId,
                  actionId: step.actionId,
                  confirmationId: boundConfirmationId ?? null,
                },
              });
            }
            return {
              executionId: params.executionId,
              workflowId: params.workflowId,
              workflowStatus: "AWAITING_APPROVAL",
              executionStatus: "PAUSED_FOR_APPROVAL",
              planHash: params.plan.planHash,
              planVersion: params.planVersion,
              pausedAtStepId: step.stepId,
              requiresApproval: true,
              readyForVerification: false,
              steps: [...stepSummaries.values()].sort((a, b) => a.stepIndex - b.stepIndex),
              startedAt: params.startedAt.toISOString(),
              completedAt: null,
            };
          }
          approvalEvidenceId = approved.id;
        }

        const resolvedInput = resolveStepRuntimeInput({
          step,
          context: {
            workflowId: params.workflowId,
            executionId: params.executionId,
            planHash: params.plan.planHash,
            planVersion: params.planVersion,
            trustedOutputs,
            stepStatuses,
          },
          registry: this.registry,
        });

        const { workflowStepId } = await params.persistence.markStepRunning({
          workflowId: params.workflowId,
          logicalStepId: step.stepId,
          executionId: params.executionId,
          claimToken: params.claimToken,
          currentStepIndex: step.stepIndex,
        });
        stepStatuses.set(step.stepId, "RUNNING");

        const stepResult = await executePlanStepWithRetries({
          workflowId: params.workflowId,
          executionId: params.executionId,
          claimToken: params.claimToken,
          workflowStepId,
          planHash: params.plan.planHash,
          planVersion: params.planVersion,
          step,
          resolvedInput,
          actor: params.actor,
          correlationId: params.correlationId,
          approvalEvidenceId,
          registry: this.registry,
          deadline,
          isCancellationRequested: () =>
            params.persistence.isCancellationRequested(params.executionId),
          onAttemptReserved: (input) =>
            params.persistence.reserveStepAttempt({
              executionId: params.executionId,
              claimToken: params.claimToken,
              workflowStepId,
              attemptNumber: input.attemptNumber,
              actionId: step.actionId,
              actionVersion: step.actionVersion,
              planHash: params.plan.planHash,
              planVersion: params.planVersion,
              scopeId: step.scopeId,
              idempotencyKey: input.idempotencyKey,
              resolvedInput: input.resolvedInput,
            }),
          onAttemptInvocationStarted: (attemptId) =>
            params.persistence.markAttemptInvocationStarted(attemptId, params.claimToken),
          onAttemptCompleted: (attemptId, record) =>
            params.persistence.completeStepAttempt(attemptId, params.claimToken, record),
          onMarkReconciliationRequired: (attemptId, message) =>
            params.persistence.markAttemptReconciliationRequired(
              attemptId,
              params.claimToken,
              message,
            ),
          deriveCompleteness: deriveActualOutputCompleteness,
          failureInjector: params.failureInjector,
          simulateFailure: params.simulateFailure,
        });

        await params.persistence.markStepCompleted({
          workflowStepId,
          executionId: params.executionId,
          claimToken: params.claimToken,
          status: stepResult.succeeded ? "SUCCEEDED" : "FAILED",
          outcome: stepResult.finalOutcome,
          attemptCount: stepResult.attemptCount,
          durationMs: stepResult.totalDurationMs,
          output: stepResult.output,
          errorCode: stepResult.errorCode,
          errorCategory: stepResult.errorCategory,
          errorMessage: stepResult.errorMessage,
        });

        stepStatuses.set(step.stepId, stepResult.succeeded ? "SUCCEEDED" : "FAILED");
        stepSummaries.set(step.stepId, {
          stepId: step.stepId,
          stepIndex: step.stepIndex,
          actionId: step.actionId,
          status: stepResult.succeeded ? "SUCCEEDED" : "FAILED",
          outcome: stepResult.finalOutcome,
          attemptCount: stepResult.attemptCount,
          durationMs: stepResult.totalDurationMs,
          errorCode: stepResult.errorCode,
          errorMessage: stepResult.errorMessage,
        });

        if (stepResult.succeeded && stepResult.output) {
          trustedOutputs.set(step.stepId, {
            workflowId: params.workflowId,
            executionId: params.executionId,
            planHash: params.plan.planHash,
            planVersion: params.planVersion,
            logicalStepId: step.stepId,
            persistedStepId: workflowStepId,
            actionId: step.actionId,
            actionVersion: step.actionVersion,
            attemptId: stepResult.lastAttemptId,
            attemptNumber: stepResult.attemptCount,
            scopeId: step.scopeId,
            completeness: deriveActualOutputCompleteness(step.actionId, stepResult.output),
            validatedOutput: stepResult.output,
          });
          continue;
        }

        const isUnknownOutcome: boolean =
          stepResult.finalOutcome === ("OUTCOME_UNKNOWN" as ExecutionOutcome) ||
          stepResult.finalOutcome === ("COMMITTED_OUTPUT_INVALID" as ExecutionOutcome);
        const targetWorkflowStatus = isUnknownOutcome ? "BLOCKED" : "FAILED";
        const targetExecStatus = isUnknownOutcome ? "OUTCOME_UNKNOWN" : "FAILED";

        await params.persistence.finalizeExecution({
          workflowId: params.workflowId,
          executionId: params.executionId,
          claimToken: params.claimToken,
          workflowStatus: targetWorkflowStatus,
          executionStatus: targetExecStatus,
          pausedAtStepId: null,
          failureCategory: stepResult.errorCategory,
          failureCode: stepResult.errorCode,
          failureMessage: stepResult.errorMessage,
          actor: params.actor,
          correlationId: params.correlationId,
          auditEventType: isUnknownOutcome
            ? "WORKFLOW_EXECUTION_OUTCOME_UNKNOWN"
            : "WORKFLOW_EXECUTION_FAILED",
          auditOutcome: "FAILED",
          detailsJson: {
            failedStepId: step.stepId,
            actionId: step.actionId,
            outcome: stepResult.finalOutcome,
            errorCode: stepResult.errorCode,
          },
        });

        return {
          executionId: params.executionId,
          workflowId: params.workflowId,
          workflowStatus: targetWorkflowStatus,
          executionStatus: targetExecStatus,
          planHash: params.plan.planHash,
          planVersion: params.planVersion,
          pausedAtStepId: null,
          requiresApproval: false,
          readyForVerification: false,
          steps: [...stepSummaries.values()].sort((a, b) => a.stepIndex - b.stepIndex),
          startedAt: params.startedAt.toISOString(),
          completedAt: new Date().toISOString(),
        };
      }

      // All steps succeeded -> move to VERIFYING (never COMPLETED in Phase 09/09-V)
      await params.persistence.finalizeExecution({
        workflowId: params.workflowId,
        executionId: params.executionId,
        claimToken: params.claimToken,
        workflowStatus: "VERIFYING",
        executionStatus: "AWAITING_VERIFICATION",
        pausedAtStepId: null,
        actor: params.actor,
        correlationId: params.correlationId,
        auditEventType: "WORKFLOW_EXECUTION_READY_FOR_VERIFICATION",
        auditOutcome: "SUCCEEDED",
        detailsJson: {
          planHash: params.plan.planHash,
          stepCount: params.plan.steps.length,
        },
      });

      return {
        executionId: params.executionId,
        workflowId: params.workflowId,
        workflowStatus: "VERIFYING",
        executionStatus: "AWAITING_VERIFICATION",
        planHash: params.plan.planHash,
        planVersion: params.planVersion,
        pausedAtStepId: null,
        requiresApproval: false,
        readyForVerification: true,
        steps: [...stepSummaries.values()].sort((a, b) => a.stepIndex - b.stepIndex),
        startedAt: params.startedAt.toISOString(),
        completedAt: new Date().toISOString(),
      };
    } catch (err) {
      const execErr =
        err instanceof ExecutionError
          ? err
          : new ExecutionError({
              statusCode: 500,
              code: EXECUTION_ERROR_CODES.EXECUTION_STEP_FAILED,
              message: err instanceof Error ? err.message : "Workflow execution aborted.",
              classification: "PERMANENT",
              outcome: "NOT_EXECUTED",
            });

      const isCancelled = execErr.code === EXECUTION_ERROR_CODES.EXECUTION_CANCELLED;
      const isUnknown = execErr.outcome === "OUTCOME_UNKNOWN";
      await params.persistence
        .finalizeExecution({
          workflowId: params.workflowId,
          executionId: params.executionId,
          claimToken: params.claimToken,
          workflowStatus: isCancelled ? "CANCELLED" : isUnknown ? "BLOCKED" : "FAILED",
          executionStatus: isCancelled ? "CANCELLED" : isUnknown ? "OUTCOME_UNKNOWN" : "FAILED",
          pausedAtStepId: null,
          failureCategory: execErr.classification,
          failureCode: execErr.code,
          failureMessage: execErr.message,
          actor: params.actor,
          correlationId: params.correlationId,
          auditEventType: isCancelled
            ? "WORKFLOW_EXECUTION_CANCELLED"
            : isUnknown
              ? "WORKFLOW_EXECUTION_OUTCOME_UNKNOWN"
              : "WORKFLOW_EXECUTION_FAILED",
          auditOutcome: isCancelled ? "INFO" : "FAILED",
          detailsJson: {
            code: execErr.code,
            classification: execErr.classification,
          },
        })
        .catch(() => {
          // If PostgreSQL is unavailable during error finalization, do NOT claim successful persistence.
          // Retain the existing claim & durable pre-invocation attempt evidence for reconciliation.
        });
      throw execErr;
    } finally {
      deadline.dispose();
    }
  }
}
