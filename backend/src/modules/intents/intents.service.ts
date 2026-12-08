import type { InterpretIntentData, InterpretIntentRequest } from "@intentflow/shared";
import { createActionExecutionContext } from "../../engines/action-registry/action-context.js";
import type { AuthenticatedUser } from "../../engines/permissions/permission.types.js";
import type { IntentEngine } from "../../engines/intent/intent.engine.js";
import { IntentEngineError } from "../../engines/intent/intent.errors.js";
import { AppError } from "../../errors/app-error.js";
import type { Prisma, PrismaClient, WorkflowStatus } from "../../generated/prisma/client.js";
import type { AppLogger } from "../../utils/logger.js";
import { IntentsRepository } from "./intents.repository.js";

function mapInterpretationStatusToWorkflowStatus(
  status: InterpretIntentData["interpretationStatus"],
): WorkflowStatus {
  switch (status) {
    case "READY_FOR_PLANNING":
      return "PLANNING";
    case "NEEDS_CLARIFICATION":
      return "AWAITING_CLARIFICATION";
    case "PERMISSION_DENIED":
    case "UNSUPPORTED":
      return "BLOCKED";
    default:
      return "FAILED";
  }
}

export class IntentsService {
  private readonly repository: IntentsRepository;
  private readonly intentEngine: IntentEngine;
  private readonly logger: AppLogger;

  constructor(prisma: PrismaClient, intentEngine: IntentEngine, logger: AppLogger) {
    this.repository = new IntentsRepository(prisma);
    this.intentEngine = intentEngine;
    this.logger = logger;
  }

