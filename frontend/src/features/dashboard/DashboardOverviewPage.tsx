import { useQuery } from "@tanstack/react-query";
import { ArrowRight, BarChart3, FileSpreadsheet, Lock } from "lucide-react";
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
import { PageHeader } from "../../components/business/PageHeader";
import { ErrorState, PermissionRestrictedState } from "../../components/business/StateFeedback";
import {
  CurrencyDisplay,
  DateTimeDisplay,
  StatusBadge,
} from "../../components/business/StatusBadge";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Skeleton } from "../../components/ui/skeleton";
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
import { DashboardObjectiveComposer } from "../intent/components/DashboardObjectiveComposer";
import { fetchDashboardSummary } from "./dashboard.api";

function OverviewMetricCell({
  label,
  value,
  sublabel,
  restricted,
  isLoading,
  tone = "default",
}: {
  label: string;
  value: string | null;
  sublabel?: string | null;
  restricted: boolean;
  isLoading: boolean;
  tone?: "default" | "success" | "warning" | "danger";
}) {
  const toneClass =
    tone === "success"
      ? "text-[var(--success)]"
      : tone === "warning"
        ? "text-[var(--warning)]"
        : tone === "danger"
          ? "text-[var(--danger)]"
          : "text-[var(--text-primary)]";

  return (
    <div className="p-5">
      <div className="flex items-center justify-between gap-2 text-xs font-medium text-[var(--text-secondary)]">
        <span>{label}</span>
        {restricted ? (
          <Lock className="h-3.5 w-3.5 text-[var(--text-muted)]" aria-hidden="true" />
        ) : null}
      </div>
      {isLoading ? (
        <div className="mt-3 space-y-2">
          <Skeleton className="h-8 w-28" />
          <Skeleton className="h-3 w-20" />
        </div>
      ) : restricted || value === null ? (
        <div className="mt-3 text-sm font-medium text-[var(--text-muted)]">Restricted by Role</div>
      ) : (
        <div className="mt-2.5">
          <div
            className={`font-mono text-[30px] leading-[1.15] font-semibold tracking-[-0.02em] tabular-nums ${toneClass}`}
          >
            {value}
          </div>
          {sublabel ? (
            <div className="mt-1.5 text-xs text-[var(--text-muted)]">{sublabel}</div>
          ) : null}
        </div>
      )}
    </div>
  );
}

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
        title="Overview"
        description="Operational performance, revenue trend, and items needing attention."
        badge={summary?.role ? <Badge variant="accent">{summary.role}</Badge> : undefined}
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

      <DashboardObjectiveComposer />

      <section
        aria-label="Key business metrics"
        className="grid overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface)] sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-[var(--border)]"
      >
        <OverviewMetricCell
          label="Qualifying Net Revenue"
          value={
            metrics?.qualifyingSalesRevenueInr
              ? formatInrString(metrics.qualifyingSalesRevenueInr)
              : null
          }
          sublabel={
            metrics?.qualifyingSalesOrderCount !== null &&
            metrics?.qualifyingSalesOrderCount !== undefined
              ? `${metrics.qualifyingSalesOrderCount} qualifying orders`
              : null
          }
          restricted={Boolean(metrics && metrics.qualifyingSalesRevenueInr === null)}
          isLoading={summaryQuery.isLoading}
          tone="success"
        />
        <OverviewMetricCell
          label="Orders (Total / Pending)"
          value={
            metrics && metrics.totalOrderCount !== null
              ? `${formatNumberCount(metrics.totalOrderCount)} / ${formatNumberCount(metrics.pendingOrderCount)}`
              : null
          }
          restricted={Boolean(metrics && metrics.totalOrderCount === null)}
          isLoading={summaryQuery.isLoading}
        />
        <OverviewMetricCell
          label="Low-Stock Items (<= 10)"
          value={metrics ? formatNumberCount(metrics.lowStockProductCount) : null}
          restricted={Boolean(metrics && metrics.lowStockProductCount === null)}
          isLoading={summaryQuery.isLoading}
          tone={
            metrics?.lowStockProductCount && metrics.lowStockProductCount > 0
              ? "warning"
              : "default"
          }
        />
        <OverviewMetricCell
          label="Failed Payments"
          value={metrics ? formatNumberCount(metrics.failedPaymentCount) : null}
          sublabel={
            metrics?.failedPaymentAmountInr
              ? `At risk: ${formatInrString(metrics.failedPaymentAmountInr)}`
              : null
          }
          restricted={Boolean(metrics && metrics.failedPaymentCount === null)}
          isLoading={summaryQuery.isLoading}
          tone={
            metrics?.failedPaymentCount && metrics.failedPaymentCount > 0 ? "danger" : "default"
          }
        />
      </section>

      <section
        aria-label="Operational catalog summary"
        className="grid grid-cols-2 gap-6 border-y border-[var(--border)] py-4 sm:grid-cols-4"
      >
        <div>
          <div className="text-xs font-medium text-[var(--text-secondary)]">Active Products</div>
          <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-[var(--text-primary)]">
            {metrics && metrics.activeProductCount !== null
              ? formatNumberCount(metrics.activeProductCount)
              : "—"}
          </div>
        </div>
        <div>
          <div className="text-xs font-medium text-[var(--text-secondary)]">Inventory Units</div>
          <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-[var(--text-primary)]">
            {metrics && metrics.totalInventoryUnits !== null
              ? formatNumberCount(metrics.totalInventoryUnits)
              : "—"}
          </div>
        </div>
        <div>
          <div className="text-xs font-medium text-[var(--text-secondary)]">Active Suppliers</div>
          <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-[var(--text-primary)]">
            {metrics && metrics.activeSupplierCount !== null
              ? formatNumberCount(metrics.activeSupplierCount)
              : "—"}
          </div>
        </div>
        <div>
          <div className="text-xs font-medium text-[var(--text-secondary)]">
            Draft Purchase Orders
          </div>
          <div className="mt-1 font-mono text-lg font-semibold tabular-nums text-[var(--text-primary)]">
            {metrics && metrics.draftPurchaseOrderCount !== null
              ? formatNumberCount(metrics.draftPurchaseOrderCount)
              : "—"}
          </div>
        </div>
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
                  <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" vertical={false} />
                  <XAxis
                    dataKey="bucket"
                    stroke="var(--text-secondary)"
                    fontSize={12}
                    tickLine={false}
                  />
                  <YAxis
                    stroke="var(--text-secondary)"
                    fontSize={12}
                    tickLine={false}
                    tickFormatter={(v: number) => formatChartInrCompact(v)}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: "var(--surface)",
                      borderColor: "var(--border)",
                      borderRadius: "6px",
                      color: "var(--text-primary)",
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
                    stroke="var(--primary)"
                    strokeWidth={2}
                    fillOpacity={0.12}
                    fill="var(--primary)"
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
            <section className="h-full rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5">
              <div className="flex items-center justify-between gap-2 pb-3">
                <div>
                  <h2 className="text-[16px] font-semibold text-[var(--text-primary)]">
                    Needs Attention
                  </h2>
                  <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                    Low-stock items at or below 10 units
                  </p>
                </div>
                <Link to="/app/inventory?stockStatus=LOW_STOCK">
                  <Button variant="ghost" size="sm">
                    View all
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </Button>
                </Link>
              </div>
              {lowStockQuery.isLoading ? (
                <p className="text-xs text-[var(--text-muted)]">Loading inventory thresholds...</p>
              ) : lowStockQuery.isError ? (
                <ErrorState
                  error={lowStockQuery.error}
                  onRetry={() => void lowStockQuery.refetch()}
                />
              ) : (lowStockQuery.data?.items.length ?? 0) === 0 ? (
                <p className="text-xs text-[var(--text-muted)]">
                  No active products currently below threshold.
                </p>
              ) : (
                <ul className="divide-y divide-[var(--border)]">
                  {lowStockQuery.data?.items.map((item) => (
                    <li
                      key={item.productId}
                      className="flex items-center justify-between gap-3 py-2.5 text-sm"
                    >
                      <div className="min-w-0">
                        <Link
                          to={`/app/products/${item.productId}`}
                          className="block truncate font-medium text-[var(--text-primary)] hover:text-[var(--primary)]"
                        >
                          {item.productName}
                        </Link>
                        <div className="font-mono text-[11px] text-[var(--text-muted)]">
                          {item.sku}
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <span className="font-mono text-xs font-semibold tabular-nums text-[var(--warning)]">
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
            </section>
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
            <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5">
              <div className="flex items-center justify-between gap-2 pb-3">
                <div>
                  <h2 className="text-[16px] font-semibold text-[var(--text-primary)]">
                    Recent Orders
                  </h2>
                  <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                    Latest customer orders
                  </p>
                </div>
                <Link to="/app/orders">
                  <Button variant="ghost" size="sm">
                    Open Orders
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </Button>
                </Link>
              </div>
              {summary.recentOrders.length === 0 ? (
                <p className="text-xs text-[var(--text-muted)]">No recent orders recorded.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="border-b border-[var(--border)] text-xs text-[var(--text-muted)]">
                      <tr>
                        <th className="py-2 pr-3 font-medium">Order</th>
                        <th className="py-2 pr-3 font-medium">Customer</th>
                        <th className="py-2 pr-3 font-medium">Status</th>
                        <th className="py-2 pr-3 font-medium">Placed (IST)</th>
                        <th className="py-2 text-right font-medium">Total</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border)]">
                      {summary.recentOrders.map((order) => (
                        <tr key={order.id} className="hover:bg-[var(--surface-subtle)]/50">
                          <td className="py-2.5 pr-3 font-mono text-xs">
                            <Link
                              to={`/app/orders/${order.id}`}
                              className="text-[var(--primary)] hover:underline"
                            >
                              {order.orderNumber}
                            </Link>
                          </td>
                          <td className="py-2.5 pr-3 text-xs text-[var(--text-primary)]">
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
            </div>
          ) : (
            <PermissionRestrictedState
              title="Recent Orders Restricted"
              description="Customer order details are restricted by your current RBAC permissions."
              requiredPermission="orders:read"
            />
          )}
        </div>

        <div className="lg:col-span-4">
          <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5">
            <h2 className="pb-3 text-[16px] font-semibold text-[var(--text-primary)]">
              Quick Navigation
            </h2>
            <div className="divide-y divide-[var(--border)]">
              <Link
                to="/app/products"
                className="flex items-center justify-between py-2.5 text-sm text-[var(--text-primary)] hover:text-[var(--primary)]"
              >
                <span>Products & Price Catalog</span>
                <ArrowRight className="h-4 w-4 text-[var(--text-muted)]" aria-hidden="true" />
              </Link>
              {canReadInventory ? (
                <Link
                  to="/app/inventory"
                  className="flex items-center justify-between py-2.5 text-sm text-[var(--text-primary)] hover:text-[var(--primary)]"
                >
                  <span>Inventory & Replenishment</span>
                  <ArrowRight className="h-4 w-4 text-[var(--text-muted)]" aria-hidden="true" />
                </Link>
              ) : null}
              {canReadPayments ? (
                <Link
                  to="/app/payments"
                  className="flex items-center justify-between py-2.5 text-sm text-[var(--text-primary)] hover:text-[var(--primary)]"
                >
                  <span>Payment Failures Analysis</span>
                  <ArrowRight className="h-4 w-4 text-[var(--text-muted)]" aria-hidden="true" />
                </Link>
              ) : null}
              {canCreatePo ? (
                <Link
                  to="/app/purchase-orders"
                  className="flex items-center justify-between py-2.5 text-sm text-[var(--text-primary)] hover:text-[var(--primary)]"
                >
                  <span>Draft Purchase Orders</span>
                  <ArrowRight className="h-4 w-4 text-[var(--text-muted)]" aria-hidden="true" />
                </Link>
              ) : null}
              {canReports ? (
                <Link
                  to="/app/reports"
                  className="flex items-center justify-between py-2.5 text-sm text-[var(--text-primary)] hover:text-[var(--primary)]"
                >
                  <span>CSV Report Exports</span>
                  <ArrowRight className="h-4 w-4 text-[var(--text-muted)]" aria-hidden="true" />
                </Link>
              ) : null}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
