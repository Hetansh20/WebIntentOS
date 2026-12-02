import {
  AMOUNT_OPERATOR_VALUES,
  PAYMENT_METHOD_VALUES,
  type ReportGenerateRequest,
  type ReportMetadataDto,
} from "@intentflow/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, FileSpreadsheet, Info } from "lucide-react";
import * as React from "react";
import { Alert, AlertDescription, AlertTitle } from "../../components/ui/alert";
import { Button } from "../../components/ui/button";
import { Dialog } from "../../components/ui/dialog";
import { Input } from "../../components/ui/input";
import { Select } from "../../components/ui/select";
import { useToast } from "../../components/ui/toast-context";
import { formatApiErrorMessage } from "../../lib/format";
import { useAuth } from "../auth/useAuth";
import { businessQueryKeys } from "../business/query-keys";
import { downloadReportCsv, generateReport } from "./reports.api";

export interface ReportGenerateDialogProps {
  open: boolean;
  onClose: () => void;
  onGenerated?: (report: ReportMetadataDto) => void;
}

type ReportTypeOption = ReportGenerateRequest["reportType"];

function ReportGenerateDialogBody({
  onClose,
  onGenerated,
}: Omit<ReportGenerateDialogProps, "open">) {
  const { user, hasPermission } = useAuth();
  const userId = user?.id ?? "anonymous";
  const queryClient = useQueryClient();
  const { pushToast } = useToast();

  const canFailedPayments = hasPermission("payments:read");
  const canInventoryRep = hasPermission("inventory:read");
  const canSalesSummary = hasPermission("sales:read");

  const allowedTypes: ReportTypeOption[] = React.useMemo(() => {
    const list: ReportTypeOption[] = [];
    if (canFailedPayments) list.push("FAILED_PAYMENTS");
    if (canInventoryRep) list.push("INVENTORY_REPLENISHMENT");
    if (canSalesSummary) list.push("SALES_SUMMARY");
    return list;
  }, [canFailedPayments, canInventoryRep, canSalesSummary]);

  const [reportType, setReportType] = React.useState<ReportTypeOption>(
    allowedTypes[0] ?? "INVENTORY_REPLENISHMENT",
  );
  const [title, setTitle] = React.useState("");

  const [fpLastDays, setFpLastDays] = React.useState("30");
  const [fpOperator, setFpOperator] = React.useState<(typeof AMOUNT_OPERATOR_VALUES)[number]>("GT");
  const [fpThreshold, setFpThreshold] = React.useState("0");
  const [fpMethod, setFpMethod] = React.useState<"" | (typeof PAYMENT_METHOD_VALUES)[number]>("");

  const [repThreshold, setRepThreshold] = React.useState("10");
  const [repTarget, setRepTarget] = React.useState("50");
  const [repCategorySlug, setRepCategorySlug] = React.useState("");

  const [salesFrom, setSalesFrom] = React.useState("");
  const [salesTo, setSalesTo] = React.useState("");
  const [salesCategorySlug, setSalesCategorySlug] = React.useState("");

  const generateMutation = useMutation({
    mutationFn: (payload: ReportGenerateRequest) => generateReport(payload),
    onSuccess: async (report) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: businessQueryKeys.reports(userId) }),
        queryClient.invalidateQueries({ queryKey: businessQueryKeys.dashboard(userId) }),
      ]);
      pushToast({
        variant: "success",
        title: "CSV Report Generated",
        message: `${report.title} (${report.rowCount} rows) ready for download.`,
      });
      onGenerated?.(report);
      onClose();
    },
  });

  const buildPayload = (): ReportGenerateRequest => {
    const cleanTitle = title.trim().length >= 3 ? title.trim() : undefined;

    if (reportType === "FAILED_PAYMENTS") {
      return {
        reportType: "FAILED_PAYMENTS",
        format: "CSV",
        ...(cleanTitle ? { title: cleanTitle } : {}),
        filters: {
          ...(fpLastDays ? { lastDays: Number(fpLastDays) || 30 } : {}),
          amountOperator: fpOperator,
          thresholdAmountInr: Number(fpThreshold) || 0,
          ...(fpMethod ? { method: fpMethod } : {}),
        },
      };
    }

    if (reportType === "INVENTORY_REPLENISHMENT") {
      return {
        reportType: "INVENTORY_REPLENISHMENT",
        format: "CSV",
        ...(cleanTitle ? { title: cleanTitle } : {}),
        filters: {
          threshold: Math.max(0, Number(repThreshold) || 0),
          targetStock: Math.max(1, Number(repTarget) || 50),
          ...(repCategorySlug.trim() ? { categorySlug: repCategorySlug.trim() } : {}),
          activeOnly: true,
        },
      };
    }

    return {
      reportType: "SALES_SUMMARY",
      format: "CSV",
      ...(cleanTitle ? { title: cleanTitle } : {}),
      filters: {
        ...(salesFrom ? { from: salesFrom } : {}),
        ...(salesTo ? { to: salesTo } : {}),
        ...(salesCategorySlug.trim() ? { categorySlug: salesCategorySlug.trim() } : {}),
      },
    };
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    generateMutation.mutate(buildPayload());
  };

  const handleGenerateAndDownload = async () => {
    const created = await generateMutation.mutateAsync(buildPayload());
    await downloadReportCsv(created.id, created.fileName);
  };

  return (
    <div className="space-y-4">
      <Alert variant="info">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-primary-hover" aria-hidden="true" />
        <div>
          <AlertTitle>RBAC & 5,000-Row Export Guard</AlertTitle>
          <AlertDescription>
            Only report types permitted for your role are shown. CSV files enforce spreadsheet
            formula neutralization and expire automatically on schedule.
          </AlertDescription>
        </div>
      </Alert>

      {allowedTypes.length === 0 ? (
        <p className="text-sm text-muted">
          Your active permissions do not include any underlying report dataset access.
        </p>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor="rep-gen-type" className="block text-xs font-medium text-muted">
                Report Type
              </label>
              <Select
                id="rep-gen-type"
                value={reportType}
                onChange={(e) => setReportType(e.target.value as ReportTypeOption)}
              >
                {canFailedPayments ? (
                  <option value="FAILED_PAYMENTS">Failed Payments CSV</option>
                ) : null}
                {canInventoryRep ? (
                  <option value="INVENTORY_REPLENISHMENT">Inventory Replenishment CSV</option>
                ) : null}
                {canSalesSummary ? <option value="SALES_SUMMARY">Sales Summary CSV</option> : null}
              </Select>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="rep-gen-title" className="block text-xs font-medium text-muted">
                Custom Title (Optional)
              </label>
              <Input
                id="rep-gen-title"
                placeholder="e.g. Monthly Ops Audit CSV"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </div>
          </div>

          {reportType === "FAILED_PAYMENTS" ? (
            <div className="grid gap-3 rounded-md border border-border bg-sidebar/40 p-3 sm:grid-cols-4">
              <div className="space-y-1">
                <label htmlFor="rfp-days" className="block text-[11px] text-muted">
                  Last Days
                </label>
                <Input
                  id="rfp-days"
                  type="number"
                  min="1"
                  max="365"
                  value={fpLastDays}
                  onChange={(e) => setFpLastDays(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="rfp-op" className="block text-[11px] text-muted">
                  Operator
                </label>
                <Select
                  id="rfp-op"
                  value={fpOperator}
                  onChange={(e) =>
                    setFpOperator(e.target.value as (typeof AMOUNT_OPERATOR_VALUES)[number])
                  }
                >
                  {AMOUNT_OPERATOR_VALUES.map((op) => (
                    <option key={op} value={op}>
                      {op}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="space-y-1">
                <label htmlFor="rfp-min" className="block text-[11px] text-muted">
                  Threshold INR
                </label>
                <Input
                  id="rfp-min"
                  type="number"
                  min="0"
                  value={fpThreshold}
                  onChange={(e) => setFpThreshold(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="rfp-method" className="block text-[11px] text-muted">
                  Method
                </label>
                <Select
                  id="rfp-method"
                  value={fpMethod}
                  onChange={(e) =>
                    setFpMethod(e.target.value as "" | (typeof PAYMENT_METHOD_VALUES)[number])
                  }
                >
                  <option value="">All</option>
                  {PAYMENT_METHOD_VALUES.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </Select>
              </div>
            </div>
          ) : null}

          {reportType === "INVENTORY_REPLENISHMENT" ? (
            <div className="grid gap-3 rounded-md border border-border bg-sidebar/40 p-3 sm:grid-cols-3">
              <div className="space-y-1">
                <label htmlFor="rinv-thresh" className="block text-[11px] text-muted">
                  Threshold (&lt;=)
                </label>
                <Input
                  id="rinv-thresh"
                  type="number"
                  min="0"
                  value={repThreshold}
                  onChange={(e) => setRepThreshold(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="rinv-target" className="block text-[11px] text-muted">
                  Target Stock
                </label>
                <Input
                  id="rinv-target"
                  type="number"
                  min="1"
                  value={repTarget}
                  onChange={(e) => setRepTarget(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="rinv-cat" className="block text-[11px] text-muted">
                  Category Slug
                </label>
                <Input
                  id="rinv-cat"
                  placeholder="Optional"
                  value={repCategorySlug}
                  onChange={(e) => setRepCategorySlug(e.target.value)}
                />
              </div>
            </div>
          ) : null}

          {reportType === "SALES_SUMMARY" ? (
            <div className="grid gap-3 rounded-md border border-border bg-sidebar/40 p-3 sm:grid-cols-3">
              <div className="space-y-1">
                <label htmlFor="rsales-from" className="block text-[11px] text-muted">
                  From Date
                </label>
                <Input
                  id="rsales-from"
                  type="date"
                  value={salesFrom}
                  onChange={(e) => setSalesFrom(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="rsales-to" className="block text-[11px] text-muted">
                  To Date
                </label>
                <Input
                  id="rsales-to"
                  type="date"
                  value={salesTo}
                  onChange={(e) => setSalesTo(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="rsales-cat" className="block text-[11px] text-muted">
                  Category Slug
                </label>
                <Input
                  id="rsales-cat"
                  placeholder="Optional"
                  value={salesCategorySlug}
                  onChange={(e) => setSalesCategorySlug(e.target.value)}
                />
              </div>
            </div>
          ) : null}

          {generateMutation.isError ? (
            <Alert variant="error">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-error" aria-hidden="true" />
              <div>
                <AlertTitle>Report Generation Failed</AlertTitle>
                <AlertDescription>{formatApiErrorMessage(generateMutation.error)}</AlertDescription>
              </div>
            </Alert>
          ) : null}

          <div className="flex flex-wrap justify-end gap-2 border-t border-border pt-3">
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant="outline" disabled={generateMutation.isPending}>
              <FileSpreadsheet className="h-3.5 w-3.5" aria-hidden="true" />
              {generateMutation.isPending ? "Generating..." : "Generate Report"}
            </Button>
            <Button
              type="button"
              disabled={generateMutation.isPending}
              onClick={() => void handleGenerateAndDownload()}
            >
              {generateMutation.isPending ? "Generating..." : "Generate & Download CSV"}
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}

export function ReportGenerateDialog({ open, onClose, onGenerated }: ReportGenerateDialogProps) {
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Generate CSV Report"
      description="Reports are formula-sanitized UTF-8 CSV exports capped at 5,000 rows with SHA-256 verification."
      maxWidthClass="max-w-2xl"
    >
      {open ? <ReportGenerateDialogBody onClose={onClose} onGenerated={onGenerated} /> : null}
    </Dialog>
  );
}
