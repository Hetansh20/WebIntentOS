import type { AuthenticatedUser } from "../permissions/permission.types.js";
import type { PermissionCode } from "@intentflow/shared";

const ACTION_READ_PERMISSIONS: Record<string, readonly PermissionCode[]> = {
  "payments.search": ["payments:read"],
  "payments.analyze_failures": ["payments:read"],
  "products.search": ["products:read"],
  "products.compare": ["products:read"],
  "products.update_price": ["products:read"],
  "inventory.search": ["inventory:read"],
  "inventory.calculate_reorder": ["inventory:read"],
  "suppliers.resolve": ["suppliers:read"],
  "orders.search": ["orders:read"],
  "sales.get_summary": ["sales:read"],
  "sales.compare": ["sales:read"],
  "purchase_orders.create_draft": ["purchase_orders:create", "inventory:read"],
  "reports.generate": ["reports:generate"],
  "reports.export": ["reports:generate"],
};

export function getMissingPermissionsForAction(
  actor: AuthenticatedUser,
  actionId: string | null | undefined,
  extraPermissions: readonly string[] = [],
): string[] {
  const required = new Set<string>(extraPermissions);
  if (actionId && ACTION_READ_PERMISSIONS[actionId]) {
    for (const p of ACTION_READ_PERMISSIONS[actionId]) {
      required.add(p);
    }
  }
  const actorPerms = new Set<string>(actor.permissions);
  return [...required].filter((perm) => !actorPerms.has(perm));
}

export function restrictedPlaceholder(missingPermissions: string[]): Record<string, unknown> {
  return {
    restricted: true,
    reason: "RESTRICTED_BY_CURRENT_PERMISSIONS",
    missingPermissions,
  };
}

export function sanitizeHistoricalActionPayload(params: {
  actor: AuthenticatedUser;
  actionId: string | null | undefined;
  payload: unknown;
  extraPermissions?: readonly string[];
}): Record<string, unknown> | null {
  if (params.payload === null || params.payload === undefined) return null;
  const missing = getMissingPermissionsForAction(
    params.actor,
    params.actionId,
    params.extraPermissions,
  );
  if (missing.length > 0) {
    return restrictedPlaceholder(missing);
  }
  if (typeof params.payload !== "object" || Array.isArray(params.payload)) {
    return { value: params.payload };
  }
  const obj = { ...(params.payload as Record<string, unknown>) };
  // Enforce supplier sensitivity on inventory outputs when actor lacks suppliers:read
  if (
    (params.actionId === "inventory.calculate_reorder" || params.actionId === "inventory.search") &&
    !params.actor.permissions.includes("suppliers:read")
  ) {
    if ("supplierGroups" in obj) {
      obj.supplierGroups = restrictedPlaceholder(["suppliers:read"]);
    }
    if ("supplierName" in obj) {
      obj.supplierName = "[RESTRICTED]";
    }
  }
  return obj;
}
