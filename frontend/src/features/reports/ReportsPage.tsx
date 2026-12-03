import {
  REPORT_STATUS_VALUES,
  REPORT_TYPE_VALUES,
  type ReportMetadataDto,
} from "@intentflow/shared";
import { useMutation, useQuery } from "@tanstack/react-query";
import { AlertTriangle, ArrowRight, FileDown, FilePlus2 } from "lucide-react";
import * as React from "react";
import { Link } from "react-router-dom";
import { DataTable, type DataTableColumn } from "../../components/business/DataTable";
import { PageHeader } from "../../components/business/PageHeader";
import { PaginationControls } from "../../components/business/PaginationControls";
import { DateTimeDisplay, StatusBadge } from "../../components/business/StatusBadge";
import { Alert, AlertDescription, AlertTitle } from "../../components/ui/alert";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Card, CardContent } from "../../components/ui/card";
import { Select } from "../../components/ui/select";
import { useToast } from "../../components/ui/toast-context";
import { formatApiErrorMessage } from "../../lib/format";
import { useAuth } from "../auth/useAuth";
import { businessQueryKeys } from "../business/query-keys";
import { ReportGenerateDialog } from "./ReportGenerateDialog";
import { downloadReportCsv, fetchReports, type ReportListQueryParams } from "./reports.api";

type ReportType = (typeof REPORT_TYPE_VALUES)[number];
type ReportStatus = (typeof REPORT_STATUS_VALUES)[number];

