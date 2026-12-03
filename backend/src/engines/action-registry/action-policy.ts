import { ACTION_ERROR_CODES, isKnownPermissionCode, type PermissionCode } from "@intentflow/shared";
import type { PermissionEngine } from "../permissions/permission.engine.js";
import type { AuthenticatedUser } from "../permissions/permission.types.js";
import { ActionRegistryError } from "./action-registry.errors.js";
import type {
  ActionDefinition,
  ActionExecutionContext,
  ApprovalAuthority,
} from "./action.types.js";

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

export async function assertApprovalPolicySatisfied<TInput, TOutput>(params: {
  definition: ActionDefinition<TInput, TOutput>;
  validatedInput: unknown;
  ctx: ActionExecutionContext;
  approvalAuthority?: ApprovalAuthority;
}): Promise<void> {
  if (params.definition.approvalPolicy === "NOT_REQUIRED") {
    return;
  }

  if (params.definition.approvalPolicy === "CONDITIONAL") {
    throw new ActionRegistryError({
      statusCode: 403,
      code: ACTION_ERROR_CODES.ACTION_APPROVAL_REQUIRED,
      message: `Action '${params.definition.id}' has CONDITIONAL approval policy without a registered condition evaluator.`,
      classification: "AUTHORIZATION",
    });
  }

  const inputObj = params.validatedInput as { mode?: string; confirmationId?: string } | null;
  // Preparation (preview generation) does not mutate catalog or PO business state;
  // it creates a scoped OperationConfirmation preview record.
  if (inputObj?.mode === "PREPARE") {
    return;
  }
  if (inputObj?.mode === "EXECUTE") {
    if (!params.approvalAuthority) {
      throw new ActionRegistryError({
        statusCode: 403,
        code: ACTION_ERROR_CODES.ACTION_APPROVAL_REQUIRED,
        message: `Autonomous workflow mutation execution for '${params.definition.id}' is blocked until Phase 10 WorkflowApproval engine is implemented.`,
        classification: "AUTHORIZATION",
      });
    }
    if (!inputObj.confirmationId) {
      throw new ActionRegistryError({
        statusCode: 403,
        code: ACTION_ERROR_CODES.ACTION_APPROVAL_REQUIRED,
        message: `Action '${params.definition.id}' requires confirmationId and verified human approval.`,
        classification: "AUTHORIZATION",
      });
    }
    if (!params.ctx.idempotencyKey?.trim()) {
      throw new ActionRegistryError({
        statusCode: 400,
        code: ACTION_ERROR_CODES.ACTION_INPUT_INVALID,
        message: `Action '${params.definition.id}' EXECUTE requires a non-empty idempotencyKey.`,
        classification: "PERMANENT",
      });
    }
    await params.approvalAuthority.assertApproved({
      actionId: params.definition.id,
      validatedInput: params.validatedInput,
      ctx: params.ctx,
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
