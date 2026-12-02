import { useQuery } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowRight,
  BarChart3,
  Boxes,
  ClipboardList,
  CreditCard,
  FileSpreadsheet,
  Package,
  ShoppingCart,
  Truck,
} from "lucide-react";
import { Link } from "react-router-dom";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { ChartContainer } from "../../components/business/ChartContainer";
import { MetricCard } from "../../components/business/MetricCard";
import { PageHeader } from "../../components/business/PageHeader";
import { ErrorState, PermissionRestrictedState } from "../../components/business/StateFeedback";
import {
  CurrencyDisplay,
  DateTimeDisplay,
  StatusBadge,
} from "../../components/business/StatusBadge";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "../../components/ui/card";
import {
  deriveStockStatus,
  formatChartInrCompact,
  formatInrString,
  formatNumberCount,
} from "../../lib/format";
import { useAuth } from "../auth/useAuth";
import { businessQueryKeys } from "../business/query-keys";
import { fetchLowStockInventory } from "../inventory/inventory.api";
import { fetchSalesTrends } from "../sales/sales.api";
import { fetchDashboardSummary } from "./dashboard.api";

export function DashboardOverviewPage() {
  const { user, hasPermission } = useAuth();
  const userId = user?.id ?? "anonymous";

  const canReadSales = hasPermission("sales:read");
  const canReadInventory = hasPermission("inventory:read");
  const canReadOrders = hasPermission("orders:read");
  const canReadPayments = hasPermission("payments:read");
  const canCreatePo = hasPermission("purchase_orders:create");
  const canReports = hasPermission("reports:generate");

  const summaryQuery = useQuery({
    queryKey: businessQueryKeys.dashboardSummary(userId),
    queryFn: fetchDashboardSummary,
    enabled: Boolean(user),
  });

  const trendsQuery = useQuery({
    queryKey: businessQueryKeys.salesTrends(userId, { granularity: "MONTH", scope: "overview" }),
    queryFn: () => fetchSalesTrends({ granularity: "MONTH" }),
    enabled: Boolean(user) && canReadSales,
  });

  const lowStockQuery = useQuery({
    queryKey: businessQueryKeys.inventoryLowStock(userId, { threshold: 10, limit: 5, page: 1 }),
    queryFn: () => fetchLowStockInventory({ threshold: 10, limit: 5, page: 1 }),
    enabled: Boolean(user) && canReadInventory,
  });

  const summary = summaryQuery.data;
  const metrics = summary?.metrics;

  const chartData =
    trendsQuery.data?.points.map((pt) => ({
      bucket: pt.bucket,
      revenue: Number(pt.netRevenueInr),
      revenueInr: pt.netRevenueInr,
      orders: pt.qualifyingOrderCount,
      units: pt.unitsSold,
    })) ?? [];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Business Overview"
        description="Live PostgreSQL operational summary tailored to your active RBAC permissions."
        badge={
          <div className="flex flex-wrap items-center gap-1.5">
            {summary?.role ? <Badge variant="accent">{summary.role}</Badge> : null}
            <Badge variant="default">INR · Asia/Kolkata</Badge>
          </div>
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {canReadSales ? (
              <Link to="/app/sales">
                <Button variant="outline" size="sm">
                  <BarChart3 className="h-3.5 w-3.5" aria-hidden="true" />
                  Sales Analytics
                </Button>
              </Link>
            ) : null}
            {canReports ? (
              <Link to="/app/reports">
                <Button variant="default" size="sm">
                  <FileSpreadsheet className="h-3.5 w-3.5" aria-hidden="true" />
                  Export Reports
                </Button>
              </Link>
            ) : null}
          </div>
        }
      />

      {summaryQuery.isError ? (
        <ErrorState
          title="Unable to load dashboard summary"
          error={summaryQuery.error}
          onRetry={() => void summaryQuery.refetch()}
        />
      ) : null}

      <section
        aria-label="Key business metrics"
        className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4"
      >
        <MetricCard
          label="Active Products"
          value={metrics ? formatNumberCount(metrics.activeProductCount) : null}
          restricted={Boolean(metrics && metrics.activeProductCount === null)}
          isLoading={summaryQuery.isLoading}
          hint="Live catalog SKUs available"
          icon={<Package className="h-4 w-4 text-primary-hover" aria-hidden="true" />}
        />
        <MetricCard
          label="Total Inventory Units"
          value={metrics ? formatNumberCount(metrics.totalInventoryUnits) : null}
          restricted={Boolean(metrics && metrics.totalInventoryUnits === null)}
          isLoading={summaryQuery.isLoading}
          hint="Net available units across catalog"
          icon={<Boxes className="h-4 w-4 text-primary-hover" aria-hidden="true" />}
        />
        <MetricCard
          label="Low-Stock Items (<= 10)"
          value={metrics ? formatNumberCount(metrics.lowStockProductCount) : null}
          restricted={Boolean(metrics && metrics.lowStockProductCount === null)}
          isLoading={summaryQuery.isLoading}
          accent={
            metrics?.lowStockProductCount && metrics.lowStockProductCount > 0
              ? "warning"
              : "default"
          }
          hint="Items below reorder threshold"
          icon={<AlertTriangle className="h-4 w-4 text-warning" aria-hidden="true" />}
        />
        <MetricCard
          label="Active Suppliers"
          value={metrics ? formatNumberCount(metrics.activeSupplierCount) : null}
          restricted={Boolean(metrics && metrics.activeSupplierCount === null)}
          isLoading={summaryQuery.isLoading}
          hint="Verified vendor profiles"
          icon={<Truck className="h-4 w-4 text-primary-hover" aria-hidden="true" />}
        />

        <MetricCard
          label="Qualifying Net Revenue"
          value={
            metrics?.qualifyingSalesRevenueInr
              ? formatInrString(metrics.qualifyingSalesRevenueInr)
              : null
          }
          restricted={Boolean(metrics && metrics.qualifyingSalesRevenueInr === null)}
          isLoading={summaryQuery.isLoading}
          accent="success"
          hint={
            metrics?.qualifyingSalesOrderCount !== null &&
            metrics?.qualifyingSalesOrderCount !== undefined
              ? `${metrics.qualifyingSalesOrderCount} qualifying orders`
              : "Requires sales:read permission"
          }
          icon={<BarChart3 className="h-4 w-4 text-success" aria-hidden="true" />}
        />
        <MetricCard
          label="Orders (Total / Pending)"
          value={
            metrics && metrics.totalOrderCount !== null
              ? `${formatNumberCount(metrics.totalOrderCount)} / ${formatNumberCount(metrics.pendingOrderCount)}`
              : null
          }
          restricted={Boolean(metrics && metrics.totalOrderCount === null)}
          isLoading={summaryQuery.isLoading}
          hint={
            metrics && metrics.totalOrderCount === null
              ? "Requires orders:read permission"
              : "Customer orders tracked in PostgreSQL"
          }
          icon={<ShoppingCart className="h-4 w-4 text-primary-hover" aria-hidden="true" />}
        />
        <MetricCard
          label="Failed Payments"
          value={metrics ? formatNumberCount(metrics.failedPaymentCount) : null}
          restricted={Boolean(metrics && metrics.failedPaymentCount === null)}
          isLoading={summaryQuery.isLoading}
          accent={
            metrics?.failedPaymentCount && metrics.failedPaymentCount > 0 ? "error" : "default"
          }
          hint={
            metrics?.failedPaymentAmountInr
              ? `At risk: ${formatInrString(metrics.failedPaymentAmountInr)}`
              : "Requires payments:read permission"
          }
          icon={<CreditCard className="h-4 w-4 text-error" aria-hidden="true" />}
        />
        <MetricCard
          label="Draft Purchase Orders"
          value={metrics ? formatNumberCount(metrics.draftPurchaseOrderCount) : null}
          restricted={Boolean(metrics && metrics.draftPurchaseOrderCount === null)}
          isLoading={summaryQuery.isLoading}
          hint={
            metrics?.generatedReportCount !== null && metrics?.generatedReportCount !== undefined
              ? `${metrics.generatedReportCount} generated CSV reports`
              : "Requires purchase_orders:create permission"
          }
          icon={<ClipboardList className="h-4 w-4 text-primary-hover" aria-hidden="true" />}
        />
      </section>

      <div className="grid gap-6 lg:grid-cols-12">
        <div className="lg:col-span-7">
          {canReadSales ? (
            <ChartContainer
              title="Monthly Qualifying Sales Revenue"
              description="CONFIRMED & FULFILLED orders with SUCCEEDED payment (INR, Asia/Kolkata)."
              periodLabel="Monthly Trend"
              isLoading={trendsQuery.isLoading}
              isEmpty={chartData.length === 0}
              heightClass="h-72"
            >
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={chartData} margin={{ top: 10, right: 16, left: 0, bottom: 0 }}>
                  <defs>
                    <linearGradient id="overviewRevenueFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#6366F1" stopOpacity={0.35} />
                      <stop offset="95%" stopColor="#6366F1" stopOpacity={0.02} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid stroke="#263244" strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="bucket" stroke="#94A3B8" fontSize={12} tickLine={false} />
                  <YAxis
                    stroke="#94A3B8"
                    fontSize={12}
                    tickLine={false}
                    tickFormatter={(v: number) => formatChartInrCompact(v)}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: "#172033",
                      borderColor: "#263244",
                      borderRadius: "8px",
                      color: "#F1F5F9",
                      fontSize: "12px",
                    }}
                    formatter={(value) => [
                      formatInrString(
                        typeof value === "number" ? value.toFixed(2) : String(value ?? 0),
                      ),
                      "Net Revenue",
                    ]}
                  />
                  <Area
                    type="monotone"
                    dataKey="revenue"
                    stroke="#818CF8"
                    strokeWidth={2}
                    fillOpacity={1}
                    fill="url(#overviewRevenueFill)"
                  />
                </AreaChart>
              </ResponsiveContainer>
            </ChartContainer>
          ) : (
            <PermissionRestrictedState
              title="Sales Revenue Trend Restricted"
              description="Revenue trends and period comparisons are hidden for your current role."
              requiredPermission="sales:read"
            />
          )}
        </div>

        <div className="lg:col-span-5">
          {canReadInventory ? (
            <Card className="h-full">
              <CardHeader className="flex flex-row items-center justify-between gap-2 pb-3">
                <div>
                  <CardTitle>Low-Stock Watchlist</CardTitle>
                  <p className="mt-1 text-xs text-muted">Available stock at or below 10 units</p>
                </div>
                <Link to="/app/inventory?stockStatus=LOW_STOCK">
                  <Button variant="ghost" size="sm">
                    View all
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </Button>
                </Link>
              </CardHeader>
              <CardContent>
                {lowStockQuery.isLoading ? (
                  <p className="text-xs text-muted">Loading inventory thresholds...</p>
                ) : lowStockQuery.isError ? (
                  <ErrorState
                    error={lowStockQuery.error}
                    onRetry={() => void lowStockQuery.refetch()}
                  />
                ) : (lowStockQuery.data?.items.length ?? 0) === 0 ? (
                  <p className="text-xs text-muted">
                    No active products currently below threshold.
                  </p>
                ) : (
                  <ul className="divide-y divide-border/70">
                    {lowStockQuery.data?.items.map((item) => (
                      <li
                        key={item.productId}
                        className="flex items-center justify-between gap-3 py-2.5 text-sm"
                      >
                        <div className="min-w-0">
                          <Link
                            to={`/app/products/${item.productId}`}
                            className="block truncate font-medium text-foreground hover:text-primary-hover"
                          >
                            {item.productName}
                          </Link>
                          <div className="font-mono text-[11px] text-muted">{item.sku}</div>
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                          <span className="font-mono text-xs font-semibold tabular-nums text-warning">
                            {item.availableStock} avail
                          </span>
                          <StatusBadge
                            status={deriveStockStatus(item.availableStock, item.isLowStock)}
                          />
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>
          ) : (
            <PermissionRestrictedState
              title="Low-Stock Watchlist Restricted"
              description="Inventory watchlists require inventory read access."
              requiredPermission="inventory:read"
            />
          )}
        </div>
      </div>

      <section aria-label="Recent orders and quick actions" className="grid gap-6 lg:grid-cols-12">
        <div className="lg:col-span-8">
          {canReadOrders && summary?.recentOrders ? (
            <Card>
              <CardHeader className="flex flex-row items-center justify-between gap-2 pb-3">
                <div>
                  <CardTitle>Recent Orders</CardTitle>
                  <p className="mt-1 text-xs text-muted">
                    Latest customer orders stored in PostgreSQL
                  </p>
                </div>
                <Link to="/app/orders">
                  <Button variant="ghost" size="sm">
                    Open Orders
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </Button>
                </Link>
              </CardHeader>
              <CardContent>
                {summary.recentOrders.length === 0 ? (
                  <p className="text-xs text-muted">No recent orders recorded.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead className="border-b border-border text-xs uppercase text-muted">
                        <tr>
                          <th className="py-2 pr-3 font-medium">Order</th>
                          <th className="py-2 pr-3 font-medium">Customer</th>
                          <th className="py-2 pr-3 font-medium">Status</th>
                          <th className="py-2 pr-3 font-medium">Placed (IST)</th>
                          <th className="py-2 text-right font-medium">Total</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border/70">
                        {summary.recentOrders.map((order) => (
                          <tr key={order.id} className="hover:bg-surface/60">
                            <td className="py-2.5 pr-3 font-mono text-xs">
                              <Link
                                to={`/app/orders/${order.id}`}
                                className="text-primary-hover hover:underline"
                              >
                                {order.orderNumber}
                              </Link>
                            </td>
                            <td className="py-2.5 pr-3 text-xs text-foreground">
                              {order.customer.fullName}
                            </td>
                            <td className="py-2.5 pr-3">
                              <StatusBadge status={order.status} />
                            </td>
                            <td className="py-2.5 pr-3">
                              <DateTimeDisplay iso={order.placedAt} />
                            </td>
                            <td className="py-2.5 text-right">
                              <CurrencyDisplay value={order.totalInr} />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </CardContent>
            </Card>
          ) : (
            <PermissionRestrictedState
              title="Recent Orders Restricted"
              description="Customer order details are restricted by your current RBAC permissions."
              requiredPermission="orders:read"
            />
          )}
        </div>

        <div className="lg:col-span-4">
          <Card>
            <CardHeader className="pb-3">
              <CardTitle>Available Workspace Modules</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2">
              <Link
                to="/app/products"
                className="flex items-center justify-between rounded-md border border-border bg-sidebar/60 px-3 py-2 text-sm text-foreground hover:border-primary/50"
              >
                <span>Products & Price Catalog</span>
                <ArrowRight className="h-4 w-4 text-muted" aria-hidden="true" />
              </Link>
              {canReadInventory ? (
                <Link
                  to="/app/inventory"
                  className="flex items-center justify-between rounded-md border border-border bg-sidebar/60 px-3 py-2 text-sm text-foreground hover:border-primary/50"
                >
                  <span>Inventory & Replenishment</span>
                  <ArrowRight className="h-4 w-4 text-muted" aria-hidden="true" />
                </Link>
              ) : null}
              {canReadPayments ? (
                <Link
                  to="/app/payments"
                  className="flex items-center justify-between rounded-md border border-border bg-sidebar/60 px-3 py-2 text-sm text-foreground hover:border-primary/50"
                >
                  <span>Payment Failures Analysis</span>
                  <ArrowRight className="h-4 w-4 text-muted" aria-hidden="true" />
                </Link>
              ) : null}
              {canCreatePo ? (
                <Link
                  to="/app/purchase-orders"
                  className="flex items-center justify-between rounded-md border border-border bg-sidebar/60 px-3 py-2 text-sm text-foreground hover:border-primary/50"
                >
                  <span>Draft Purchase Orders</span>
                  <ArrowRight className="h-4 w-4 text-muted" aria-hidden="true" />
                </Link>
              ) : null}
              {canReports ? (
                <Link
                  to="/app/reports"
                  className="flex items-center justify-between rounded-md border border-border bg-sidebar/60 px-3 py-2 text-sm text-foreground hover:border-primary/50"
                >
                  <span>CSV Report Exports</span>
                  <ArrowRight className="h-4 w-4 text-muted" aria-hidden="true" />
                </Link>
              ) : null}
            </CardContent>
          </Card>
        </div>
      </section>
    </div>
  );
}
