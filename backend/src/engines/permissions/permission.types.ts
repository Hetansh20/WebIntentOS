import type { PermissionCode, RoleCode } from "@intentflow/shared";

export interface AuthenticatedUser {
  userId: string;
  sessionId: string;
  name: string;
  email: string;
  role: RoleCode;
  permissions: readonly PermissionCode[];
}

export interface PermissionDecision {
  allowed: boolean;
  requiredPermissions: readonly string[];
  missingPermissions: readonly string[];
  reasonCode?: string;
}

export interface ResourceAccessInput {
  actor: AuthenticatedUser;
  requiredOwnPermission?: PermissionCode;
  requiredAllPermission?: PermissionCode;
  resourceOwnerId?: string | null;
}
