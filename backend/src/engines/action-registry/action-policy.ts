import { ACTION_ERROR_CODES, isKnownPermissionCode, type PermissionCode } from "@intentflow/shared";
import type { PermissionEngine } from "../permissions/permission.engine.js";
import type { AuthenticatedUser } from "../permissions/permission.types.js";
import { assertTrustedApprovalCapability } from "./action-context.js";
import { ActionRegistryError } from "./action-registry.errors.js";
import type { ActionDefinition, ActionExecutionContext } from "./action.types.js";

export function resolveRequiredPermissionsForAction<TInput, TOutput>(
  definition: ActionDefinition<TInput, TOutput>,
  validatedInput?: TInput,
): PermissionCode[] {
  const merged = new Set<PermissionCode>(definition.requiredPermissions);
  if (definition.dynamicPermissionResolver && validatedInput !== undefined) {
    for (const perm of definition.dynamicPermissionResolver(validatedInput)) {
      if (!isKnownPermissionCode(perm)) {
        // Unknown permissions fail closed
        throw new ActionRegistryError({
          statusCode: 403,
          code: ACTION_ERROR_CODES.ACTION_PERMISSION_DENIED,
          message: `Unknown dynamic permission '${String(perm)}' rejected fail-closed.`,
          classification: "AUTHORIZATION",
        });
      }
      merged.add(perm);
    }
  }
  return [...merged];
}

export function assertActorAuthorizedForAction<TInput, TOutput>(params: {
  permissionEngine: PermissionEngine;
  actor: AuthenticatedUser;
  definition: ActionDefinition<TInput, TOutput>;
  validatedInput?: TInput;
}): PermissionCode[] {
  const required = resolveRequiredPermissionsForAction(params.definition, params.validatedInput);
  for (const perm of required) {
    if (!isKnownPermissionCode(perm)) {
      throw new ActionRegistryError({
        statusCode: 403,
        code: ACTION_ERROR_CODES.ACTION_PERMISSION_DENIED,
        message: `Unknown permission '${String(perm)}' rejected fail-closed.`,
        classification: "AUTHORIZATION",
      });
    }
  }

  const decision = params.permissionEngine.evaluatePermissions(params.actor, required);
  if (!decision.allowed) {
    throw new ActionRegistryError({
      statusCode: decision.reasonCode === "UNAUTHENTICATED" ? 401 : 403,
      code: ACTION_ERROR_CODES.ACTION_PERMISSION_DENIED,
      message: `Actor lacks required permission(s) for '${params.definition.id}'.`,
      classification: "AUTHORIZATION",
      details: {
        actionId: params.definition.id,
        missingPermissions: decision.missingPermissions,
      },
    });
  }
  return required;
}

export function assertApprovalPolicySatisfied<TInput, TOutput>(params: {
  definition: ActionDefinition<TInput, TOutput>;
  validatedInput: unknown;
  ctx: ActionExecutionContext;
}): void {
  if (params.definition.approvalPolicy !== "REQUIRED") {
    return;
  }
  const inputObj = params.validatedInput as { mode?: string; confirmationId?: string } | null;
  // Preparation (preview generation) is read-only and does not mutate state;
  // actual mutation execution requires a server-issued TrustedApprovalCapability.
  if (inputObj?.mode === "PREPARE") {
    return;
  }
  if (inputObj?.mode === "EXECUTE") {
    if (!inputObj.confirmationId) {
      throw new ActionRegistryError({
        statusCode: 403,
        code: ACTION_ERROR_CODES.ACTION_APPROVAL_REQUIRED,
        message: `Action '${params.definition.id}' requires confirmationId and trusted approval.`,
        classification: "AUTHORIZATION",
      });
    }
    assertTrustedApprovalCapability({
      capability: params.ctx.approvalCapability,
      expectedUserId: params.ctx.actor.userId,
      expectedActionId: params.definition.id,
      expectedConfirmationId: inputObj.confirmationId,
    });
    return;
  }

  throw new ActionRegistryError({
    statusCode: 403,
    code: ACTION_ERROR_CODES.ACTION_APPROVAL_REQUIRED,
    message: `Approval-gated action '${params.definition.id}' cannot execute directly without PREPARE/EXECUTE approval flow.`,
    classification: "AUTHORIZATION",
  });
}