export function ReportsPage() {
  const { user, hasPermission } = useAuth();
  const userId = user?.id ?? "anonymous";
  const { pushToast } = useToast();

  const canGenerate = hasPermission("reports:generate");

  const [reportType, setReportType] = React.useState<"" | ReportType>("");
  const [status, setStatus] = React.useState<"" | ReportStatus>("");
  const [sortBy, setSortBy] =
    React.useState<NonNullable<ReportListQueryParams["sortBy"]>>("createdAt");
  const [sortOrder, setSortOrder] = React.useState<"asc" | "desc">("desc");
  const [page, setPage] = React.useState(1);

  const [generateOpen, setGenerateOpen] = React.useState(false);
  const [downloadError, setDownloadError] = React.useState<unknown>(null);

  const queryParams: ReportListQueryParams = {
    page,
    limit: 20,
    sortBy,
    sortOrder,
    ...(reportType ? { reportType } : {}),
    ...(status ? { status } : {}),
  };

  const reportsQuery = useQuery({
    queryKey: businessQueryKeys.reportList(userId, queryParams as Record<string, unknown>),
    queryFn: ({ signal }) => fetchReports(queryParams, { signal }),
    enabled: Boolean(user),
  });

  const downloadMutation = useMutation({
    mutationFn: (report: ReportMetadataDto) => downloadReportCsv(report.id, report.fileName),
    onSuccess: (file) => {
      setDownloadError(null);
      pushToast({
        variant: "success",
        title: "CSV Report Downloaded",
        message: `Saved ${file.fileName} (${file.byteLength} bytes).`,
      });
    },
    onError: (err) => {
      setDownloadError(err);
    },
  });

  const rows = reportsQuery.data?.items ?? [];
  const pagination = reportsQuery.data?.pagination;

  const toggleSort = (key: string) => {
    const typedKey = key as NonNullable<ReportListQueryParams["sortBy"]>;
    if (sortBy === typedKey) {
      setSortOrder((prev) => (prev === "asc" ? "desc" : "asc"));
    } else {
      setSortBy(typedKey);
      setSortOrder("desc");
    }
    setPage(1);
  };

  const columns: Array<DataTableColumn<ReportMetadataDto>> = [
    {
      key: "title",
      header: "Report Title",
      sortKey: "title",
      render: (row) => (
        <div className="min-w-0">
          <Link
            to={`/app/reports/${row.id}`}
            className="font-medium text-foreground hover:text-primary-hover"
          >
            {row.title}
          </Link>
          <div className="font-mono text-[11px] text-muted">{row.fileName}</div>
        </div>
      ),
    },
    {
      key: "reportType",
      header: "Type",
      sortKey: "reportType",
      render: (row) => <Badge variant="default">{row.reportType}</Badge>,
    },
    {
      key: "status",
      header: "Status",
      render: (row) => <StatusBadge status={row.status} />,
    },
    {
      key: "rowCount",
      header: "Rows",
      sortKey: "rowCount",
      align: "right",
      render: (row) => <span className="font-mono text-xs">{row.rowCount}</span>,
    },
    {
      key: "createdAt",
      header: "Generated (IST)",
      sortKey: "createdAt",
      render: (row) => <DateTimeDisplay iso={row.createdAt} />,
    },
    {
      key: "actions",
      header: "Actions",
      align: "right",
      render: (row) => (
        <div className="flex items-center justify-end gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={row.status !== "GENERATED" || downloadMutation.isPending}
            onClick={() => downloadMutation.mutate(row)}
          >
            <FileDown className="h-3.5 w-3.5" aria-hidden="true" />
            CSV
          </Button>
          <Link
            to={`/app/reports/${row.id}`}
            className="inline-flex items-center gap-1 text-xs font-medium text-primary-hover hover:underline"
          >
            Details
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Reports & CSV Exports"
        description="Generate, inspect checksums, and securely download formula-sanitized operational CSV reports."
        badge={
          pagination ? <Badge variant="default">{pagination.totalItems} Reports</Badge> : undefined
        }
        actions={
          canGenerate ? (
            <Button type="button" variant="default" size="sm" onClick={() => setGenerateOpen(true)}>
              <FilePlus2 className="h-3.5 w-3.5" aria-hidden="true" />
              Generate Report
            </Button>
          ) : undefined
        }
      />

      {downloadError ? (
        <Alert variant="error">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-error" aria-hidden="true" />
          <div>
            <AlertTitle>Secure Report Download Blocked or Expired</AlertTitle>
            <AlertDescription>{formatApiErrorMessage(downloadError)}</AlertDescription>
          </div>
        </Alert>
      ) : null}

      <Card>
        <CardContent className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4">
          <Select
            aria-label="Filter report type"
            value={reportType}
            onChange={(e) => {
              setReportType(e.target.value as "" | ReportType);
              setPage(1);
            }}
          >
            <option value="">All Report Types</option>
            {REPORT_TYPE_VALUES.map((rt) => (
              <option key={rt} value={rt}>
                {rt}
              </option>
            ))}
          </Select>

          <Select
            aria-label="Filter report status"
            value={status}
            onChange={(e) => {
              setStatus(e.target.value as "" | ReportStatus);
              setPage(1);
            }}
          >
            <option value="">All Statuses</option>
            {REPORT_STATUS_VALUES.map((st) => (
              <option key={st} value={st}>
                {st}
              </option>
            ))}
          </Select>

          <p className="flex items-center text-xs text-muted sm:col-span-2">
            Exports enforce a 5,000-row safety limit, UTF-8 encoding, and SHA-256 verification.
          </p>
        </CardContent>
      </Card>

      <DataTable
        rows={rows}
        columns={columns}
        getRowKey={(row) => row.id}
        isLoading={reportsQuery.isLoading}
        error={reportsQuery.error}
        onRetry={() => void reportsQuery.refetch()}
        sortBy={sortBy}
        sortOrder={sortOrder}
        onSortChange={toggleSort}
        emptyTitle="No reports found"
        emptyDescription="Generate a failed payments, inventory replenishment, or sales summary CSV report."
        emptyAction={
          canGenerate ? (
            <Button type="button" size="sm" onClick={() => setGenerateOpen(true)}>
              Generate Report
            </Button>
          ) : undefined
        }
      />

      {pagination ? (
        <PaginationControls
          pagination={pagination}
          isFetching={reportsQuery.isFetching}
          onPageChange={setPage}
        />
      ) : null}

      {canGenerate ? (
        <ReportGenerateDialog open={generateOpen} onClose={() => setGenerateOpen(false)} />
      ) : null}
    </div>
  );
}
