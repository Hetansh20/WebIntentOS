import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "../../auth/useAuth";
import { ForbiddenPage } from "../../auth/ForbiddenPage";
import { Card, CardContent } from "../../../components/ui/card";
import { Input } from "../../../components/ui/input";
import { Select } from "../../../components/ui/select";
import { PageHeader } from "../../../components/business/PageHeader";
import { StatusBadge } from "../../../components/business/StatusBadge";
import { PaginationControls } from "../../../components/business/PaginationControls";
import { formatIstDateTime } from "../../../lib/format";
import { fetchAuditEvents } from "../audit.api";

export function AuditLogsPage() {
  const { user, hasPermission } = useAuth();
  const [page, setPage] = React.useState(1);
  const [eventType, setEventType] = React.useState("");
  const [outcome, setOutcome] = React.useState("");
  const [workflowId, setWorkflowId] = React.useState("");
  const [correlationId, setCorrelationId] = React.useState("");

  const allowed = hasPermission("audit:read_all");

  const auditQuery = useQuery({
    queryKey: [
      "audit",
      "events",
      user?.id ?? "anon",
      { page, eventType, outcome, workflowId, correlationId },
    ],
    enabled: Boolean(user) && allowed,
    queryFn: () =>
      fetchAuditEvents({
        page,
        limit: 25,
        eventType: eventType.trim() || undefined,
        outcome: outcome || undefined,
        workflowId: workflowId.trim() || undefined,
        correlationId: correlationId.trim() || undefined,
      }),
  });

  if (!allowed) return <ForbiddenPage />;

  const items = auditQuery.data?.items ?? [];
  const pagination = auditQuery.data?.pagination ?? {
    page,
    limit: 25,
    totalItems: 0,
    totalPages: 1,
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Audit Logs"
        description="Append-only application events visible to current administrators."
      />
      <Card>
        <CardContent className="pt-5">
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
            <Input
              aria-label="Filter by event type"
              value={eventType}
              onChange={(e) => {
                setEventType(e.target.value);
                setPage(1);
              }}
              placeholder="Event type (e.g. WORKFLOW_VERIFIED)"
            />
            <Select
              aria-label="Filter by outcome"
              value={outcome}
              onChange={(e) => {
                setOutcome(e.target.value);
                setPage(1);
              }}
            >
              <option value="">All outcomes</option>
              <option value="INFO">Info</option>
              <option value="ALLOWED">Allowed</option>
              <option value="DENIED">Denied</option>
              <option value="SUCCEEDED">Succeeded</option>
              <option value="FAILED">Failed</option>
              <option value="VERIFIED">Verified</option>
            </Select>
            <Input
              aria-label="Filter by workflow ID"
              value={workflowId}
              onChange={(e) => {
                setWorkflowId(e.target.value);
                setPage(1);
              }}
              placeholder="Workflow UUID"
            />
            <Input
              aria-label="Filter by correlation ID"
              value={correlationId}
              onChange={(e) => {
                setCorrelationId(e.target.value);
                setPage(1);
              }}
              placeholder="Correlation ID"
            />
          </div>
        </CardContent>
      </Card>
      {auditQuery.isLoading ? (
        <div role="status" className="text-sm text-[var(--text-secondary)]">
          Loading audit logs...
        </div>
      ) : null}
      {auditQuery.error ? (
        <div role="alert" className="text-sm text-[var(--danger)]">
          {auditQuery.error instanceof Error
            ? auditQuery.error.message
            : "Unable to load audit logs."}
        </div>
      ) : null}
      {!auditQuery.isLoading && items.length === 0 && !auditQuery.error ? (
        <Card>
          <CardContent className="py-10 text-center text-sm text-[var(--text-muted)]">
            No audit events match these filters.
          </CardContent>
        </Card>
      ) : null}
      <div className="space-y-2">
        {items.map((event) => (
          <Card key={event.id}>
            <CardContent className="space-y-2 py-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-medium text-[var(--text-primary)]">
                    {event.eventType}
                  </span>
                  <StatusBadge status={event.outcome} />
                </div>
                <span className="font-mono text-xs tabular-nums text-[var(--text-muted)]">
                  {formatIstDateTime(event.createdAt)}
                </span>
              </div>
              <div className="flex flex-wrap gap-3 font-mono text-xs text-[var(--text-secondary)]">
                {event.actionId ? <span>Action: {event.actionId}</span> : null}
                <span>Correlation: {event.correlationId}</span>
                {event.workflowId ? <span>Workflow: {event.workflowId}</span> : null}
              </div>
              {event.details &&
              typeof event.details === "object" &&
              (event.details as Record<string, unknown>).restricted ? (
                <div className="rounded border border-[var(--warning)]/30 bg-[var(--warning-bg)] px-2.5 py-1.5 text-xs text-[var(--warning)]">
                  Restricted business details (missing source permission)
                </div>
              ) : null}
            </CardContent>
          </Card>
        ))}
        <PaginationControls pagination={pagination} onPageChange={setPage} />
      </div>
    </div>
  );
}
