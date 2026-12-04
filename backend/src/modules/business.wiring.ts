import { Router } from "express";
import { OperationConfirmationService } from "../business/confirmation.service.js";
import type { PrismaClient } from "../generated/prisma/client.js";
import type { AuthRuntimeContext } from "./auth/auth.wiring.js";
import { CategoriesController, createCategoriesRouter } from "./categories/categories.routes.js";
import { CategoriesService } from "./categories/categories.service.js";
import { createDashboardRouter, DashboardController } from "./dashboard/dashboard.routes.js";
import { DashboardService } from "./dashboard/dashboard.service.js";
import { createInventoryRouter, InventoryController } from "./inventory/inventory.routes.js";
import { InventoryService } from "./inventory/inventory.service.js";
import { createOrdersRouter, OrdersController } from "./orders/orders.routes.js";
import { OrdersService } from "./orders/orders.service.js";
import { createPaymentsRouter, PaymentsController } from "./payments/payments.routes.js";
import { PaymentsService } from "./payments/payments.service.js";
import { createProductsRouter, ProductsController } from "./products/products.routes.js";
import { ProductsService } from "./products/products.service.js";
import {
  createPurchaseOrdersRouter,
  PurchaseOrdersController,
} from "./purchase-orders/purchase-orders.routes.js";
import { PurchaseOrdersService } from "./purchase-orders/purchase-orders.service.js";
import { createReportsRouter, ReportsController } from "./reports/reports.routes.js";
import { ReportsService } from "./reports/reports.service.js";
import { createSalesRouter, SalesController } from "./sales/sales.routes.js";
import { SalesService } from "./sales/sales.service.js";
import { createSuppliersRouter, SuppliersController } from "./suppliers/suppliers.routes.js";
import { SuppliersService } from "./suppliers/suppliers.service.js";

export interface BusinessServicesBundle {
  categoriesService: CategoriesService;
  suppliersService: SuppliersService;
  productsService: ProductsService;
  inventoryService: InventoryService;
  ordersService: OrdersService;
  paymentsService: PaymentsService;
  salesService: SalesService;
  purchaseOrdersService: PurchaseOrdersService;
  reportsService: ReportsService;
  dashboardService: DashboardService;
}

export function buildBusinessServices(
  prisma: PrismaClient,
  auth: Pick<AuthRuntimeContext, "permissionEngine">,
): BusinessServicesBundle {
  const confirmationService = new OperationConfirmationService(prisma);
  const categoriesService = new CategoriesService(prisma, auth.permissionEngine);
  const suppliersService = new SuppliersService(prisma, auth.permissionEngine);
  const productsService = new ProductsService(prisma, auth.permissionEngine, confirmationService);
  const inventoryService = new InventoryService(prisma, auth.permissionEngine);
  const ordersService = new OrdersService(prisma, auth.permissionEngine);
  const paymentsService = new PaymentsService(prisma, auth.permissionEngine);
  const salesService = new SalesService(prisma, auth.permissionEngine);
  const purchaseOrdersService = new PurchaseOrdersService(
    prisma,
    auth.permissionEngine,
    inventoryService,
    confirmationService,
  );
  const reportsService = new ReportsService(prisma, auth.permissionEngine, {
    paymentsService,
    inventoryService,
    salesService,
  });
  const dashboardService = new DashboardService(prisma, auth.permissionEngine, {
    salesService,
    ordersService,
  });

  return {
    categoriesService,
    suppliersService,
    productsService,
    inventoryService,
    ordersService,
    paymentsService,
    salesService,
    purchaseOrdersService,
    reportsService,
    dashboardService,
  };
}

export function createBusinessApiRouter(
  services: BusinessServicesBundle,
  auth: AuthRuntimeContext,
): Router {
  const api = Router();

  api.use(
    "/categories",
    createCategoriesRouter(new CategoriesController(services.categoriesService), auth),
  );
  api.use(
    "/suppliers",
    createSuppliersRouter(new SuppliersController(services.suppliersService), auth),
  );
  api.use(
    "/products",
    createProductsRouter(new ProductsController(services.productsService), auth),
  );
  api.use(
    "/inventory",
    createInventoryRouter(new InventoryController(services.inventoryService), auth),
  );
  api.use("/orders", createOrdersRouter(new OrdersController(services.ordersService), auth));
  api.use(
    "/payments",
    createPaymentsRouter(new PaymentsController(services.paymentsService), auth),
  );
  api.use("/sales", createSalesRouter(new SalesController(services.salesService), auth));
  api.use(
    "/purchase-orders",
    createPurchaseOrdersRouter(new PurchaseOrdersController(services.purchaseOrdersService), auth),
  );
  api.use("/reports", createReportsRouter(new ReportsController(services.reportsService), auth));
  api.use(
    "/dashboard",
    createDashboardRouter(new DashboardController(services.dashboardService), auth),
  );

  return api;
}

