import {
  AMOUNT_OPERATOR_VALUES,
  PAYMENT_METHOD_VALUES,
  type PaymentFailureAnalysisRequest,
} from "@intentflow/shared";
import { useMutation } from "@tanstack/react-query";
import { AlertTriangle, FileDown, SearchCheck } from "lucide-react";
import * as React from "react";
import { Link } from "react-router-dom";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ChartContainer } from "../../components/business/ChartContainer";
import { CurrencyDisplay, DateTimeDisplay } from "../../components/business/StatusBadge";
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
import { formatApiErrorMessage, formatInrString } from "../../lib/format";
import { useAuth } from "../auth/useAuth";
import { downloadReportCsv, generateReport } from "../reports/reports.api";
import { istDateTimeInputToIso } from "./payment-date";
import { analyzeFailedPayments } from "./payments.api";

type AmountOperator = (typeof AMOUNT_OPERATOR_VALUES)[number];
type PaymentMethod = (typeof PAYMENT_METHOD_VALUES)[number];

export function PaymentFailureAnalysisPanel() {
  const { hasPermission } = useAuth();
  const { pushToast } = useToast();
  const canGenerateReports = hasPermission("reports:generate");

  const [lastDays, setLastDays] = React.useState("30");
  const [fromDate, setFromDate] = React.useState("");
  const [toDate, setToDate] = React.useState("");
  const [amountOperator, setAmountOperator] = React.useState<AmountOperator>("GT");
  const [thresholdAmountInr, setThresholdAmountInr] = React.useState("2500");
  const [method, setMethod] = React.useState<"" | PaymentMethod>("");
  const [failureCode, setFailureCode] = React.useState("");

  const dateFilters = () => ({
    ...(fromDate ? { from: istDateTimeInputToIso(fromDate) } : {}),
    ...(toDate ? { to: istDateTimeInputToIso(toDate) } : {}),
  });

  const analyzeMutation = useMutation({
    mutationFn: (payload: PaymentFailureAnalysisRequest) => analyzeFailedPayments(payload),
  });

  const exportCsvMutation = useMutation({
    mutationFn: async () => {
      const report = await generateReport({
        reportType: "FAILED_PAYMENTS",
        format: "CSV",
        title: "Failed Payments Analysis Export",
        filters: {
          ...dateFilters(),
          ...(!fromDate && !toDate && lastDays ? { lastDays: Number(lastDays) } : {}),
          amountOperator,
          thresholdAmountInr: Number(thresholdAmountInr) || 0,
          ...(method ? { method } : {}),
          ...(failureCode.trim() ? { failureCode: failureCode.trim() } : {}),
        },
      });
      return downloadReportCsv(report.id, report.fileName);
    },
    onSuccess: (file) => {
      pushToast({
        variant: "success",
        title: "Failed Payments CSV Downloaded",
        message: `Saved ${file.fileName}`,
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
    analyzeMutation.mutate({
      lastDays: 30,
      amountOperator: "GT",
      thresholdAmountInr: 2500,
      page: 1,
      limit: 20,
    });
    // Initial default analysis on mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleAnalyze = (e: React.FormEvent) => {
    e.preventDefault();
    analyzeMutation.mutate({
      ...dateFilters(),
      ...(!fromDate && !toDate && lastDays ? { lastDays: Number(lastDays) || 30 } : {}),
      amountOperator,
      thresholdAmountInr: Number(thresholdAmountInr) || 0,
      ...(method ? { method } : {}),
      ...(failureCode.trim() ? { failureCode: failureCode.trim() } : {}),
      page: 1,
      limit: 20,
    });
  };

  const result = analyzeMutation.data;
  const chartData =
    result?.failureBreakdown.map((entry) => ({
      failureCode: entry.failureCode,
      count: entry.count,
      totalAmount: Number(entry.totalAmountInr),
      totalAmountInr: entry.totalAmountInr,
      pct: entry.percentageOfTotalAmount,
    })) ?? [];

  return (
    <Card>
      <CardHeader className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <CardTitle>Failed Payments Investigation</CardTitle>
          <CardDescription>
            Server-side aggregation of failed transactions by failure code, amount threshold, and
            gateway method.
          </CardDescription>
        </div>
        {canGenerateReports ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={exportCsvMutation.isPending}
            onClick={() => exportCsvMutation.mutate()}
          >
            <FileDown className="h-3.5 w-3.5" aria-hidden="true" />
            {exportCsvMutation.isPending ? "Generating CSV..." : "Export Matching CSV"}
          </Button>
        ) : null}
      </CardHeader>

      <CardContent className="space-y-5">
        <form
          onSubmit={handleAnalyze}
          className="grid gap-3 rounded-md border border-border bg-sidebar/50 p-3 sm:grid-cols-2 lg:grid-cols-7"
        >
          <div className="space-y-1">
            <label htmlFor="fail-days" className="block text-[11px] font-medium text-muted">
              Last Days
            </label>
            <Input
              id="fail-days"
              type="number"
              min="1"
              max="365"
              value={lastDays}
              disabled={Boolean(fromDate || toDate)}
              onChange={(e) => setLastDays(e.target.value)}
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="fail-from" className="block text-[11px] font-medium text-muted">
              From (IST, optional)
            </label>
            <Input
              id="fail-from"
              type="datetime-local"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="fail-to" className="block text-[11px] font-medium text-muted">
              To (IST, optional)
            </label>
            <Input
              id="fail-to"
              type="datetime-local"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="fail-op" className="block text-[11px] font-medium text-muted">
              Amount Operator
            </label>
            <Select
              id="fail-op"
              value={amountOperator}
              onChange={(e) => setAmountOperator(e.target.value as AmountOperator)}
            >
              {AMOUNT_OPERATOR_VALUES.map((op) => (
                <option key={op} value={op}>
                  {op}
                </option>
              ))}
            </Select>
          </div>
          <div className="space-y-1">
            <label htmlFor="fail-threshold" className="block text-[11px] font-medium text-muted">
              Threshold (INR)
            </label>
            <Input
              id="fail-threshold"
              type="number"
              min="0"
              value={thresholdAmountInr}
              onChange={(e) => setThresholdAmountInr(e.target.value)}
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="fail-method" className="block text-[11px] font-medium text-muted">
              Method
            </label>
            <Select
              id="fail-method"
              value={method}
              onChange={(e) => setMethod(e.target.value as "" | PaymentMethod)}
            >
              <option value="">All Methods</option>
              {PAYMENT_METHOD_VALUES.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </Select>
          </div>
          <div className="flex items-end">
            <Button type="submit" className="w-full" disabled={analyzeMutation.isPending}>
              <SearchCheck className="h-3.5 w-3.5" aria-hidden="true" />
              {analyzeMutation.isPending ? "Analyzing..." : "Analyze"}
            </Button>
          </div>
          <div className="sm:col-span-2 lg:col-span-7">
            <Input
              type="text"
              placeholder="Optional failure code filter (e.g. GATEWAY_TIMEOUT, INSUFFICIENT_FUNDS)"
              aria-label="Filter failure code in analysis"
              value={failureCode}
              onChange={(e) => setFailureCode(e.target.value)}
            />
          </div>
        </form>

        {analyzeMutation.isError ? (
          <Alert variant="error">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-error" aria-hidden="true" />
            <div>
              <AlertTitle>Failure Analysis Error</AlertTitle>
              <AlertDescription>{formatApiErrorMessage(analyzeMutation.error)}</AlertDescription>
            </div>
          </Alert>
        ) : null}

        {result ? (
          <>
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="rounded-md border border-border bg-sidebar/50 p-3">
                <div className="text-[11px] uppercase text-muted">Matching Failed Payments</div>
                <div className="mt-1 font-mono text-xl font-semibold text-error">
                  {result.summary.totalFailedPayments}
                </div>
              </div>
              <div className="rounded-md border border-border bg-sidebar/50 p-3">
                <div className="text-[11px] uppercase text-muted">Total Failed Amount</div>
                <div className="mt-1 font-mono text-xl font-semibold text-foreground">
                  {formatInrString(result.summary.totalFailedAmountInr)}
                </div>
              </div>
              <div className="rounded-md border border-border bg-sidebar/50 p-3">
                <div className="text-[11px] uppercase text-muted">Distinct Failure Codes</div>
                <div className="mt-1 font-mono text-xl font-semibold text-primary-hover">
                  {result.summary.distinctFailureCodes}
                </div>
              </div>
            </div>

            <div className="grid gap-5 lg:grid-cols-12">
              <div className="lg:col-span-6">
                <ChartContainer
                  title="Failure Reason Breakdown"
                  description="Failed payment volume (INR) grouped by gateway failure code."
                  periodLabel={`${result.summary.distinctFailureCodes} codes`}
                  isEmpty={chartData.length === 0}
                  heightClass="h-64"
                >
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={chartData} margin={{ top: 10, right: 16, left: 0, bottom: 20 }}>
                      <CartesianGrid stroke="#263244" strokeDasharray="3 3" vertical={false} />
                      <XAxis
                        dataKey="failureCode"
                        stroke="#94A3B8"
                        fontSize={11}
                        tickLine={false}
                      />
                      <YAxis stroke="#94A3B8" fontSize={11} tickLine={false} />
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
                          "Failed Volume",
                        ]}
                      />
                      <Bar dataKey="totalAmount" fill="#EF4444" radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </ChartContainer>
              </div>

              <div className="lg:col-span-6">
                <div className="overflow-hidden rounded-md border border-border">
                  <div className="border-b border-border bg-sidebar/70 px-3 py-2 text-xs font-semibold text-foreground">
                    Failure Code Summary Table
                  </div>
                  {result.failureBreakdown.length === 0 ? (
                    <p className="p-4 text-xs text-muted">
                      No failed payments matched the active criteria.
                    </p>
                  ) : (
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-border text-[11px] uppercase text-muted">
                        <tr>
                          <th className="px-3 py-2">Failure Code</th>
                          <th className="px-3 py-2 text-right">Count</th>
                          <th className="px-3 py-2 text-right">Amount</th>
                          <th className="px-3 py-2 text-right">Share</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border/70">
                        {result.failureBreakdown.map((item) => (
                          <tr key={item.failureCode}>
                            <td className="px-3 py-2 font-mono text-error">{item.failureCode}</td>
                            <td className="px-3 py-2 text-right font-mono">{item.count}</td>
                            <td className="px-3 py-2 text-right">
                              <CurrencyDisplay value={item.totalAmountInr} />
                            </td>
                            <td className="px-3 py-2 text-right font-mono text-muted">
                              {item.percentageOfTotalAmount.toFixed(1)}%
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              </div>
            </div>

            {result.items.length > 0 ? (
              <div className="overflow-x-auto rounded-md border border-border">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-border bg-sidebar/70 text-[11px] uppercase text-muted">
                    <tr>
                      <th className="px-3 py-2">Payment Ref</th>
                      <th className="px-3 py-2">Order</th>
                      <th className="px-3 py-2">Method</th>
                      <th className="px-3 py-2">Failure Code</th>
                      <th className="px-3 py-2">Transacted (IST)</th>
                      <th className="px-3 py-2 text-right">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/70">
                    {result.items.map((item) => (
                      <tr key={item.id}>
                        <td className="px-3 py-2 font-mono">
                          <Link
                            to={`/app/payments/${item.id}`}
                            className="text-primary-hover hover:underline"
                          >
                            {item.paymentRef}
                          </Link>
                        </td>
                        <td className="px-3 py-2 font-mono">
                          <Link
                            to={`/app/orders/${item.orderId}`}
                            className="text-foreground hover:underline"
                          >
                            {item.orderNumber}
                          </Link>
                        </td>
                        <td className="px-3 py-2">
                          <Badge variant="default">{item.method}</Badge>
                        </td>
                        <td className="px-3 py-2 font-mono text-error">
                          {item.failureCode ?? "—"}
                        </td>
                        <td className="px-3 py-2">
                          <DateTimeDisplay iso={item.transactedAt} />
                        </td>
                        <td className="px-3 py-2 text-right">
                          <CurrencyDisplay value={item.amountInr} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}
          </>
        ) : null}
      </CardContent>
    </Card>
  );
}
