import { useMutation, useQuery } from "@tanstack/react-query";
import { AlertTriangle, ArrowRight, ArrowUpDown, FileDown } from "lucide-react";
import * as React from "react";
import { Link } from "react-router-dom";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { ChartContainer } from "../../components/business/ChartContainer";
import { MetricCard } from "../../components/business/MetricCard";
import { PageHeader } from "../../components/business/PageHeader";
import { ErrorState } from "../../components/business/StateFeedback";
import { CurrencyDisplay } from "../../components/business/StatusBadge";
import { Alert, AlertDescription, AlertTitle } from "../../components/ui/alert";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "../../components/ui/card";
import { Input } from "../../components/ui/input";
import { Select } from "../../components/ui/select";
import { useToast } from "../../components/ui/toast-context";
import {
  formatApiErrorMessage,
  formatChartInrCompact,
  formatInrString,
  formatNumberCount,
} from "../../lib/format";
import { useAuth } from "../auth/useAuth";
import { businessQueryKeys } from "../business/query-keys";
import { fetchCategories } from "../products/products.api";
import { downloadReportCsv, generateReport } from "../reports/reports.api";
import {
  compareSalesPeriods,
  fetchSalesSummary,
  fetchSalesTrends,
  fetchTopProducts,
} from "./sales.api";

