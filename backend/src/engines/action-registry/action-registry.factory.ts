import type { PrismaClient } from "../../generated/prisma/client.js";
import type { BusinessServicesBundle } from "../../modules/business.wiring.js";
import { DatabaseApprovalAuthority } from "../approval/approval-authority.js";
import type { PermissionEngine } from "../permissions/permission.engine.js";
import {
  createDatabaseExecutionContextResolver,
  createFailClosedExecutionContextResolver,
} from "./action-context.js";
import { ActionRegistry, type ActionRegistryOptions } from "./action-registry.js";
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
  options?: ActionRegistryOptions & { prisma?: PrismaClient },
): ActionRegistry {
  const executionContextResolver =
    options?.executionContextResolver ??
    (options?.prisma
      ? createDatabaseExecutionContextResolver(options.prisma)
      : createFailClosedExecutionContextResolver());

  const registry = new ActionRegistry(permissionEngine, {
    executionContextResolver,
    approvalAuthority:
      options?.approvalAuthority ??
      (options?.prisma ? new DatabaseApprovalAuthority(options.prisma) : undefined),
  });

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
