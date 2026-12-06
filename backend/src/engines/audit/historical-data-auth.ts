import { ACTION_IDS, type ActionId } from "@intentflow/shared";
import type { AuthenticatedUser } from "../permissions/permission.types.js";
import type { PermissionCode } from "@intentflow/shared";

const ACTION_READ_PERMISSIONS: Record<ActionId, readonly PermissionCode[]> = {
  "payments.search": ["payments:read"],
  "payments.analyze_failures": ["payments:read"],
  "products.search": ["products:read"],
  "products.compare": ["products:read"],
  "products.update_price": ["products:read", "products:update_price"],
  "inventory.search": ["inventory:read"],
  "inventory.calculate_reorder": ["inventory:read"],
  "suppliers.resolve": ["suppliers:read"],
  "orders.search": ["orders:read"],
  "sales.get_summary": ["sales:read"],
  "sales.compare": ["sales:read"],
  "purchase_orders.create_draft": ["purchase_orders:create", "inventory:read", "suppliers:read"],
  "reports.generate": ["reports:generate"],
  "reports.export": ["reports:export"],
};

const KNOWN_ACTION_IDS = new Set<string>(ACTION_IDS);
const MAX_PROJECTION_DEPTH = 20;
const MAX_ARRAY_LENGTH = 500;
const MAX_OBJECT_KEYS = 200;
const MAX_STRING_LENGTH = 8_192;
const MAX_PROJECTION_NODES = 10_000;
const MAX_SERIALIZED_CHARACTERS = 65_536;
const UNKNOWN_ACTION_PERMISSION = "UNKNOWN_ACTION_HISTORICAL_RESTRICTED";
const PROJECTION_LIMIT_PERMISSION = "HISTORICAL_PROJECTION_LIMIT_EXCEEDED";
const PROJECTION_LIMIT_REACHED = Symbol("HISTORICAL_PROJECTION_LIMIT_REACHED");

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
    scalarKeys: [
      "paymentId",
      "gatewayReference",
      "failureCode",
      "failureReason",
      "paymentStatus",
      "amountInr",
      "transactedAt",
    ],
  },
  {
    permission: "products:read",
    objectKeys: ["products", "product", "comparisons"],
    scalarKeys: [
      "productId",
      "sku",
      "productName",
      "unitPriceInr",
      "oldPriceInr",
      "newPriceInr",
      "priceInr",
    ],
  },
  {
    permission: "inventory:read",
    objectKeys: ["inventory", "lowStockItems", "reorderItems"],
    scalarKeys: [
      "stockOnHand",
      "quantityOnHand",
      "reservedQuantity",
      "availableQuantity",
      "availableStock",
      "reorderLevel",
      "reorderQuantity",
      "recommendedQty",
    ],
  },
  {
    permission: "orders:read",
    objectKeys: ["orders", "order", "orderItems"],
    scalarKeys: ["orderId", "orderNumber", "orderTotalInr"],
  },
  {
    permission: "sales:read",
    objectKeys: ["salesSummary", "topProducts", "dailySeries", "comparison"],
    scalarKeys: [
      "totalRevenueInr",
      "revenueInr",
      "orderCount",
      "averageOrderValueInr",
      "netRevenueInr",
    ],
  },
];

export function isKnownHistoricalAction(actionId: string | null | undefined): boolean {
  const normalized = actionId?.trim();
  return normalized !== undefined && normalized.length > 0 && KNOWN_ACTION_IDS.has(normalized);
}

export function getMissingPermissionsForAction(
  actor: AuthenticatedUser,
  actionId: string | null | undefined,
  extraPermissions: readonly string[] = [],
): string[] {
  const required = new Set<string>(extraPermissions);
  const normalized = actionId?.trim();
  if (!normalized || !KNOWN_ACTION_IDS.has(normalized)) {
    required.add(UNKNOWN_ACTION_PERMISSION);
  } else {
    for (const permission of ACTION_READ_PERMISSIONS[normalized as ActionId]) {
      required.add(permission);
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
  const actorPerms = new Set<string>(actor.permissions);
  const state = { nodes: 0, serializedCharacters: 0 };

  const accountCharacters = (characters: number) => {
    state.serializedCharacters += characters;
    if (state.serializedCharacters > MAX_SERIALIZED_CHARACTERS) {
      throw PROJECTION_LIMIT_REACHED;
    }
  };

  const project = (current: unknown, currentDepth: number): unknown => {
    if (current === null || current === undefined) return current;
    if (currentDepth > MAX_PROJECTION_DEPTH || ++state.nodes > MAX_PROJECTION_NODES) {
      throw PROJECTION_LIMIT_REACHED;
    }

    if (typeof current === "string") {
      if (current.length > MAX_STRING_LENGTH) throw PROJECTION_LIMIT_REACHED;
      accountCharacters(JSON.stringify(current).length);
      return current;
    }
    if (typeof current !== "object") {
      accountCharacters(String(current).length);
      return current;
    }

    if (Array.isArray(current)) {
      if (current.length > MAX_ARRAY_LENGTH) throw PROJECTION_LIMIT_REACHED;
      accountCharacters(2);
      return current.map((item) => project(item, currentDepth + 1));
    }

    const keys = Object.keys(current);
    if (keys.length > MAX_OBJECT_KEYS) throw PROJECTION_LIMIT_REACHED;
    accountCharacters(2);
    const input = current as Record<string, unknown>;
    const output: Record<string, unknown> = {};

    for (const key of keys) {
      accountCharacters(JSON.stringify(key).length + 1);
      const normalizedKey = key.toLowerCase();
      const restriction = NESTED_OBJECT_RESTRICTIONS.find((rule) => {
        if (actorPerms.has(rule.permission)) return false;
        return (
          rule.objectKeys.some((candidate) => candidate.toLowerCase() === normalizedKey) ||
          rule.scalarKeys.some((candidate) => candidate.toLowerCase() === normalizedKey)
        );
      });

      if (restriction) {
        output[key] = restriction.objectKeys.some(
          (candidate) => candidate.toLowerCase() === normalizedKey,
        )
          ? restrictedPlaceholder([restriction.permission])
          : "[RESTRICTED]";
      } else {
        output[key] = project(input[key], currentDepth + 1);
      }
    }

    return output;
  };

  try {
    return project(value, depth);
  } catch (error) {
    if (error === PROJECTION_LIMIT_REACHED) {
      return restrictedPlaceholder([PROJECTION_LIMIT_PERMISSION]);
    }
    throw error;
  }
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
