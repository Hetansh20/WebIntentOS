import { ACTION_ERROR_CODES, type ActionId } from "@intentflow/shared";
import type { BusinessAuthorizationContext } from "../../business/authorization-context.js";
import type { AuthenticatedUser } from "../permissions/permission.types.js";
import { ActionRegistryError } from "./action-registry.errors.js";
import {
  TRUSTED_APPROVAL_BRAND,
  type ActionExecutionContext,
  type TrustedApprovalCapability,
} from "./action.types.js";

export function createActionExecutionContext(params: {
  actor: AuthenticatedUser;
  correlationId: string;
  workflowId?: string;
  stepId?: string;
  idempotencyKey?: string;
  approvalCapability?: TrustedApprovalCapability;
  signal?: AbortSignal;
}): ActionExecutionContext {
  if (!params.actor || !params.actor.userId) {
    throw new ActionRegistryError({
      statusCode: 401,
      code: ACTION_ERROR_CODES.ACTION_PERMISSION_DENIED,
      message: "Trusted actor identity is required to construct ActionExecutionContext.",
      classification: "AUTHORIZATION",
    });
  }
  return Object.freeze({
    actor: params.actor,
    correlationId: params.correlationId,
    ...(params.workflowId ? { workflowId: params.workflowId } : {}),
    ...(params.stepId ? { stepId: params.stepId } : {}),
    ...(params.idempotencyKey ? { idempotencyKey: params.idempotencyKey } : {}),
    ...(params.approvalCapability ? { approvalCapability: params.approvalCapability } : {}),
    ...(params.signal ? { signal: params.signal } : {}),
  });
}

export function createTrustedApprovalCapability(params: {
  confirmationId: string;
  issuedToUserId: string;
  actionId: ActionId;
  expiresAtIso: string;
}): TrustedApprovalCapability {
  return Object.freeze({
    [TRUSTED_APPROVAL_BRAND]: true as const,
    confirmationId: params.confirmationId,
    issuedToUserId: params.issuedToUserId,
    actionId: params.actionId,
    expiresAtIso: params.expiresAtIso,
  });
}

export function assertTrustedApprovalCapability(params: {
  capability: TrustedApprovalCapability | undefined;
  expectedUserId: string;
  expectedActionId: ActionId;
  expectedConfirmationId: string;
}): TrustedApprovalCapability {
  const cap = params.capability;
  if (!cap || cap[TRUSTED_APPROVAL_BRAND] !== true) {
    throw new ActionRegistryError({
      statusCode: 403,
      code: ACTION_ERROR_CODES.ACTION_APPROVAL_REQUIRED,
      message: `Action '${params.expectedActionId}' requires a trusted server-validated approval capability.`,
      classification: "AUTHORIZATION",
    });
  }
  if (
    cap.issuedToUserId !== params.expectedUserId ||
    cap.actionId !== params.expectedActionId ||
    cap.confirmationId !== params.expectedConfirmationId
  ) {
    throw new ActionRegistryError({
      statusCode: 403,
      code: ACTION_ERROR_CODES.ACTION_APPROVAL_INVALID,
      message: "Approval capability does not match actor, action, or confirmationId.",
      classification: "AUTHORIZATION",
    });
  }
  const expiresMs = Date.parse(cap.expiresAtIso);
  if (Number.isNaN(expiresMs) || expiresMs <= Date.now()) {
    throw new ActionRegistryError({
      statusCode: 410,
      code: ACTION_ERROR_CODES.ACTION_APPROVAL_INVALID,
      message: "Approval capability has expired.",
      classification: "CONFLICT",
    });
  }
  return cap;
}

export function toBusinessAuthorizationContext(
  ctx: ActionExecutionContext,
): BusinessAuthorizationContext {
  return {
    actor: ctx.actor,
    correlationId: ctx.correlationId,
    ...(ctx.idempotencyKey ? { idempotencyKey: ctx.idempotencyKey } : {}),
  };
}
