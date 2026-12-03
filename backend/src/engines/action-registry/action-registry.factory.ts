import type { BusinessServicesBundle } from "../../modules/business.wiring.js";
import type { PermissionEngine } from "../permissions/permission.engine.js";
import { ActionRegistry } from "./action-registry.js";
import { createInventoryActions } from "./definitions/inventory.actions.js";
import { createOrderActions } from "./definitions/orders.actions.js";
import { createPaymentActions } from "./definitions/payments.actions.js";
import { createProductActions } from "./definitions/products.actions.js";
import { createPurchaseOrderActions } from "./definitions/purchase-orders.actions.js";
import { createReportActions } from "./definitions/reports.actions.js";
import { createSalesActions } from "./definitions/sales.actions.js";
import { createSupplierActions } from "./definitions/suppliers.actions.js";

export function createActionRegistry(
  services: BusinessServicesBundle,
  permissionEngine: PermissionEngine,
): ActionRegistry {
  const registry = new ActionRegistry(permissionEngine);

  const allDefinitions = [
    ...createProductActions(services),
    ...createInventoryActions(services),
    ...createSupplierActions(services),
    ...createOrderActions(services),
    ...createPaymentActions(services),
    ...createSalesActions(services),
    ...createPurchaseOrderActions(services),
    ...createReportActions(services),
  ];

  for (const def of allDefinitions) {
    registry.register(def);
  }

  registry.assertAllRequiredActionsRegistered();
  registry.freeze();

  return registry;
}

export { ActionRegistry } from "./action-registry.js";