export function SalesAnalyticsPage() {
  const { user, hasPermission } = useAuth();
  const userId = user?.id ?? "anonymous";
  const { pushToast } = useToast();
  const canGenerateReports = hasPermission("reports:generate");

  const [fromDate, setFromDate] = React.useState("");
  const [toDate, setToDate] = React.useState("");
  const [categorySlug, setCategorySlug] = React.useState("");
  const [granularity, setGranularity] = React.useState<"MONTH" | "DAY">("MONTH");

  const [periodALabel, setPeriodALabel] = React.useState("Oct 2026");
  const [periodAFrom, setPeriodAFrom] = React.useState("2026-10-01");
  const [periodATo, setPeriodATo] = React.useState("2026-10-31");
  const [periodBLabel, setPeriodBLabel] = React.useState("Nov 2026");
  const [periodBFrom, setPeriodBFrom] = React.useState("2026-11-01");
  const [periodBTo, setPeriodBTo] = React.useState("2026-11-30");

  const filterParams = {
    ...(fromDate ? { from: fromDate } : {}),
    ...(toDate ? { to: toDate } : {}),
    ...(categorySlug ? { categorySlug } : {}),
  };

  const categoriesQuery = useQuery({
    queryKey: businessQueryKeys.categories(userId),
    queryFn: () => fetchCategories({ limit: 50 }),
    enabled: Boolean(user),
  });

  const summaryQuery = useQuery({
    queryKey: businessQueryKeys.salesSummary(userId, filterParams),
    queryFn: () => fetchSalesSummary(filterParams),
    enabled: Boolean(user),
  });

  const trendsQuery = useQuery({
    queryKey: businessQueryKeys.salesTrends(userId, { ...filterParams, granularity }),
    queryFn: () => fetchSalesTrends({ ...filterParams, granularity }),
    enabled: Boolean(user),
  });

  const topProductsQuery = useQuery({
    queryKey: businessQueryKeys.salesTopProducts(userId, { ...filterParams, limit: 10 }),
    queryFn: () => fetchTopProducts({ ...filterParams, limit: 10 }),
    enabled: Boolean(user),
  });

  const compareMutation = useMutation({
    mutationFn: compareSalesPeriods,
  });

  const exportCsvMutation = useMutation({
    mutationFn: async () => {
      const report = await generateReport({
        reportType: "SALES_SUMMARY",
        format: "CSV",
        title: "Sales Analytics Export",
        filters: filterParams,
      });
      return downloadReportCsv(report.id, report.fileName);
    },
    onSuccess: (file) => {
      pushToast({
        variant: "success",
        title: "Sales CSV Exported",
        message: `Downloaded ${file.fileName}`,
      });
    },
    onError: (err) => {
      pushToast({
        variant: "error",
        title: "Export Failed",
        message: formatApiErrorMessage(err),
      });
    },
  });

  React.useEffect(() => {
    compareMutation.mutate({
      periodA: { label: "Oct 2026", from: "2026-10-01", to: "2026-10-31" },
      periodB: { label: "Nov 2026", from: "2026-11-01", to: "2026-11-30" },
      topLimit: 5,
    });
    // Initial comparison preset on mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleRunCompare = (e: React.FormEvent) => {
    e.preventDefault();
    compareMutation.mutate({
      periodA: { label: periodALabel.trim() || undefined, from: periodAFrom, to: periodATo },
      periodB: { label: periodBLabel.trim() || undefined, from: periodBFrom, to: periodBTo },
      topLimit: 5,
      ...(categorySlug ? { categorySlug } : {}),
    });
  };

  const trendData =
    trendsQuery.data?.points.map((pt) => ({
      bucket: pt.bucket,
      revenue: Number(pt.netRevenueInr),
      orders: pt.qualifyingOrderCount,
      units: pt.unitsSold,
    })) ?? [];

  const topProducts = topProductsQuery.data?.items ?? [];
  const topChartData = topProducts.slice(0, 6).map((item) => ({
    sku: item.sku,
    name: item.name,
    revenue: Number(item.revenueInr),
    units: item.unitsSold,
  }));

  const summary = summaryQuery.data;
  const cmp = compareMutation.data;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Sales Analytics"
        description="Net qualifying revenue, IST sales trends, top revenue SKUs, and period-over-period comparisons."
        badge={<Badge variant="default">INR · Asia/Kolkata</Badge>}
        actions={
          canGenerateReports ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={exportCsvMutation.isPending}
              onClick={() => exportCsvMutation.mutate()}
            >
              <FileDown className="h-3.5 w-3.5" aria-hidden="true" />
              {exportCsvMutation.isPending ? "Generating..." : "Export Sales CSV"}
            </Button>
          ) : undefined
        }
      />

      <Card>
        <CardContent className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-1">
            <label htmlFor="sales-from" className="block text-[11px] font-medium text-muted">
              From Date
            </label>
            <Input
              id="sales-from"
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="sales-to" className="block text-[11px] font-medium text-muted">
              To Date
            </label>
            <Input
              id="sales-to"
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="sales-cat" className="block text-[11px] font-medium text-muted">
              Category
            </label>
            <Select
              id="sales-cat"
              value={categorySlug}
              onChange={(e) => setCategorySlug(e.target.value)}
            >
              <option value="">All Categories</option>
              {(categoriesQuery.data?.items ?? []).map((cat) => (
                <option key={cat.id} value={cat.slug}>
                  {cat.name}
                </option>
              ))}
            </Select>
          </div>
          <div className="space-y-1">
            <label htmlFor="sales-gran" className="block text-[11px] font-medium text-muted">
              Trend Granularity
            </label>
            <Select
              id="sales-gran"
              value={granularity}
              onChange={(e) => setGranularity(e.target.value as "MONTH" | "DAY")}
            >
              <option value="MONTH">Monthly (IST)</option>
              <option value="DAY">Daily (IST)</option>
            </Select>
          </div>
        </CardContent>
      </Card>

      {summaryQuery.isError ? (
        <ErrorState error={summaryQuery.error} onRetry={() => void summaryQuery.refetch()} />
      ) : null}

      <section aria-label="Sales KPIs" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <MetricCard
          label="Net Qualifying Revenue"
          value={summary ? formatInrString(summary.netRevenueInr) : null}
          isLoading={summaryQuery.isLoading}
          accent="success"
          hint="CONFIRMED + FULFILLED orders"
        />
        <MetricCard
          label="Qualifying Orders"
          value={summary ? formatNumberCount(summary.qualifyingOrderCount) : null}
          isLoading={summaryQuery.isLoading}
          hint="Backed by SUCCEEDED payments"
        />
        <MetricCard
          label="Units Sold"
          value={summary ? formatNumberCount(summary.unitsSold) : null}
          isLoading={summaryQuery.isLoading}
          hint="Net line quantity sold"
        />
        <MetricCard
          label="Average Order Value"
          value={summary ? formatInrString(summary.averageOrderValueInr) : null}
          isLoading={summaryQuery.isLoading}
          hint="Net revenue / qualifying orders"
        />
      </section>

      <div className="grid gap-6 lg:grid-cols-12">
        <div className="lg:col-span-7">
          <ChartContainer
            title="Revenue Trend"
            description="Qualifying net revenue grouped by IST calendar window."
            periodLabel={granularity === "MONTH" ? "Monthly" : "Daily"}
            isLoading={trendsQuery.isLoading}
            isEmpty={trendData.length === 0}
            heightClass="h-72"
          >
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={trendData} margin={{ top: 10, right: 16, left: 0, bottom: 0 }}>
                <defs>
                  <linearGradient id="salesTrendFill" x1="0" y1="0" x2="0" y2="1">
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
                  fill="url(#salesTrendFill)"
                />
              </AreaChart>
            </ResponsiveContainer>
          </ChartContainer>
        </div>

        <div className="lg:col-span-5">
          <ChartContainer
            title="Top Products by Revenue"
            description="Ranked strictly by Net Revenue DESC, then Units Sold DESC."
            periodLabel="Top 6 SKUs"
            isLoading={topProductsQuery.isLoading}
            isEmpty={topChartData.length === 0}
            heightClass="h-72"
          >
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={topChartData} margin={{ top: 10, right: 16, left: 0, bottom: 16 }}>
                <CartesianGrid stroke="#263244" strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="sku" stroke="#94A3B8" fontSize={11} tickLine={false} />
                <YAxis
                  stroke="#94A3B8"
                  fontSize={11}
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
                    "Revenue",
                  ]}
                />
                <Bar dataKey="revenue" fill="#6366F1" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </ChartContainer>
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Top Performing Products Table</CardTitle>
          <CardDescription>Ranking metric: NET_REVENUE_DESC_UNITS_DESC_SKU_ASC</CardDescription>
        </CardHeader>
        <CardContent>
          {topProducts.length === 0 ? (
            <p className="text-xs text-muted">No qualifying sales recorded for this window.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-border text-xs uppercase text-muted">
                  <tr>
                    <th className="py-2 pr-3">Rank</th>
                    <th className="py-2 pr-3">SKU</th>
                    <th className="py-2 pr-3">Product</th>
                    <th className="py-2 pr-3">Category</th>
                    <th className="py-2 pr-3 text-right">Orders</th>
                    <th className="py-2 pr-3 text-right">Units Sold</th>
                    <th className="py-2 text-right">Net Revenue</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/70">
                  {topProducts.map((item) => (
                    <tr key={item.productId} className="hover:bg-surface/60">
                      <td className="py-2.5 pr-3 font-mono text-xs text-muted">#{item.rank}</td>
                      <td className="py-2.5 pr-3 font-mono text-xs">
                        <Link
                          to={`/app/products/${item.productId}`}
                          className="text-primary-hover hover:underline"
                        >
                          {item.sku}
                        </Link>
                      </td>
                      <td className="py-2.5 pr-3 font-medium text-foreground">{item.name}</td>
                      <td className="py-2.5 pr-3 text-xs text-muted">{item.categoryName}</td>
                      <td className="py-2.5 pr-3 text-right font-mono text-xs">
                        {item.orderCount}
                      </td>
                      <td className="py-2.5 pr-3 text-right font-mono text-xs">{item.unitsSold}</td>
                      <td className="py-2.5 text-right font-medium">
                        <CurrencyDisplay value={item.revenueInr} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Period-Over-Period Sales Comparison</CardTitle>
          <CardDescription>
            Compare two explicit IST date windows side-by-side with safe zero-base handling.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <form
            onSubmit={handleRunCompare}
            className="grid gap-3 rounded-md border border-border bg-sidebar/50 p-3 md:grid-cols-7"
          >
            <div className="space-y-1">
              <label htmlFor="cmp-a-label" className="block text-[11px] font-medium text-muted">
                Period A Label
              </label>
              <Input
                id="cmp-a-label"
                value={periodALabel}
                onChange={(e) => setPeriodALabel(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="cmp-a-from" className="block text-[11px] font-medium text-muted">
                Period A From
              </label>
              <Input
                id="cmp-a-from"
                type="date"
                value={periodAFrom}
                onChange={(e) => setPeriodAFrom(e.target.value)}
                required
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="cmp-a-to" className="block text-[11px] font-medium text-muted">
                Period A To
              </label>
              <Input
                id="cmp-a-to"
                type="date"
                value={periodATo}
                onChange={(e) => setPeriodATo(e.target.value)}
                required
              />
            </div>

            <div className="space-y-1">
              <label htmlFor="cmp-b-label" className="block text-[11px] font-medium text-muted">
                Period B Label
              </label>
              <Input
                id="cmp-b-label"
                value={periodBLabel}
                onChange={(e) => setPeriodBLabel(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="cmp-b-from" className="block text-[11px] font-medium text-muted">
                Period B From
              </label>
              <Input
                id="cmp-b-from"
                type="date"
                value={periodBFrom}
                onChange={(e) => setPeriodBFrom(e.target.value)}
                required
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="cmp-b-to" className="block text-[11px] font-medium text-muted">
                Period B To
              </label>
              <Input
                id="cmp-b-to"
                type="date"
                value={periodBTo}
                onChange={(e) => setPeriodBTo(e.target.value)}
                required
              />
            </div>

            <div className="flex items-end">
              <Button type="submit" className="w-full" disabled={compareMutation.isPending}>
                <ArrowUpDown className="h-3.5 w-3.5" aria-hidden="true" />
                {compareMutation.isPending ? "Comparing..." : "Compare"}
              </Button>
            </div>
          </form>

          {compareMutation.isError ? (
            <Alert variant="error">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-error" aria-hidden="true" />
              <div>
                <AlertTitle>Comparison Error</AlertTitle>
                <AlertDescription>{formatApiErrorMessage(compareMutation.error)}</AlertDescription>
              </div>
            </Alert>
          ) : null}

          {cmp ? (
            <div className="grid gap-4 md:grid-cols-3">
              <div className="rounded-md border border-border bg-sidebar/50 p-4">
                <div className="text-xs font-semibold text-muted">{cmp.periodA.label}</div>
                <div className="mt-2 font-mono text-xl font-semibold text-foreground">
                  {formatInrString(cmp.periodA.netRevenueInr)}
                </div>
                <div className="mt-1 text-xs text-muted">
                  {cmp.periodA.qualifyingOrderCount} orders · {cmp.periodA.unitsSold} units
                </div>
              </div>

              <div className="rounded-md border border-border bg-sidebar/50 p-4">
                <div className="text-xs font-semibold text-muted">{cmp.periodB.label}</div>
                <div className="mt-2 font-mono text-xl font-semibold text-primary-hover">
                  {formatInrString(cmp.periodB.netRevenueInr)}
                </div>
                <div className="mt-1 text-xs text-muted">
                  {cmp.periodB.qualifyingOrderCount} orders · {cmp.periodB.unitsSold} units
                </div>
              </div>

              <div className="rounded-md border border-border bg-sidebar/50 p-4">
                <div className="text-xs font-semibold text-muted">Delta (B vs A)</div>
                <div className="mt-2 font-mono text-xl font-semibold text-foreground">
                  {formatInrString(cmp.delta.absoluteRevenueDifferenceInr)}
                </div>
                <div className="mt-1 text-xs text-muted">
                  {cmp.delta.percentageChangeAvailable && cmp.delta.percentageChange !== null ? (
                    <span>
                      Change:{" "}
                      <span className="font-mono font-semibold text-foreground">
                        {cmp.delta.percentageChange > 0 ? "+" : ""}
                        {cmp.delta.percentageChange.toFixed(2)}%
                      </span>
                    </span>
                  ) : (
                    <span>Percentage change unavailable.</span>
                  )}
                </div>
                <div className="mt-1 flex items-center gap-2 text-[11px] text-muted">
                  <span>Orders: {cmp.delta.orderCountDifference}</span>
                  <ArrowRight className="h-3 w-3" aria-hidden="true" />
                  <span>Units: {cmp.delta.unitsSoldDifference}</span>
                </div>
              </div>
            </div>
          ) : null}
        </CardContent>
      </Card>
    </div>
  );
}
