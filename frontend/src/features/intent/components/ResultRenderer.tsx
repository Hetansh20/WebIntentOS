import * as React from "react";
import { Link } from "react-router-dom";
import { Download, FileSpreadsheet, Lock } from "lucide-react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Button } from "../../../components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "../../../components/ui/card";
import { MetricCard } from "../../../components/business/MetricCard";
import { formatInrString, formatIstDateTime } from "../../../lib/format";
import { downloadReportBlob } from "../intent.api";

export interface StepResultEntry {
  logicalStepId: string;
  actionId: string;
  actionMode?: string;
  status: string;
  output: Record<string, unknown> | null;
}

function RestrictedNotice({ missing }: { missing?: unknown }) {
  return (
    <div className="flex items-center gap-2 rounded-md border border-[var(--warning)]/30 bg-[var(--warning-bg)] p-3 text-xs text-[var(--warning)]">
      <Lock className="h-4 w-4 shrink-0" aria-hidden="true" />
      <span>
        Restricted by current role permissions
        {Array.isArray(missing) && missing.length > 0 ? ` (${missing.join(", ")})` : ""}.
      </span>
    </div>
  );
}

function ReportArtifactCard({ output }: { output: Record<string, unknown> }) {
  const [downloading, setDownloading] = React.useState(false);
  const [downloadError, setDownloadError] = React.useState("");
  const [downloaded, setDownloaded] = React.useState(false);

  const descriptor = (output.artifactDescriptor ?? {}) as Record<string, unknown>;
  const report = (output.report ?? {}) as Record<string, unknown>;
  const reportId = String(descriptor.reportId ?? output.reportId ?? report.id ?? "");
  const fileName = String(descriptor.fileName ?? report.fileName ?? "intentflow-report.csv");
  const rowCount = Number(descriptor.rowCount ?? report.rowCount ?? 0);
  const reportType = String(report.reportType ?? "CSV_REPORT");

  const handleDownload = async () => {
    if (!reportId) return;
    setDownloading(true);
    setDownloadError("");
    try {
      await downloadReportBlob(reportId, fileName);
      setDownloaded(true);
    } catch (err) {
      setDownloadError(err instanceof Error ? err.message : "Failed to download CSV report.");
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="space-y-3 rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <FileSpreadsheet className="h-4 w-4 shrink-0 text-[var(--success)]" aria-hidden="true" />
          <div>
            <div className="text-sm font-medium text-[var(--text-primary)]">{fileName}</div>
            <div className="text-xs text-[var(--text-secondary)] tabular-nums">
              {reportType} · {rowCount} row(s)
              {report.createdAt ? ` · ${formatIstDateTime(String(report.createdAt))}` : ""}
            </div>
          </div>
        </div>
        <Button size="sm" disabled={!reportId || downloading} onClick={() => void handleDownload()}>
          <Download className="h-4 w-4" aria-hidden="true" />
          {downloading ? "Downloading..." : "Download CSV"}
        </Button>
      </div>
      {downloaded ? (
        <div className="text-xs font-medium text-[var(--success)]">
          CSV report downloaded cleanly.
        </div>
      ) : null}
      {downloadError ? (
        <div role="alert" className="text-xs text-[var(--danger)]">
          {downloadError}
        </div>
      ) : null}
    </div>
  );
}

function PaymentAnalysisView({ output }: { output: Record<string, unknown> }) {
  const summary = (output.summary ?? {}) as Record<string, unknown>;
  const totalFailedCount = Number(
    summary.totalFailedPayments ?? output.matchingFailedCount ?? output.totalFailedCount ?? 0,
  );
  const totalFailedInr = String(
    summary.totalFailedAmountInr ?? output.totalFailedAmountInr ?? "0.00",
  );
  const breakdown = Array.isArray(output.failureCodeBreakdown)
    ? (output.failureCodeBreakdown as Array<{
        failureCode: string;
        count: number;
        totalAmountInr: string;
      }>)
    : Array.isArray(output.breakdown)
      ? (output.breakdown as Array<{
          failureCode: string;
          count: number;
          totalAmountInr: string;
        }>)
      : [];
  const distinctCodes = Number(summary.distinctFailureCodes ?? breakdown.length);
  const items = Array.isArray(output.matchingPayments ?? output.items)
    ? ((output.matchingPayments ?? output.items) as Array<Record<string, unknown>>)
    : [];

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <MetricCard label="Failed Payments" value={String(totalFailedCount)} />
        <MetricCard label="Total Failed Amount" value={formatInrString(totalFailedInr)} />
        <MetricCard label="Failure Categories" value={String(distinctCodes)} />
      </div>
      {breakdown.length > 0 ? (
        <div className="h-48 w-full rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] p-2">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={breakdown}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
              <XAxis dataKey="failureCode" stroke="var(--text-secondary)" fontSize={10} />
              <YAxis stroke="var(--text-secondary)" fontSize={10} />
              <Tooltip
                contentStyle={{
                  backgroundColor: "var(--surface)",
                  borderColor: "var(--border)",
                  borderRadius: "6px",
                  color: "var(--text-primary)",
                  fontSize: "12px",
                }}
              />
              <Bar dataKey="count" fill="var(--primary)" radius={[3, 3, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      ) : null}
      {items.length > 0 ? (
        <div className="max-h-56 overflow-auto rounded-md border border-[var(--border)] bg-[var(--surface)]">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[var(--border)] bg-[var(--surface-subtle)] text-[var(--text-secondary)]">
              <tr>
                <th className="px-2.5 py-2 font-semibold">Payment</th>
                <th className="px-2.5 py-2 text-right font-semibold">Amount</th>
                <th className="px-2.5 py-2 font-semibold">Reason</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {items.slice(0, 20).map((p, idx) => (
                <tr key={String(p.id ?? idx)}>
                  <td className="px-2.5 py-2 font-mono text-[var(--text-primary)]">
                    {String(p.paymentNumber ?? p.id)}
                  </td>
                  <td className="px-2.5 py-2 text-right font-mono tabular-nums text-[var(--text-primary)]">
                    {formatInrString(String(p.amountInr ?? "0"))}
                  </td>
                  <td className="px-2.5 py-2 text-[var(--text-secondary)]">
                    {String(p.failureCode ?? p.status)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  );
}

function SalesComparisonView({ output }: { output: Record<string, unknown> }) {
  const periodA = (output.periodA ?? {}) as Record<string, unknown>;
  const periodB = (output.periodB ?? {}) as Record<string, unknown>;
  const delta = (output.delta ?? {}) as Record<string, unknown>;
  const topProducts = Array.isArray(output.topProductsInPeriodB)
    ? (output.topProductsInPeriodB as Array<Record<string, unknown>>)
    : [];

  const chartData = [
    { name: String(periodA.label ?? "Period A"), revenue: Number(periodA.netRevenueInr ?? 0) },
    { name: String(periodB.label ?? "Period B"), revenue: Number(periodB.netRevenueInr ?? 0) },
  ];

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <MetricCard
          label={String(periodA.label ?? "Period A")}
          value={formatInrString(String(periodA.netRevenueInr ?? "0"))}
          hint={`${String(periodA.qualifyingOrderCount ?? 0)} orders`}
        />
        <MetricCard
          label={String(periodB.label ?? "Period B")}
          value={formatInrString(String(periodB.netRevenueInr ?? "0"))}
          hint={`${String(periodB.qualifyingOrderCount ?? 0)} orders`}
        />
        <MetricCard
          label="Revenue Delta"
          value={String(delta.absoluteRevenueDifferenceInr ?? "0.00")}
          hint={
            delta.percentageChange !== null && delta.percentageChange !== undefined
              ? `${delta.percentageChange}%`
              : "N/A"
          }
        />
      </div>
      <div className="h-44 w-full rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] p-2">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={chartData}>
            <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
            <XAxis dataKey="name" stroke="var(--text-secondary)" fontSize={11} />
            <YAxis stroke="var(--text-secondary)" fontSize={10} />
            <Tooltip
              contentStyle={{
                backgroundColor: "var(--surface)",
                borderColor: "var(--border)",
                borderRadius: "6px",
                color: "var(--text-primary)",
                fontSize: "12px",
              }}
            />
            <Bar dataKey="revenue" fill="var(--primary)" radius={[3, 3, 0, 0]} />
          </BarChart>
        </ResponsiveContainer>
      </div>
      {topProducts.length > 0 ? (
        <div className="overflow-auto rounded-md border border-[var(--border)] bg-[var(--surface)]">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[var(--border)] bg-[var(--surface-subtle)] text-[var(--text-secondary)]">
              <tr>
                <th className="px-2.5 py-2 font-semibold">Rank</th>
                <th className="px-2.5 py-2 font-semibold">Product</th>
                <th className="px-2.5 py-2 text-right font-semibold">Units</th>
                <th className="px-2.5 py-2 text-right font-semibold">Revenue</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {topProducts.map((tp, idx) => (
                <tr key={String(tp.sku ?? idx)}>
                  <td className="px-2.5 py-2 font-mono tabular-nums text-[var(--text-muted)]">
                    #{idx + 1}
                  </td>
                  <td className="px-2.5 py-2 text-[var(--text-primary)]">
                    {String(tp.name ?? tp.productName ?? tp.sku)}
                  </td>
                  <td className="px-2.5 py-2 text-right font-mono tabular-nums text-[var(--text-secondary)]">
                    {String(tp.unitsSold ?? 0)}
                  </td>
                  <td className="px-2.5 py-2 text-right font-mono tabular-nums font-medium text-[var(--success)]">
                    {formatInrString(String(tp.revenueInr ?? "0"))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  );
}

function ReorderView({ output }: { output: Record<string, unknown> }) {
  const supplierGroups = output.supplierGroups;
  const groupsRestricted =
    supplierGroups &&
    typeof supplierGroups === "object" &&
    !Array.isArray(supplierGroups) &&
    (supplierGroups as Record<string, unknown>).restricted === true;

  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-3">
        <MetricCard label="Eligible Products" value={String(output.matchingProductCount ?? 0)} />
        <MetricCard label="Supplier Groups" value={String(output.supplierGroupCount ?? 0)} />
        <MetricCard label="Total Reorder Units" value={String(output.totalReorderUnits ?? 0)} />
      </div>
      {groupsRestricted ? (
        <RestrictedNotice
          missing={(supplierGroups as Record<string, unknown>).missingPermissions}
        />
      ) : null}
    </div>
  );
}

function PoCreatedView({ output }: { output: Record<string, unknown> }) {
  const pos = Array.isArray(output.createdPurchaseOrders ?? output.purchaseOrders)
    ? ((output.createdPurchaseOrders ?? output.purchaseOrders) as Array<Record<string, unknown>>)
    : [];
  return (
    <div className="space-y-2">
      <div className="text-xs text-[var(--text-secondary)]">
        Created {pos.length} DRAFT purchase order(s). Inventory remains unchanged until supplier
        receipt.
      </div>
      <div className="space-y-1.5">
        {pos.map((po) => (
          <div
            key={String(po.id)}
            className="flex items-center justify-between rounded border border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-2 text-xs"
          >
            <div>
              <span className="font-mono text-[var(--text-primary)]">
                {String(po.poNumber ?? po.id)}
              </span>
              <span className="ml-2 text-[var(--text-secondary)]">
                {String(po.status ?? "DRAFT")}
              </span>
            </div>
            <Link
              to={`/app/purchase-orders/${String(po.id)}`}
              className="font-medium text-[var(--primary)] hover:underline"
            >
              Open PO detail
            </Link>
          </div>
        ))}
      </div>
    </div>
  );
}

function PriceUpdatedView({ output }: { output: Record<string, unknown> }) {
  const updated = Array.isArray(output.updatedProducts ?? output.items)
    ? ((output.updatedProducts ?? output.items) as Array<Record<string, unknown>>)
    : [];
  return (
    <div className="space-y-2">
      <div className="text-xs font-medium text-[var(--success)]">
        Committed price updates for {updated.length} product(s).
      </div>
      {updated.length > 0 ? (
        <div className="max-h-48 overflow-auto rounded-md border border-[var(--border)] bg-[var(--surface)]">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[var(--border)] bg-[var(--surface-subtle)] text-[var(--text-secondary)]">
              <tr>
                <th className="px-2.5 py-2 font-semibold">SKU</th>
                <th className="px-2.5 py-2 text-right font-semibold">New Price</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {updated.map((p, idx) => (
                <tr key={String(p.productId ?? p.id ?? idx)}>
                  <td className="px-2.5 py-2 font-mono text-[var(--text-primary)]">
                    {String(p.sku ?? p.productId)}
                  </td>
                  <td className="px-2.5 py-2 text-right font-mono tabular-nums font-medium text-[var(--success)]">
                    {formatInrString(String(p.newPriceInr ?? p.priceInr ?? "0"))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  );
}

export function ResultRenderer({ steps }: { steps: StepResultEntry[] }) {
  const withOutput = steps.filter((s) => s.output !== null);
  if (withOutput.length === 0) return null;

  return (
    <Card data-testid="typed-results-panel">
      <CardHeader>
        <CardTitle>Results</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {withOutput.map((step) => {
          const out = step.output!;
          const isRestricted = out.restricted === true;

          return (
            <div
              key={step.logicalStepId}
              className="space-y-2 border-b border-[var(--border)] pb-4 last:border-b-0 last:pb-0"
            >
              <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
                <span className="font-mono">{step.actionId}</span>
                <span>{step.status}</span>
              </div>

              {isRestricted ? (
                <RestrictedNotice missing={out.missingPermissions} />
              ) : step.actionId === "reports.generate" || step.actionId === "reports.export" ? (
                <ReportArtifactCard output={out} />
              ) : step.actionId === "payments.analyze_failures" ||
                step.actionId === "payments.search" ? (
                <PaymentAnalysisView output={out} />
              ) : step.actionId === "sales.compare" ? (
                <SalesComparisonView output={out} />
              ) : step.actionId === "inventory.calculate_reorder" ? (
                <ReorderView output={out} />
              ) : step.actionId === "purchase_orders.create_draft" &&
                step.actionMode === "EXECUTE" ? (
                <PoCreatedView output={out} />
              ) : step.actionId === "products.update_price" && step.actionMode === "EXECUTE" ? (
                <PriceUpdatedView output={out} />
              ) : (
                <div className="rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] p-3 text-xs text-[var(--text-secondary)]">
                  Step completed ({step.actionId}).
                </div>
              )}

              <details className="text-xs text-[var(--text-muted)]">
                <summary className="cursor-pointer">Technical details</summary>
                <pre className="mt-1 max-h-40 overflow-auto rounded border border-[var(--border)] bg-[var(--surface-subtle)] p-2 font-mono text-[11px] text-[var(--text-primary)]">
                  {JSON.stringify(out, null, 2)}
                </pre>
              </details>
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}
