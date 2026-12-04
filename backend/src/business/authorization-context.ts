import { BUSINESS_ERROR_CODES, type PermissionCode } from "@intentflow/shared";
import { z } from "zod";
import type { PermissionEngine } from "../engines/permissions/permission.engine.js";
import type { AuthenticatedUser } from "../engines/permissions/permission.types.js";
import { AppError } from "../errors/app-error.js";

const uuidValidator = z.string().uuid();

/**
 * Trusted execution context passed into every Layer 7 business service method
 * from both conventional HTTP controllers and future Layer 6 workflow actions.
 */
export interface BusinessAuthorizationContext {
  actor: AuthenticatedUser;
  correlationId: string;
  idempotencyKey?: string;
  workflowId?: string;
  executionId?: string;
  txToken?: object;
}

export function assertValidUuid(value: string, fieldLabel = "id"): string {
  const parsed = uuidValidator.safeParse(value);
  if (!parsed.success) {
    throw new AppError(
      400,
      BUSINESS_ERROR_CODES.VALIDATION_ERROR,
      `Invalid UUID format for '${fieldLabel}'.`,
    );
  }
  return parsed.data;
}

export function assertServicePermissions(
  permissionEngine: PermissionEngine,
  ctx: BusinessAuthorizationContext,
  requiredPermissions: readonly PermissionCode[],
): void {
  const decision = permissionEngine.evaluatePermissions(ctx.actor, requiredPermissions);
  if (!decision.allowed) {
    if (decision.reasonCode === "UNAUTHENTICATED") {
      throw new AppError(401, "UNAUTHENTICATED", "Authentication is required.");
    }
    throw new AppError(
      403,
      BUSINESS_ERROR_CODES.PERMISSION_DENIED,
      "You do not have permission to perform this operation.",
      { requiredPermissions: decision.requiredPermissions },
    );
  }
}

export function hasServicePermission(
  permissionEngine: PermissionEngine,
  ctx: BusinessAuthorizationContext,
  permission: PermissionCode,
): boolean {
  return permissionEngine.evaluatePermissions(ctx.actor, [permission]).allowed;
}

export function assertOwnerOrAdminAccess(
  permissionEngine: PermissionEngine,
  ctx: BusinessAuthorizationContext,
  params: {
    ownPermission: PermissionCode;
    allPermission: PermissionCode;
    resourceOwnerId: string;
  },
): void {
  const decision = permissionEngine.evaluateResourceAccess({
    actor: ctx.actor,
    requiredOwnPermission: params.ownPermission,
    requiredAllPermission: params.allPermission,
    resourceOwnerId: params.resourceOwnerId,
  });
  if (!decision.allowed) {
    throw new AppError(
      403,
      BUSINESS_ERROR_CODES.PERMISSION_DENIED,
      "You do not have permission to access this resource.",
    );
  }
}
