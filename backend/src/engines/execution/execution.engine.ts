import {
  EXECUTION_ERROR_CODES,
  normalizedIntentSchema,
  workflowPlanSchema,
  type ExecutionOutcome,
  type StepExecutionSummary,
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
import { createExecutionDeadlineController } from "./execution-deadline.js";
import { ExecutionError } from "./execution.errors.js";
import { resolveStepRuntimeInput } from "./runtime-binding-resolver.js";
import { executePlanStepWithRetries, type StepAttemptRecord } from "./step-executor.js";

export interface ExecutionPersistenceAdapter {
  markStepRunning(params: {
    workflowId: string;
    logicalStepId: string;
    executionId: string;
    currentStepIndex: number;
  }): Promise<{ workflowStepId: string }>;
  recordStepAttempt(params: {
    executionId: string;
    workflowStepId: string;
    actionId: string;
    record: StepAttemptRecord;
  }): Promise<void>;
  markStepCompleted(params: {
    workflowStepId: string;
    status: "SUCCEEDED" | "FAILED";
    attemptCount: number;
    durationMs: number;
    output: Record<string, unknown> | null;
    errorCode: string | null;
    errorCategory: string | null;
    errorMessage: string | null;
  }): Promise<void>;
  findApprovedApprovalForStep(params: {
    workflowId: string;
    actionId: string;
  }): Promise<{ id: string } | null>;
  isCancellationRequested(executionId: string): Promise<boolean>;
  finalizeExecution(params: {
    workflowId: string;
    executionId: string;
    workflowStatus: "AWAITING_APPROVAL" | "VERIFYING" | "FAILED" | "BLOCKED" | "CANCELLED";
    executionStatus:
      | "PAUSED_FOR_APPROVAL"
      | "AWAITING_VERIFICATION"
      | "FAILED"
      | "OUTCOME_UNKNOWN"
      | "CANCELLED";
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
  outputJson: unknown;
  attemptCount: number;
  durationMs: number | null;
  errorCode: string | null;
  errorMessage: string | null;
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
    executionId: string;
    plan: WorkflowPlan;
    planVersion: number;
    persistedSteps: readonly PersistedStepSnapshot[];
    actor: AuthenticatedUser;
    correlationId: string;
    deadlineMs: number;
    startedAt: Date;
    persistence: ExecutionPersistenceAdapter;
    signal?: AbortSignal;
  }): Promise<WorkflowExecutionResult> {
    const deadline = createExecutionDeadlineController({
      deadlineMs: params.deadlineMs,
      parentSignal: params.signal,
    });

    const completedStepOutputs = new Map<string, Record<string, unknown>>();
    const stepSummaries = new Map<string, StepExecutionSummary>();

    for (const ps of params.persistedSteps) {
      if (
        ps.status === "SUCCEEDED" &&
        ps.outputJson !== null &&
        typeof ps.outputJson === "object" &&
        !Array.isArray(ps.outputJson)
      ) {
        completedStepOutputs.set(ps.logicalStepId, ps.outputJson as Record<string, unknown>);
      }
      stepSummaries.set(ps.logicalStepId, {
        stepId: ps.logicalStepId,
        stepIndex: ps.stepIndex,
        actionId: ps.actionId,
        status: ps.status,
        outcome: ps.status === "SUCCEEDED" ? "SUCCEEDED" : "NOT_EXECUTED",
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

    const planStepById = new Map(params.plan.steps.map((s) => [s.stepId, s]));

    try {
      for (const stepId of topo.orderedStepIds) {
        const step = planStepById.get(stepId);
        if (!step) continue;

        const existingSummary = stepSummaries.get(step.stepId);
        if (existingSummary?.status === "SUCCEEDED" && completedStepOutputs.has(step.stepId)) {
          continue;
        }

        const cancelled = await params.persistence.isCancellationRequested(params.executionId);
        if (cancelled) {
          await params.persistence.finalizeExecution({
            workflowId: params.workflowId,
            executionId: params.executionId,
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
        if (step.requiresFutureApproval || meta.approvalPolicy === "REQUIRED") {
          const approved = await params.persistence.findApprovedApprovalForStep({
            workflowId: params.workflowId,
            actionId: step.actionId,
          });
          if (!approved) {
            await params.persistence.finalizeExecution({
              workflowId: params.workflowId,
              executionId: params.executionId,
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
              },
            });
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
          completedStepOutputs,
          registry: this.registry,
        });

        const { workflowStepId } = await params.persistence.markStepRunning({
          workflowId: params.workflowId,
          logicalStepId: step.stepId,
          executionId: params.executionId,
          currentStepIndex: step.stepIndex,
        });

        const stepResult = await executePlanStepWithRetries({
          workflowId: params.workflowId,
          executionId: params.executionId,
          planHash: params.plan.planHash,
          step,
          resolvedInput,
          actor: params.actor,
          correlationId: params.correlationId,
          approvalEvidenceId,
          registry: this.registry,
          deadline,
          isCancellationRequested: () =>
            params.persistence.isCancellationRequested(params.executionId),
          onAttemptCompleted: (record) =>
            params.persistence.recordStepAttempt({
              executionId: params.executionId,
              workflowStepId,
              actionId: step.actionId,
              record,
            }),
        });

        await params.persistence.markStepCompleted({
          workflowStepId,
          status: stepResult.succeeded ? "SUCCEEDED" : "FAILED",
          attemptCount: stepResult.attemptCount,
          durationMs: stepResult.totalDurationMs,
          output: stepResult.output,
          errorCode: stepResult.errorCode,
          errorCategory: stepResult.errorCategory,
          errorMessage: stepResult.errorMessage,
        });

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
          completedStepOutputs.set(step.stepId, stepResult.output);
          continue;
        }

        const isUnknownOutcome: boolean =
          stepResult.finalOutcome === ("OUTCOME_UNKNOWN" as ExecutionOutcome);
        const targetWorkflowStatus = isUnknownOutcome ? "BLOCKED" : "FAILED";
        const targetExecStatus = isUnknownOutcome ? "OUTCOME_UNKNOWN" : "FAILED";

        await params.persistence.finalizeExecution({
          workflowId: params.workflowId,
          executionId: params.executionId,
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

      // All steps succeeded -> move to VERIFYING (never COMPLETED in Phase 09)
      await params.persistence.finalizeExecution({
        workflowId: params.workflowId,
        executionId: params.executionId,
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
      await params.persistence.finalizeExecution({
        workflowId: params.workflowId,
        executionId: params.executionId,
        workflowStatus: isCancelled ? "CANCELLED" : "FAILED",
        executionStatus: isCancelled ? "CANCELLED" : "FAILED",
        pausedAtStepId: null,
        failureCategory: execErr.classification,
        failureCode: execErr.code,
        failureMessage: execErr.message,
        actor: params.actor,
        correlationId: params.correlationId,
        auditEventType: isCancelled
          ? "WORKFLOW_EXECUTION_CANCELLED"
          : "WORKFLOW_EXECUTION_FAILED",
        auditOutcome: isCancelled ? "INFO" : "FAILED",
        detailsJson: {
          code: execErr.code,
          classification: execErr.classification,
        },
      });
      throw execErr;
    } finally {
      deadline.dispose();
    }
  }
}
