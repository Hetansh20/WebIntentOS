import { ACTION_ERROR_CODES } from "@intentflow/shared";
import type { BusinessAuthorizationContext } from "../../business/authorization-context.js";
import type { Prisma } from "../../generated/prisma/client.js";
import { AuthRepository } from "../../modules/auth/auth.repository.js";
import { SessionService } from "../../security/session.service.js";
import type { AuthenticatedUser } from "../permissions/permission.types.js";
import { ActionRegistryError } from "./action-registry.errors.js";
import type { ActionExecutionContext, ExecutionContextResolver } from "./action.types.js";

export function createActionExecutionContext(params: {
  actor: AuthenticatedUser;
  correlationId: string;
  workflowId?: string;
  stepId?: string;
  idempotencyKey?: string;
  approvalEvidenceId?: string;
  signal?: AbortSignal;
}): ActionExecutionContext {
  if (!params.actor || !params.actor.userId || !params.actor.sessionId) {
    throw new ActionRegistryError({
      statusCode: 401,
      code: ACTION_ERROR_CODES.ACTION_PERMISSION_DENIED,
      message:
        "Trusted actor identity and sessionId are required to construct ActionExecutionContext.",
      classification: "AUTHORIZATION",
    });
  }
  return Object.freeze({
    actor: Object.freeze({
      ...params.actor,
      permissions: Object.freeze([...params.actor.permissions]),
    }),
    correlationId: params.correlationId,
    ...(params.workflowId ? { workflowId: params.workflowId } : {}),
    ...(params.stepId ? { stepId: params.stepId } : {}),
    ...(params.idempotencyKey ? { idempotencyKey: params.idempotencyKey } : {}),
    ...(params.approvalEvidenceId ? { approvalEvidenceId: params.approvalEvidenceId } : {}),
    ...(params.signal ? { signal: params.signal } : {}),
  });
}

/**
 * Resolves a fresh, database-backed AuthenticatedUser & AuthSession from PostgreSQL
 * on every ActionRegistry execution. Never trusts role or permission snapshots on ctx.actor.
 */
export function createDatabaseExecutionContextResolver(
  prisma: Prisma.TransactionClient,
  sessionTtlSeconds = 3600,
): ExecutionContextResolver {
  const authRepository = new AuthRepository(prisma);
  const sessionService = new SessionService(authRepository, sessionTtlSeconds);

  return {
    async resolveExecutionContext(ctx: ActionExecutionContext): Promise<ActionExecutionContext> {
      const actor = ctx.actor;
      if (!actor || !actor.userId || !actor.sessionId || typeof actor.sessionVersion !== "number") {
        throw new ActionRegistryError({
          statusCode: 401,
          code: ACTION_ERROR_CODES.ACTION_PERMISSION_DENIED,
          message:
            "Execution requires a valid authenticated userId, sessionId, and sessionVersion.",
          classification: "AUTHORIZATION",
        });
      }

      let validationResult: Awaited<ReturnType<SessionService["validateSessionDetailed"]>>;
      try {
        validationResult = await sessionService.validateSessionDetailed(
          actor.sessionId,
          actor.userId,
          actor.sessionVersion,
        );
      } catch {
        throw new ActionRegistryError({
          statusCode: 503,
          code: ACTION_ERROR_CODES.ACTION_PERMISSION_DENIED,
          message: "Database authorization check failed; failing closed.",
          classification: "AUTHORIZATION",
        });
      }

      if (!validationResult.valid) {
        throw new ActionRegistryError({
          statusCode: 401,
          code: ACTION_ERROR_CODES.ACTION_PERMISSION_DENIED,
          message: `Execution denied: session validation failed (${validationResult.reason}).`,
          classification: "AUTHORIZATION",
          details: { reason: validationResult.reason },
        });
      }

      const freshActor: AuthenticatedUser = Object.freeze({
        userId: validationResult.user.id,
        email: validationResult.user.email,
        name: validationResult.user.name,
        role: validationResult.user.role,
        permissions: Object.freeze([...validationResult.user.permissions]),
        sessionId: validationResult.session.id,
        sessionVersion: validationResult.session.sessionVersion,
      });

      return Object.freeze({
        ...ctx,
        actor: freshActor,
      });
    },
  };
}

/**
 * Fail-closed resolver used when no database-backed session resolver is attached
 * (e.g., static metadata verification CLI). Any execute() attempt is denied.
 */
export function createFailClosedExecutionContextResolver(): ExecutionContextResolver {
  return {
    async resolveExecutionContext(): Promise<ActionExecutionContext> {
      throw new ActionRegistryError({
        statusCode: 503,
        code: ACTION_ERROR_CODES.ACTION_PERMISSION_DENIED,
        message:
          "No trusted database ExecutionContextResolver configured; action execution failed closed.",
        classification: "AUTHORIZATION",
      });
    },
  };
}

export function toBusinessAuthorizationContext(
  ctx: ActionExecutionContext,
): BusinessAuthorizationContext {
  return {
    actor: ctx.actor,
    correlationId: ctx.correlationId,
    ...(ctx.idempotencyKey ? { idempotencyKey: ctx.idempotencyKey } : {}),
    ...(ctx.workflowId ? { workflowId: ctx.workflowId } : {}),
    ...(ctx.executionId ? { executionId: ctx.executionId } : {}),
    ...(ctx.txToken ? { txToken: ctx.txToken } : {}),
  };
}
