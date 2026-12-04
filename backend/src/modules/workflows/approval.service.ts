import type {
  ApprovalDecisionResponse,
  ApproveWorkflowRequest,
  RejectWorkflowRequest,
  WorkflowApprovalDto,
} from "@intentflow/shared";
import type { ActionRegistry } from "../../engines/action-registry/action-registry.js";
import type { PermissionEngine } from "../../engines/permissions/permission.engine.js";
import type { AuthenticatedUser } from "../../engines/permissions/permission.types.js";
import type { PrismaClient } from "../../generated/prisma/client.js";
import { ApprovalRepository } from "./approval.repository.js";
import type { ExecutionService } from "./execution.service.js";

export class ApprovalService {
  private readonly repository: ApprovalRepository;
  private readonly registry: ActionRegistry;
  private readonly permissionEngine: PermissionEngine;
  private readonly executionService: ExecutionService;

  constructor(params: {
    prisma: PrismaClient;
    registry: ActionRegistry;
    permissionEngine: PermissionEngine;
    executionService: ExecutionService;
  }) {
    this.repository = new ApprovalRepository(params.prisma);
    this.registry = params.registry;
    this.permissionEngine = params.permissionEngine;
    this.executionService = params.executionService;
  }

  async listApprovals(params: {
    workflowId: string;
    actor: AuthenticatedUser;
  }): Promise<WorkflowApprovalDto[]> {
    const canReadAll = this.permissionEngine.evaluatePermissions(params.actor, [
      "workflows:read_all",
    ]).allowed;
    return this.repository.listApprovalsForWorkflow({
      workflowId: params.workflowId,
      actor: params.actor,
      canReadAll,
    });
  }

  async getApproval(params: {
    workflowId: string;
    approvalId: string;
    actor: AuthenticatedUser;
  }): Promise<WorkflowApprovalDto> {
    const canReadAll = this.permissionEngine.evaluatePermissions(params.actor, [
      "workflows:read_all",
    ]).allowed;
    return this.repository.getApprovalById({
      workflowId: params.workflowId,
      approvalId: params.approvalId,
      actor: params.actor,
      canReadAll,
    });
  }

  async approveWorkflow(params: {
    workflowId: string;
    actor: AuthenticatedUser;
    correlationId: string;
    request: ApproveWorkflowRequest;
    signal?: AbortSignal;
  }): Promise<ApprovalDecisionResponse> {
    const decided = await this.repository.approvePendingApproval({
      workflowId: params.workflowId,
      approvalId: params.request.approvalId,
      expectedDecisionVersion: params.request.expectedDecisionVersion,
      expectedPayloadHash: params.request.expectedPayloadHash,
      expectedSnapshotHash: params.request.expectedSnapshotHash,
      comment: params.request.comment,
      actor: params.actor,
      correlationId: params.correlationId,
      assertActionAuthorized: (actionId, confirmationId) => {
        this.registry.checkAuthorization(actionId, params.actor, {
          mode: "EXECUTE",
          confirmationId,
        });
      },
    });

    if (!params.request.continueExecution) {
      return {
        approval: decided.approval,
        workflowStatus: decided.workflowStatus,
        continuedExecution: null,
      };
    }

    const continued = await this.executionService.executeWorkflow({
      workflowId: params.workflowId,
      actor: params.actor,
      correlationId: params.correlationId,
      request: {},
      signal: params.signal,
    });

    const refreshedApproval = await this.getApproval({
      workflowId: params.workflowId,
      approvalId: decided.approval.id,
      actor: params.actor,
    });

    return {
      approval: refreshedApproval,
      workflowStatus: continued.workflowStatus,
      continuedExecution: continued,
    };
  }

  async rejectWorkflow(params: {
    workflowId: string;
    actor: AuthenticatedUser;
    correlationId: string;
    request: RejectWorkflowRequest;
  }): Promise<ApprovalDecisionResponse> {
    const rejected = await this.repository.rejectPendingApproval({
      workflowId: params.workflowId,
      approvalId: params.request.approvalId,
      expectedDecisionVersion: params.request.expectedDecisionVersion,
      reason: params.request.reason,
      actor: params.actor,
      correlationId: params.correlationId,
    });

    return {
      approval: rejected.approval,
      workflowStatus: rejected.workflowStatus,
      continuedExecution: null,
    };
  }
}
