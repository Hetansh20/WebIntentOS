import {
  CLARIFICATION_ERROR_CODES,
  type ClarificationAnswerInput,
  type SubmitClarificationRequest,
  type SubmitClarificationResponse,
  type WorkflowClarificationDto,
} from "@intentflow/shared";
import { ClarificationError } from "../../engines/clarification/clarification.errors.js";
import type { PermissionEngine } from "../../engines/permissions/permission.engine.js";
import type { AuthenticatedUser } from "../../engines/permissions/permission.types.js";
import type { PrismaClient } from "../../generated/prisma/client.js";
import { ClarificationRepository } from "./clarification.repository.js";
import type { PlanningService } from "./planning.service.js";

export class ClarificationService {
  private readonly prisma: PrismaClient;
  private readonly repository: ClarificationRepository;
  private readonly permissionEngine: PermissionEngine;
  private readonly planningService: PlanningService;

  constructor(params: {
    prisma: PrismaClient;
    permissionEngine: PermissionEngine;
    planningService: PlanningService;
  }) {
    this.prisma = params.prisma;
    this.repository = new ClarificationRepository(params.prisma);
    this.permissionEngine = params.permissionEngine;
    this.planningService = params.planningService;
  }

  async listClarifications(params: {
    workflowId: string;
    actor: AuthenticatedUser;
  }): Promise<WorkflowClarificationDto[]> {
    const canReadAll = this.permissionEngine.evaluatePermissions(params.actor, [
      "workflows:read_all",
    ]).allowed;
    return this.repository.listClarificationsForWorkflow({
      workflowId: params.workflowId,
      actor: params.actor,
      canReadAll,
    });
  }

  private async validateSelectedEntities(
    answers: ClarificationAnswerInput[],
    actor: AuthenticatedUser,
  ): Promise<void> {
    const productIds = answers.flatMap((a) => [
      ...(a.productId ? [a.productId] : []),
      ...(a.productIds ?? []),
    ]);
    if (productIds.length > 0) {
      if (!this.permissionEngine.evaluatePermissions(actor, ["products:read"]).allowed) {
        throw new ClarificationError(
          403,
          CLARIFICATION_ERROR_CODES.CLARIFICATION_ENTITY_FORBIDDEN,
          "Actor lacks products:read permission for selected product.",
        );
      }
      const rows = await this.prisma.product.findMany({
        where: { id: { in: productIds }, isActive: true },
        select: { id: true },
      });
      if (rows.length !== new Set(productIds).size) {
        throw new ClarificationError(
          404,
          CLARIFICATION_ERROR_CODES.CLARIFICATION_ANSWER_INVALID,
          "One or more selected products do not exist or are inactive.",
        );
      }
    }

    const supplierIds = answers.flatMap((a) => [
      ...(a.supplierId ? [a.supplierId] : []),
      ...(a.supplierIds ?? []),
    ]);
    if (supplierIds.length > 0) {
      if (!this.permissionEngine.evaluatePermissions(actor, ["suppliers:read"]).allowed) {
        throw new ClarificationError(
          403,
          CLARIFICATION_ERROR_CODES.CLARIFICATION_ENTITY_FORBIDDEN,
          "Actor lacks suppliers:read permission for selected supplier.",
        );
      }
      const rows = await this.prisma.supplier.findMany({
        where: { id: { in: supplierIds }, isActive: true },
        select: { id: true },
      });
      if (rows.length !== new Set(supplierIds).size) {
        throw new ClarificationError(
          404,
          CLARIFICATION_ERROR_CODES.CLARIFICATION_ANSWER_INVALID,
          "One or more selected suppliers do not exist or are inactive.",
        );
      }
    }
  }

  async submitClarification(params: {
    workflowId: string;
    actor: AuthenticatedUser;
    correlationId: string;
    request: SubmitClarificationRequest;
    signal?: AbortSignal;
  }): Promise<SubmitClarificationResponse> {
    const submitted = await this.repository.submitClarificationAnswers({
      workflowId: params.workflowId,
      clarificationId: params.request.clarificationId,
      expectedRevision: params.request.expectedRevision,
      answers: params.request.answers,
      actor: params.actor,
      correlationId: params.correlationId,
      validateEntities: (ans) => this.validateSelectedEntities(ans, params.actor),
    });

    if (!submitted.isResolved || !params.request.replanOnResolve) {
      return {
        clarification: submitted.clarification,
        workflowStatus: submitted.workflowStatus,
        resolvedIntentReady: submitted.isResolved,
        plan: null,
      };
    }

    const planned = await this.planningService.planWorkflow({
      workflowId: params.workflowId,
      actor: params.actor,
      correlationId: params.correlationId,
      request: { forceReplan: false },
      signal: params.signal,
    });

    return {
      clarification: submitted.clarification,
      workflowStatus: planned.workflowStatus,
      resolvedIntentReady: true,
      plan: planned.plan,
    };
  }
}
