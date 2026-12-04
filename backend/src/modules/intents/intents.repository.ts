import { Prisma, type PrismaClient, type WorkflowStatus } from "../../generated/prisma/client.js";
import {
  createDatabaseExecutionContextResolver,
  createActionExecutionContext,
} from "../../engines/action-registry/action-context.js";
import { ActionRegistryError } from "../../engines/action-registry/action-registry.errors.js";
import { IntentEngineError } from "../../engines/intent/intent.errors.js";
import type { AuthenticatedUser } from "../../engines/permissions/permission.types.js";
import { AppError } from "../../errors/app-error.js";

export class IntentsRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async createInterpretingWorkflow(params: {
    ownerUserId: string;
    rawObjective: string;
    correlationId: string;
    idempotencyKey?: string;
  }): Promise<{ id: string }> {
    try {
      return await this.prisma.workflow.create({
        data: {
          ownerUserId: params.ownerUserId,
          rawObjective: params.rawObjective,
          status: "INTERPRETING",
          startedAt: new Date(),
          idempotencyKey: params.idempotencyKey,
          auditLogs: {
            create: {
              actorUserId: params.ownerUserId,
              correlationId: params.correlationId,
              eventType: "intent.started",
              outcome: "INFO",
              detailsJson: {},
            },
          },
        },
        select: { id: true },
      });
    } catch (error) {
      if (
        params.idempotencyKey &&
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      ) {
        throw new AppError(
          409,
          "IDEMPOTENCY_CONFLICT",
          "This account has already used the interpretation request key.",
        );
      }
      throw error;
    }
  }

  async completeInterpretation(params: {
    workflowId: string;
    ownerUserId: string;
    correlationId: string;
    actor?: AuthenticatedUser;
    workflowStatus: WorkflowStatus;
    intentType: string | null;
    interpretedGoalJson: Prisma.InputJsonValue | null;
    clarificationPrompt?: string | null;
    clarificationMetaJson?: Prisma.InputJsonValue | null;
    clarificationRecord?: {
      originalObjective: string;
      referenceTimestampIso: string;
      partialIntentJson: Prisma.InputJsonValue;
      questionsJson: Prisma.InputJsonValue;
      missingFields: string[];
    } | null;
    failureCategory?: string | null;
    failureCode?: string | null;
    failureMessage?: string | null;
  }): Promise<void> {
    const actor = params.actor;
    await this.prisma.$transaction(
      async (tx) => {
        // Couple the mutation to the session and privileges used while resolving entities.
        // Losing any privilege invalidates even clarification responses with candidate records.
        const result = await tx.workflow.updateMany({
          where: {
            id: params.workflowId,
            ownerUserId: params.ownerUserId,
            status: "INTERPRETING",
            ...(actor
              ? {
                  ownerUser: {
                    isActive: true,
                    authSessions: {
                      some: {
                        id: actor.sessionId,
                        sessionVersion: actor.sessionVersion,
                        revokedAt: null,
                        expiresAt: { gt: new Date() },
                      },
                    },
                    role: {
                      name: actor.role,
                      AND: actor.permissions.map((code) => ({
                        rolePermissions: { some: { permission: { code } } },
                      })),
                    },
                  },
                }
              : {}),
          },
          data: {
            version: { increment: 1 },
            status: params.workflowStatus,
            intentType: params.intentType,
            interpretedGoalJson: params.interpretedGoalJson ?? Prisma.DbNull,
            clarificationPrompt: params.clarificationPrompt ?? null,
            clarificationMetaJson: params.clarificationMetaJson ?? Prisma.DbNull,
            failureCategory: params.failureCategory ?? null,
            failureCode: params.failureCode ?? null,
            failureMessage: params.failureMessage ?? null,
          },
        });
        if (result.count !== 1) {
          throw new IntentEngineError({
            statusCode: 403,
            code: "INTENT_PERMISSION_DENIED",
            classification: "AUTHORIZATION",
            message:
              "Authorization or workflow state changed before interpretation could be finalized.",
          });
        }
        if (params.workflowStatus === "AWAITING_CLARIFICATION" && params.clarificationRecord) {
          await tx.workflowClarification.create({
            data: {
              workflowId: params.workflowId,
              ownerUserId: params.ownerUserId,
              revision: 1,
              status: "OPEN",
              originalObjective: params.clarificationRecord.originalObjective,
              referenceTimestampIso: params.clarificationRecord.referenceTimestampIso,
              partialIntentJson: params.clarificationRecord.partialIntentJson,
              questionsJson: params.clarificationRecord.questionsJson,
              answersJson: [],
              missingFields: params.clarificationRecord.missingFields,
              expiresAt: new Date(Date.now() + 24 * 3600_000),
            },
          });
        }
        const outcome =
          params.workflowStatus === "BLOCKED"
            ? "DENIED"
            : params.workflowStatus === "FAILED"
              ? "FAILED"
              : "SUCCEEDED";
        await tx.auditLog.create({
          data: {
            workflowId: params.workflowId,
            actorUserId: params.ownerUserId,
            correlationId: params.correlationId,
            eventType: "intent.finished",
            outcome,
            detailsJson: {
              workflowStatus: params.workflowStatus,
              failureCode: params.failureCode ?? null,
            },
          },
        });
        // Recheck before releasing the response. A failure rolls back the prospective
        // planning state and audit event together. READ COMMITTED observes revocations
        // committed since the guarded UPDATE.
        if (actor) {
          let current;
          try {
            current = await createDatabaseExecutionContextResolver(tx).resolveExecutionContext(
              createActionExecutionContext({ actor, correlationId: params.correlationId }),
            );
          } catch (error) {
            throw new IntentEngineError({
              statusCode: error instanceof ActionRegistryError ? error.statusCode : 503,
              code: "INTENT_PERMISSION_DENIED",
              classification: "AUTHORIZATION",
              message:
                "Authorization could not be established at the interpretation response boundary.",
            });
          }
          if (
            current.actor.role !== actor.role ||
            actor.permissions.some((code) => !current.actor.permissions.includes(code))
          ) {
            throw new IntentEngineError({
              statusCode: 403,
              code: "INTENT_PERMISSION_DENIED",
              classification: "AUTHORIZATION",
              message: "Authorization changed before the interpretation response.",
            });
          }
        }
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
    );
  }
}
