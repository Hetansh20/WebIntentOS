import { createBrowserRouter, Navigate } from "react-router-dom";
import { AppShell } from "../components/layout/AppShell";
import { ForbiddenPage } from "../features/auth/ForbiddenPage";
import { LoginPage } from "../features/auth/LoginPage";
import { ProtectedRoute } from "../features/auth/ProtectedRoute";
import { SystemStatusPage } from "../features/system/SystemStatusPage";
import {
  AccountRoute,
  AuditLogsRoute,
  BenchmarkLabRoute,
  DashboardOverviewRoute,
  IntentWorkspaceRoute,
  InventoryRoute,
  NotFoundRoute,
  OrderDetailRoute,
  OrdersRoute,
  PaymentDetailRoute,
  PaymentsRoute,
  ProductDetailRoute,
  ProductsRoute,
  PurchaseOrderDetailRoute,
  PurchaseOrdersRoute,
  ReportDetailRoute,
  ReportsRoute,
  SalesAnalyticsRoute,
  SupplierDetailRoute,
  SuppliersRoute,
  WorkflowDetailRoute,
  WorkflowHistoryRoute,
} from "./lazy-pages";

export const appRouter = createBrowserRouter([
  {
    path: "/login",
    element: <LoginPage />,
  },
  {
    path: "/403",
    element: (
      <ProtectedRoute>
        <AppShell>
          <ForbiddenPage />
        </AppShell>
      </ProtectedRoute>
    ),
  },
  {
    path: "/app",
    element: (
      <ProtectedRoute>
        <AppShell />
      </ProtectedRoute>
    ),
    children: [
      {
        index: true,
        element: <Navigate to="/app/overview" replace />,
      },
      {
        path: "overview",
        element: (
          <ProtectedRoute requiredPermission="products:read">
            <DashboardOverviewRoute />
          </ProtectedRoute>
        ),
      },
      {
        path: "intent",
        element: (
          <ProtectedRoute requiredPermission="workflows:create">
            <IntentWorkspaceRoute />
          </ProtectedRoute>
        ),
      },
      {
        path: "intent/:workflowId",
        element: (
          <ProtectedRoute requiredPermission="workflows:create">
            <IntentWorkspaceRoute />
          </ProtectedRoute>
        ),
      },
      {
        path: "workflows",
        element: (
          <ProtectedRoute requiredPermission="workflows:read_own">
            <WorkflowHistoryRoute />
          </ProtectedRoute>
        ),
      },
      {
        path: "workflows/:workflowId",
        element: (
          <ProtectedRoute requiredPermission="workflows:read_own">
            <WorkflowDetailRoute />
          </ProtectedRoute>
        ),
      },
      {
        path: "benchmarks",
        element: (
          <ProtectedRoute requiredPermission="workflows:read_own">
            <BenchmarkLabRoute />
          </ProtectedRoute>
        ),
      },
      {
        path: "audit",
        element: (
          <ProtectedRoute requiredPermission="audit:read_all">
            <AuditLogsRoute />
          </ProtectedRoute>
        ),
      },
      {
        path: "products",
        element: (
          <ProtectedRoute requiredPermission="products:read">
            <ProductsRoute />
          </ProtectedRoute>
        ),
      },
      {
        path: "products/:id",
        element: (
          <ProtectedRoute requiredPermission="products:read">
            <ProductDetailRoute />
          </ProtectedRoute>
        ),
      },
      {
        path: "inventory",
        element: (
          <ProtectedRoute requiredPermission="inventory:read">
            <InventoryRoute />
          </ProtectedRoute>
        ),
      },
      {
        path: "suppliers",
        element: (
          <ProtectedRoute requiredPermission="suppliers:read">
            <SuppliersRoute />
          </ProtectedRoute>
        ),
      },
      {
        path: "suppliers/:id",
        element: (
          <ProtectedRoute requiredPermission="suppliers:read">
            <SupplierDetailRoute />
          </ProtectedRoute>
        ),
      },
      {
        path: "orders",
        element: (
          <ProtectedRoute requiredPermission="orders:read">
            <OrdersRoute />
          </ProtectedRoute>
        ),
      },
      {
        path: "orders/:id",
        element: (
          <ProtectedRoute requiredPermission="orders:read">
            <OrderDetailRoute />
          </ProtectedRoute>
        ),
      },
      {
        path: "payments",
        element: (
          <ProtectedRoute requiredPermission="payments:read">
            <PaymentsRoute />
          </ProtectedRoute>
        ),
      },
      {
        path: "payments/:id",
        element: (
          <ProtectedRoute requiredPermission="payments:read">
            <PaymentDetailRoute />
          </ProtectedRoute>
        ),
      },
      {
        path: "purchase-orders",
        element: (
          <ProtectedRoute requiredPermissions={["purchase_orders:create", "suppliers:read"]}>
            <PurchaseOrdersRoute />
          </ProtectedRoute>
        ),
      },
      {
        path: "purchase-orders/:id",
        element: (
          <ProtectedRoute requiredPermissions={["purchase_orders:create", "suppliers:read"]}>
            <PurchaseOrderDetailRoute />
          </ProtectedRoute>
        ),
      },
      {
        path: "sales",
        element: (
          <ProtectedRoute requiredPermission="sales:read">
            <SalesAnalyticsRoute />
          </ProtectedRoute>
        ),
      },
      {
        path: "reports",
        element: (
          <ProtectedRoute requiredPermission="reports:generate">
            <ReportsRoute />
          </ProtectedRoute>
        ),
      },
      {
        path: "reports/:id",
        element: (
          <ProtectedRoute requiredPermission="reports:generate">
            <ReportDetailRoute />
          </ProtectedRoute>
        ),
      },
      {
        path: "account",
        element: <AccountRoute />,
      },
      {
        path: "system",
        element: (
          <ProtectedRoute requiredPermission="products:read">
            <SystemStatusPage embedded />
          </ProtectedRoute>
        ),
      },
      {
        path: "*",
        element: <NotFoundRoute />,
      },
    ],
  },
  {
    path: "/system",
    element: <Navigate to="/app/system" replace />,
  },
  {
    path: "/",
    element: <Navigate to="/app/overview" replace />,
  },
  {
    path: "*",
    element: <Navigate to="/app/overview" replace />,
  },
]);
