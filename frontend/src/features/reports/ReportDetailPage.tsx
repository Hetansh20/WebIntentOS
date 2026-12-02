import { useMutation, useQuery } from "@tanstack/react-query";
import { AlertTriangle, ArrowLeft, FileDown } from "lucide-react";
import { Link, useParams } from "react-router-dom";
import { PageHeader } from "../../components/business/PageHeader";
import { ErrorState, LoadingSkeleton } from "../../components/business/StateFeedback";
import { DateTimeDisplay, StatusBadge } from "../../components/business/StatusBadge";
import { Alert, AlertDescription, AlertTitle } from "../../components/ui/alert";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "../../components/ui/card";
import { useToast } from "../../components/ui/toast-context";
import { formatApiErrorMessage } from "../../lib/format";
import { useAuth } from "../auth/useAuth";
import { businessQueryKeys } from "../business/query-keys";
import { downloadReportCsv, fetchReportById } from "./reports.api";

export function ReportDetailPage() {
  const { id = "" } = useParams<{ id: string }>();
  const { user } = useAuth();
  const userId = user?.id ?? "anonymous";
  const { pushToast } = useToast();

  const reportQuery = useQuery({
    queryKey: businessQueryKeys.reportDetail(userId, id),
    queryFn: () => fetchReportById(id),
    enabled: Boolean(user) && Boolean(id),
  });

  const downloadMutation = useMutation({
    mutationFn: () =>
      downloadReportCsv(id, reportQuery.data?.fileName ?? `intentflow-report-${id}.csv`),
    onSuccess: (file) => {
      pushToast({
        variant: "success",
        title: "CSV Report Downloaded",
        message: `Saved ${file.fileName} (${file.byteLength} bytes).`,
      });
    },
  });

  if (reportQuery.isLoading) {
    return <LoadingSkeleton rows={5} />;
  }

  if (reportQuery.isError || !reportQuery.data) {
    return (
      <div className="space-y-4">
        <Link
          to="/app/reports"
          className="inline-flex items-center gap-1.5 text-sm text-primary-hover hover:underline"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Back to Reports
        </Link>
        <ErrorState
          title="Unable to load report metadata"
          error={reportQuery.error ?? new Error("Report not found.")}
          onRetry={() => void reportQuery.refetch()}
        />
      </div>
    );
  }

  const report = reportQuery.data;

  return (
    <div className="space-y-6">
      <div>
        <Link
          to="/app/reports"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-primary-hover hover:underline"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          Back to Reports
        </Link>
      </div>

      <PageHeader
        title={report.title}
        description={`File: ${report.fileName} (${report.mimeType})`}
        badge={
          <div className="flex items-center gap-2">
            <Badge variant="default">{report.reportType}</Badge>
            <StatusBadge status={report.status} />
          </div>
        }
        actions={
          <Button
            type="button"
            size="sm"
            disabled={report.status !== "GENERATED" || downloadMutation.isPending}
            onClick={() => downloadMutation.mutate()}
          >
            <FileDown className="h-3.5 w-3.5" aria-hidden="true" />
            {downloadMutation.isPending ? "Downloading..." : "Download CSV"}
          </Button>
        }
      />

      {downloadMutation.isError ? (
        <Alert variant="error">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-error" aria-hidden="true" />
          <div>
            <AlertTitle>Download Error</AlertTitle>
            <AlertDescription>{formatApiErrorMessage(downloadMutation.error)}</AlertDescription>
          </div>
        </Alert>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>Verification & Filter Metadata</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4 text-sm">
          <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div>
              <dt className="text-xs text-muted">Row Count</dt>
              <dd className="mt-1 font-mono text-lg font-semibold text-foreground">
                {report.rowCount}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Generated At (IST)</dt>
              <dd className="mt-1">
                <DateTimeDisplay iso={report.createdAt} />
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Expires At (IST)</dt>
              <dd className="mt-1">
                <DateTimeDisplay iso={report.expiresAt} />
              </dd>
            </div>
            <div className="sm:col-span-2 lg:col-span-3">
              <dt className="text-xs text-muted">SHA-256 Checksum</dt>
              <dd className="mt-1 break-all font-mono text-xs text-foreground">
                {report.checksumSha256 ?? "Not computed"}
              </dd>
            </div>
            <div className="sm:col-span-2 lg:col-span-3">
              <dt className="text-xs text-muted">Applied Filters</dt>
              <dd className="mt-1 overflow-x-auto rounded-md border border-border bg-sidebar/60 p-3 font-mono text-xs text-muted">
                {JSON.stringify(report.filters, null, 2)}
              </dd>
            </div>
          </dl>
        </CardContent>
      </Card>
    </div>
  );
}
