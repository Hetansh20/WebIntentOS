import type {
  WorkflowCancelRequest,
  WorkflowExecuteRequest,
  WorkflowExecutionResult,
} from "@intentflow/shared";
import type { ActionRegistry } from "../../engines/action-registry/action-registry.js";
import { WorkflowExecutionEngine } from "../../engines/execution/execution.engine.js";
import type { PermissionEngine } from "../../engines/permissions/permission.engine.js";
import type { AuthenticatedUser } from "../../engines/permissions/permission.types.js";
import type {
  AllowedFailureInjectionScenario,
  ControlledFailureInjector,
} from "../../engines/recovery/failure-injector.js";
import type { PrismaClient } from "../../generated/prisma/client.js";
import type { AppLogger } from "../../utils/logger.js";
import { ExecutionRepository } from "./execution.repository.js";

const DEFAULT_EXECUTION_DEADLINE_MS = 45_000;

export class ExecutionService {
  private readonly repository: ExecutionRepository;
  private readonly engine: WorkflowExecutionEngine;
  private readonly logger: AppLogger;
  private readonly failureInjector?: ControlledFailureInjector;

  constructor(params: {
    prisma: PrismaClient;
    registry: ActionRegistry;
    permissionEngine: PermissionEngine;
    logger: AppLogger;
    failureInjector?: ControlledFailureInjector;
  }) {
    this.repository = new ExecutionRepository(params.prisma);
    this.engine = new WorkflowExecutionEngine({
      registry: params.registry,
      permissionEngine: params.permissionEngine,
    });
    this.logger = params.logger;
    this.failureInjector = params.failureInjector;
  }

  async executeWorkflow(params: {
    workflowId: string;
    actor: AuthenticatedUser;
    correlationId: string;
    request: WorkflowExecuteRequest;
    expectedRecoveryClaimToken?: string;
    signal?: AbortSignal;
  }): Promise<WorkflowExecutionResult> {
    const deadlineMs = params.request.deadlineMs ?? DEFAULT_EXECUTION_DEADLINE_MS;
    const claim = await this.repository.claimWorkflowForExecution({
      workflowId: params.workflowId,
      actor: params.actor,
      correlationId: params.correlationId,
      engine: this.engine,
      idempotencyKey: params.request.idempotencyKey,
      expectedPlanVersion: params.request.expectedPlanVersion,
      expectedRecoveryClaimToken: params.expectedRecoveryClaimToken,
      deadlineMs,
    });

    if (claim.kind === "REPLAYED") {
      return claim.result;
    }

    this.logger.info(
      {
        correlationId: params.correlationId,
        workflowId: params.workflowId,
        executionId: claim.executionId,
        planVersion: claim.planVersion,
      },
      "Workflow execution claimed and started",
    );

    return this.engine.executeClaimedWorkflow({
      workflowId: claim.workflowId,
      ownerUserId: claim.ownerUserId,
      executionId: claim.executionId,
      claimToken: claim.claimToken,
      plan: claim.plan,
      planVersion: claim.planVersion,
      persistedSteps: claim.persistedSteps,
      actor: params.actor,
      correlationId: params.correlationId,
      deadlineMs,
      startedAt: claim.startedAt,
      persistence: this.repository.createPersistenceAdapter(),
      signal: params.signal,
      failureInjector: this.failureInjector,
      simulateFailure: params.request.simulateFailure as
        AllowedFailureInjectionScenario | undefined,
    });
  }

  async cancelWorkflow(params: {
    workflowId: string;
    actor: AuthenticatedUser;
    correlationId: string;
    request: WorkflowCancelRequest;
  }): Promise<{ workflowId: string; executionId: string; cancelRequestedAt: string }> {
    return this.repository.requestCancellation({
      workflowId: params.workflowId,
      actor: params.actor,
      correlationId: params.correlationId,
      reason: params.request.reason,
    });
  }
}
