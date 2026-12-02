import * as React from "react";
import { LoadingSkeleton } from "../components/business/StateFeedback";

const DashboardOverviewLazy = React.lazy(() =>
  import("../features/dashboard/DashboardOverviewPage").then((m) => ({
    default: m.DashboardOverviewPage,
  })),
);
const ProductsLazy = React.lazy(() =>
  import("../features/products/ProductsPage").then((m) => ({ default: m.ProductsPage })),
);
const ProductDetailLazy = React.lazy(() =>
  import("../features/products/ProductDetailPage").then((m) => ({ default: m.ProductDetailPage })),
);
const InventoryLazy = React.lazy(() =>
  import("../features/inventory/InventoryPage").then((m) => ({ default: m.InventoryPage })),
);
const SuppliersLazy = React.lazy(() =>
  import("../features/suppliers/SuppliersPage").then((m) => ({ default: m.SuppliersPage })),
);
const SupplierDetailLazy = React.lazy(() =>
  import("../features/suppliers/SupplierDetailPage").then((m) => ({
    default: m.SupplierDetailPage,
  })),
);
const OrdersLazy = React.lazy(() =>
  import("../features/orders/OrdersPage").then((m) => ({ default: m.OrdersPage })),
);
const OrderDetailLazy = React.lazy(() =>
  import("../features/orders/OrderDetailPage").then((m) => ({ default: m.OrderDetailPage })),
);
const PaymentsLazy = React.lazy(() =>
  import("../features/payments/PaymentsPage").then((m) => ({ default: m.PaymentsPage })),
);
const PaymentDetailLazy = React.lazy(() =>
  import("../features/payments/PaymentDetailPage").then((m) => ({ default: m.PaymentDetailPage })),
);
const PurchaseOrdersLazy = React.lazy(() =>
  import("../features/purchase-orders/PurchaseOrdersPage").then((m) => ({
    default: m.PurchaseOrdersPage,
  })),
);
const PurchaseOrderDetailLazy = React.lazy(() =>
  import("../features/purchase-orders/PurchaseOrderDetailPage").then((m) => ({
    default: m.PurchaseOrderDetailPage,
  })),
);
const SalesAnalyticsLazy = React.lazy(() =>
  import("../features/sales/SalesAnalyticsPage").then((m) => ({ default: m.SalesAnalyticsPage })),
);
const ReportsLazy = React.lazy(() =>
  import("../features/reports/ReportsPage").then((m) => ({ default: m.ReportsPage })),
);
const ReportDetailLazy = React.lazy(() =>
  import("../features/reports/ReportDetailPage").then((m) => ({ default: m.ReportDetailPage })),
);
const AccountLazy = React.lazy(() =>
  import("../features/account/AccountPage").then((m) => ({ default: m.AccountPage })),
);
const NotFoundLazy = React.lazy(() =>
  import("../features/workspace/NotFoundPage").then((m) => ({ default: m.NotFoundPage })),
);

function RouteSuspense({ children }: { children: React.ReactNode }) {
  return <React.Suspense fallback={<LoadingSkeleton rows={6} />}>{children}</React.Suspense>;
}

export function DashboardOverviewRoute() {
  return (
    <RouteSuspense>
      <DashboardOverviewLazy />
    </RouteSuspense>
  );
}

export function ProductsRoute() {
  return (
    <RouteSuspense>
      <ProductsLazy />
    </RouteSuspense>
  );
}

export function ProductDetailRoute() {
  return (
    <RouteSuspense>
      <ProductDetailLazy />
    </RouteSuspense>
  );
}

export function InventoryRoute() {
  return (
    <RouteSuspense>
      <InventoryLazy />
    </RouteSuspense>
  );
}

export function SuppliersRoute() {
  return (
    <RouteSuspense>
      <SuppliersLazy />
    </RouteSuspense>
  );
}

export function SupplierDetailRoute() {
  return (
    <RouteSuspense>
      <SupplierDetailLazy />
    </RouteSuspense>
  );
}

export function OrdersRoute() {
  return (
    <RouteSuspense>
      <OrdersLazy />
    </RouteSuspense>
  );
}

export function OrderDetailRoute() {
  return (
    <RouteSuspense>
      <OrderDetailLazy />
    </RouteSuspense>
  );
}

export function PaymentsRoute() {
  return (
    <RouteSuspense>
      <PaymentsLazy />
    </RouteSuspense>
  );
}

export function PaymentDetailRoute() {
  return (
    <RouteSuspense>
      <PaymentDetailLazy />
    </RouteSuspense>
  );
}

export function PurchaseOrdersRoute() {
  return (
    <RouteSuspense>
      <PurchaseOrdersLazy />
    </RouteSuspense>
  );
}

export function PurchaseOrderDetailRoute() {
  return (
    <RouteSuspense>
      <PurchaseOrderDetailLazy />
    </RouteSuspense>
  );
}

export function SalesAnalyticsRoute() {
  return (
    <RouteSuspense>
      <SalesAnalyticsLazy />
    </RouteSuspense>
  );
}

export function ReportsRoute() {
  return (
    <RouteSuspense>
      <ReportsLazy />
    </RouteSuspense>
  );
}

export function ReportDetailRoute() {
  return (
    <RouteSuspense>
      <ReportDetailLazy />
    </RouteSuspense>
  );
}

export function AccountRoute() {
  return (
    <RouteSuspense>
      <AccountLazy />
    </RouteSuspense>
  );
}

export function NotFoundRoute() {
  return (
    <RouteSuspense>
      <NotFoundLazy />
    </RouteSuspense>
  );
}