  async interpretAndPersist(params: {
    actor: AuthenticatedUser;
    correlationId: string;
    request: InterpretIntentRequest;
    idempotencyKey?: string;
    signal?: AbortSignal;
  }): Promise<InterpretIntentData> {
    const workflow = await this.repository.createInterpretingWorkflow({
      ownerUserId: params.actor.userId,
      correlationId: params.correlationId,
      rawObjective: params.request.objective,
      idempotencyKey: params.idempotencyKey,
    });

    this.logger.info(
      {
        event: "intent.started",
        correlationId: params.correlationId,
        workflowId: workflow.id,
        userId: params.actor.userId,
      },
      "Intent interpretation started",
    );

    const ctx = createActionExecutionContext({
      actor: params.actor,
      correlationId: params.correlationId,
      workflowId: workflow.id,
      idempotencyKey: params.idempotencyKey,
      signal: params.signal,
    });

    try {
      const result = await this.intentEngine.interpretObjective({
        rawObjective: params.request.objective,
        workflowId: workflow.id,
        ctx,
      });

      const workflowStatus = mapInterpretationStatusToWorkflowStatus(result.interpretationStatus);
      const clarificationPrompt =
        result.clarifications.length > 0
          ? result.clarifications.map((q) => q.message).join(" ")
          : null;

      await this.repository.completeInterpretation({
        ownerUserId: params.actor.userId,
        correlationId: params.correlationId,
        actor: result.authorizationActor,
        workflowId: workflow.id,
        workflowStatus,
        intentType: result.intent?.objectiveType ?? result.interpretationStatus,
        interpretedGoalJson: (result.intent ?? {
          interpretationStatus: result.interpretationStatus,
          referenceTimestampIso: result.referenceInstant.iso,
          businessTimezone: result.referenceInstant.timezone,
          unsupportedReason: result.unsupportedReason ?? null,
          suggestedAlternative: result.suggestedAlternative ?? null,
        }) as unknown as Prisma.InputJsonValue,
        clarificationPrompt,
        clarificationMetaJson: (result.clarifications.length > 0
          ? { questions: result.clarifications }
          : null) as unknown as Prisma.InputJsonValue | null,
        clarificationRecord:
          workflowStatus === "AWAITING_CLARIFICATION"
            ? {
                originalObjective: params.request.objective,
                referenceTimestampIso: result.referenceInstant.iso,
                partialIntentJson: (result.intent ?? {
                  schemaVersion: "1.0",
                  interpretationId: workflow.id,
                  workflowId: workflow.id,
                  referenceTimestampIso: result.referenceInstant.iso,
                  businessTimezone: result.referenceInstant.timezone,
                  objectiveType: "PRODUCT_PRICE_UPDATE",
                  entity: "PRODUCTS",
                  subObjectives: [],
                  resolvedDateRange: null,
                  resolvedComparisonPeriodA: null,
                  resolvedComparisonPeriodB: null,
                  normalizedMoneyFilter: null,
                  normalizedPriceAdjustment: null,
                  normalizedStockTarget: null,
                  normalizedFilters: { isActive: true },
                  resolvedEntities: { productIds: [], supplierIds: [] },
                  canonicalScopeFingerprint: "00000000000000000000000000000000",
                  requestedOutputs: ["PRICE_PREVIEW"],
                  requiredPermissions: ["products:read", "products:update_price"],
                  requiresHumanApproval: true,
                  autonomousExecutionBlockedByPhase: false,
                  candidateActionIds: ["products.update_price"],
                  promptVersion: result.providerMeta.promptVersion,
                  providerId: result.providerMeta.providerId,
                  modelId: result.providerMeta.modelId,
                }) as unknown as Prisma.InputJsonValue,
                questionsJson: result.clarifications as unknown as Prisma.InputJsonValue,
                missingFields: result.clarifications.map((q) => q.field),
              }
            : null,
        ...(workflowStatus === "BLOCKED"
          ? {
              failureCategory: result.interpretationStatus,
              failureCode: result.interpretationStatus,
              failureMessage: result.unsupportedReason ?? null,
            }
          : {}),
      });

      this.logger.info(
        {
          event: "intent.completed",
          correlationId: params.correlationId,
          workflowId: workflow.id,
          interpretationStatus: result.interpretationStatus,
          workflowStatus,
          providerId: result.providerMeta.providerId,
          modelId: result.providerMeta.modelId,
          promptVersion: result.providerMeta.promptVersion,
          latencyMs: result.providerMeta.latencyMs,
          tokenUsage: result.providerMeta.tokenUsage,
        },
        "Intent interpretation completed",
      );

      return {
        workflowId: workflow.id,
        interpretationStatus: result.interpretationStatus,
        workflowStatus,
        intent: result.intent,
        clarifications: result.clarifications,
        ...(result.unsupportedReason !== undefined
          ? { unsupportedReason: result.unsupportedReason }
          : {}),
        ...(result.suggestedAlternative !== undefined
          ? { suggestedAlternative: result.suggestedAlternative }
          : {}),
        planningReady: result.interpretationStatus === "READY_FOR_PLANNING",
        executionStarted: false,
        providerMeta: result.providerMeta,
      };
    } catch (err) {
      const mapped =
        err instanceof IntentEngineError
          ? err
          : err instanceof AppError
            ? new IntentEngineError({
                statusCode: err.statusCode,
                code: "AI_PROVIDER_UNAVAILABLE",
                message: err.message,
                classification: "TRANSIENT",
              })
            : new IntentEngineError({
                statusCode: 500,
                code: "AI_PROVIDER_UNAVAILABLE",
                message: "Unexpected error during intent interpretation.",
                classification: "TRANSIENT",
              });

      const failedStatus: WorkflowStatus =
        mapped.classification === "AUTHORIZATION" ? "BLOCKED" : "FAILED";

      await this.repository
        .completeInterpretation({
          workflowId: workflow.id,
          workflowStatus: failedStatus,
          correlationId: params.correlationId,
          ownerUserId: params.actor.userId,
          intentType: null,
          interpretedGoalJson: null,
          failureCategory: mapped.classification,
          failureCode: mapped.code,
          failureMessage: mapped.message,
        })
        .catch(() => {
          this.logger.error(
            {
              event: "intent.failure_persistence_failed",
              correlationId: params.correlationId,
              workflowId: workflow.id,
            },
            "Could not persist terminal interpretation state",
          );
        });

      this.logger.warn(
        {
          event: "intent.failed",
          correlationId: params.correlationId,
          workflowId: workflow.id,
          code: mapped.code,
          classification: mapped.classification,
          ...(mapped.details ?? {}),
        },
        "Intent interpretation failed",
      );

      throw new AppError(mapped.statusCode, mapped.code, mapped.message, {
        workflowId: workflow.id,
        ...(mapped.details ?? {}),
      });
    }
  }
}
