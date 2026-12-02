import type * as React from "react";
import type { PermissionCode } from "./auth.schemas";
import { useAuth } from "./useAuth";

export interface PermissionGateProps {
  permission?: PermissionCode;
  allPermissions?: readonly PermissionCode[];
  anyPermissions?: readonly PermissionCode[];
  fallback?: React.ReactNode;
  children: React.ReactNode;
}

/**
 * Presentation-only visibility helper based on backend-verified session permissions.
 * Backend authorization middleware remains the authoritative security enforcement layer.
 */
export function PermissionGate({
  permission,
  allPermissions,
  anyPermissions,
  fallback = null,
  children,
}: PermissionGateProps) {
  const { isAuthenticated, hasPermission, hasAllPermissions, hasAnyPermission } = useAuth();

  if (!isAuthenticated) {
    return <>{fallback}</>;
  }

  let allowed = false;
  if (permission) {
    allowed = hasPermission(permission);
  } else if (allPermissions && allPermissions.length > 0) {
    allowed = hasAllPermissions(allPermissions);
  } else if (anyPermissions && anyPermissions.length > 0) {
    allowed = hasAnyPermission(anyPermissions);
  }

  return <>{allowed ? children : fallback}</>;
}
