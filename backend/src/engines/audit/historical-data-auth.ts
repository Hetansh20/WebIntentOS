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
  "purchase_orders.create_draft": ["purchase_orders:create", "inventory:read", "suppliers:read"],
  "reports.generate": ["reports:generate"],
  "reports.export": ["reports:generate"],
};

const NESTED_OBJECT_RESTRICTIONS: ReadonlyArray<{
  permission: PermissionCode;
  objectKeys: readonly string[];
  scalarKeys: readonly string[];
}> = [
  {
    permission: "suppliers:read",
    objectKeys: ["supplierGroups", "suppliers", "supplier", "supplierSummary"],
    scalarKeys: ["supplierId", "supplierName", "supplierCode", "supplierEmail", "contactEmail"],
  },
  {
    permission: "payments:read",
    objectKeys: ["payments", "payment", "failureBreakdown", "failedPayments"],
    scalarKeys: ["paymentId", "gatewayReference", "failureCode", "failureReason", "paymentStatus"],
  },
  {
    permission: "products:read",
    objectKeys: ["products", "product", "comparisons"],
    scalarKeys: ["sku", "productName", "unitPriceInr", "oldPriceInr", "newPriceInr", "priceInr"],
  },
  {
    permission: "inventory:read",
    objectKeys: ["inventory", "lowStockItems", "reorderItems"],
    scalarKeys: ["stockOnHand", "reorderLevel", "reorderQuantity", "recommendedQty"],
  },
  {
    permission: "orders:read",
    objectKeys: ["orders", "order", "orderItems"],
    scalarKeys: ["orderNumber", "orderTotalInr"],
  },
  {
    permission: "sales:read",
    objectKeys: ["salesSummary", "topProducts", "dailySeries", "comparison"],
    scalarKeys: ["totalRevenueInr", "revenueInr", "orderCount", "averageOrderValueInr"],
  },
];

export function isKnownHistoricalAction(actionId: string | null | undefined): boolean {
  if (!actionId) return false;
  return Object.prototype.hasOwnProperty.call(ACTION_READ_PERMISSIONS, actionId);
}

export function getMissingPermissionsForAction(
  actor: AuthenticatedUser,
  actionId: string | null | undefined,
  extraPermissions: readonly string[] = [],
): string[] {
  const required = new Set<string>(extraPermissions);
  if (actionId) {
    const perms = Object.prototype.hasOwnProperty.call(ACTION_READ_PERMISSIONS, actionId)
      ? ACTION_READ_PERMISSIONS[actionId]
      : undefined;
    if (perms) {
      for (const p of perms) {
        required.add(p);
      }
    } else {
      // Fail closed for unrecognized or unmapped action IDs
      required.add("UNKNOWN_ACTION_HISTORICAL_RESTRICTED");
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

export function projectHistoricalBusinessData(
  actor: AuthenticatedUser,
  value: unknown,
  depth = 0,
): unknown {
  if (value === null || value === undefined || depth > 20) return value;
  if (Array.isArray(value)) {
    return value.map((item) => projectHistoricalBusinessData(actor, item, depth + 1));
  }
  if (typeof value !== "object") return value;

  const actorPerms = new Set<string>(actor.permissions);
  const input = value as Record<string, unknown>;
  const out: Record<string, unknown> = {};

  for (const [key, rawVal] of Object.entries(input)) {
    let restricted = false;
    for (const rule of NESTED_OBJECT_RESTRICTIONS) {
      if (actorPerms.has(rule.permission)) continue;
      if (rule.objectKeys.includes(key)) {
        out[key] = restrictedPlaceholder([rule.permission]);
        restricted = true;
        break;
      }
      if (rule.scalarKeys.includes(key)) {
        out[key] = "[RESTRICTED]";
        restricted = true;
        break;
      }
    }
    if (!restricted) {
      out[key] = projectHistoricalBusinessData(actor, rawVal, depth + 1);
    }
  }
  return out;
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
    const projected = projectHistoricalBusinessData(params.actor, params.payload);
    return { value: projected };
  }
  return projectHistoricalBusinessData(params.actor, params.payload) as Record<string, unknown>;
}
