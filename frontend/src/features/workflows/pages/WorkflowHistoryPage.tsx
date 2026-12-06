import * as React from "react";
import { useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "../../auth/useAuth";
import { Card, CardContent } from "../../../components/ui/card";
import { Button } from "../../../components/ui/button";
import { Input } from "../../../components/ui/input";
import { Select } from "../../../components/ui/select";
import { PageHeader } from "../../../components/business/PageHeader";
import { StatusBadge } from "../../../components/business/StatusBadge";
import { PaginationControls } from "../../../components/business/PaginationControls";
import { formatIstDateTime } from "../../../lib/format";
import { fetchWorkflowHistory } from "../workflow.api";

export function WorkflowHistoryPage() {
  const navigate = useNavigate();
  const { user, hasPermission } = useAuth();
  const [page, setPage] = React.useState(1);
  const [search, setSearch] = React.useState("");
  const [status, setStatus] = React.useState("");
  const [from, setFrom] = React.useState("");
  const [to, setTo] = React.useState("");
  const [ownerFilter, setOwnerFilter] = React.useState("");

  const canReadAll = hasPermission("workflows:read_all");
  const dateRangeInvalid = Boolean(from && to && from > to);

  const historyQuery = useQuery({
    queryKey: [
      "workflows",
      "history",
      user?.id ?? "anon",
      { page, search, status, from, to, ownerFilter: canReadAll ? ownerFilter : "" },
    ],
    enabled: Boolean(user) && !dateRangeInvalid,
    queryFn: () =>
      fetchWorkflowHistory({
        page,
        limit: 20,
        status: status || undefined,
        search: search.trim() || undefined,
        from: from ? `${from}T00:00:00.000Z` : undefined,
        to: to ? `${to}T23:59:59.999Z` : undefined,
        ownerUserId: canReadAll && ownerFilter.trim() ? ownerFilter.trim() : undefined,
      }),
  });

  const items = historyQuery.data?.items ?? [];
  const pagination = historyQuery.data?.pagination ?? {
    page,
    limit: 20,
    totalItems: 0,
    totalPages: 1,
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Workflow History"
        description={`Authorized workflows created by ${canReadAll ? "all accessible users" : "your account"}.`}
      />
      <Card>
        <CardContent className="pt-5">
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-5">
            <Input
              aria-label="Search workflows"
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
                setPage(1);
              }}
              placeholder="Search objective"
            />
            <Select
              aria-label="Filter workflow status"
              value={status}
              onChange={(event) => {
                setStatus(event.target.value);
                setPage(1);
              }}
            >
              <option value="">All statuses</option>
              <option value="COMPLETED">Completed</option>
              <option value="EXECUTING">Executing</option>
              <option value="AWAITING_APPROVAL">Awaiting approval</option>
              <option value="AWAITING_CLARIFICATION">Awaiting clarification</option>
              <option value="FAILED">Failed</option>
              <option value="BLOCKED">Blocked</option>
              <option value="CANCELLED">Cancelled</option>
            </Select>
            <Input
              aria-label="From date"
              type="date"
              value={from}
              onChange={(event) => {
                setFrom(event.target.value);
                setPage(1);
              }}
            />
            <Input
              aria-label="To date"
              type="date"
              value={to}
              onChange={(event) => {
                setTo(event.target.value);
                setPage(1);
              }}
            />
            {canReadAll ? (
              <Input
                aria-label="Filter by owner user ID"
                value={ownerFilter}
                onChange={(event) => {
                  setOwnerFilter(event.target.value);
                  setPage(1);
                }}
                placeholder="Owner user UUID (optional)"
              />
            ) : null}
          </div>
          {dateRangeInvalid ? (
            <div role="alert" className="mt-2 text-xs text-[var(--danger)]">
              Start date must be on or before end date.
            </div>
          ) : null}
        </CardContent>
      </Card>
      {historyQuery.isLoading ? (
        <div role="status" className="text-sm text-[var(--text-secondary)]">
          Loading workflows...
        </div>
      ) : null}
      {historyQuery.error ? (
        <div role="alert" className="text-sm text-[var(--danger)]">
          {historyQuery.error instanceof Error
            ? historyQuery.error.message
            : "Unable to load workflow history."}
        </div>
      ) : null}
      {!historyQuery.isLoading && items.length === 0 ? (
        <Card>
          <CardContent className="py-10 text-center text-sm text-[var(--text-muted)]">
            No authorized workflows match these filters.
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-2">
          {items.map((workflow) => (
            <Card key={workflow.id}>
              <CardContent className="flex flex-col gap-3 py-4 md:flex-row md:items-center md:justify-between">
                <div className="min-w-0 space-y-1">
                  <div className="truncate text-sm font-medium text-[var(--text-primary)]">
                    {workflow.rawObjective}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--text-secondary)] tabular-nums">
                    <StatusBadge status={workflow.status} />
                    <span>
                      {workflow.completedStepCount}/{workflow.stepCount} steps
                    </span>
                    <span>Verification: {workflow.verificationStatus}</span>
                    <span>Created: {formatIstDateTime(workflow.createdAt)}</span>
                  </div>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => navigate(`/app/workflows/${workflow.id}`)}
                >
                  Inspect
                </Button>
              </CardContent>
            </Card>
          ))}
          <PaginationControls pagination={pagination} onPageChange={setPage} />
        </div>
      )}
    </div>
  );
}
