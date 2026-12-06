import * as React from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../../auth/useAuth";
import { Card, CardContent } from "../../../components/ui/card";
import { Button } from "../../../components/ui/button";
import { fetchWorkflowHistory } from "../workflow.api";
import type { WorkflowSummaryDto } from "@intentflow/shared";

export function WorkflowHistoryPage() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const [items, setItems] = React.useState<WorkflowSummaryDto[]>([]);
  const [search, setSearch] = React.useState("");
  const [status, setStatus] = React.useState("");
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState("");

  const load = React.useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const result = await fetchWorkflowHistory({
        page: 1,
        limit: 50,
        status: status || undefined,
        search: search || undefined,
      });
      setItems(result.items);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load workflow history.");
    } finally {
      setLoading(false);
    }
  }, [search, status]);

  React.useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-semibold text-slate-100">Workflow History</h1>
        <p className="mt-1 text-sm text-slate-400">
          Authorized workflows created by{" "}
          {user?.role === "ADMIN" ? "all accessible users" : "your account"}.
        </p>
      </div>
      <Card>
        <CardContent className="pt-5">
          <div className="flex flex-wrap gap-3">
            <input
              aria-label="Search workflows"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              className="min-w-[220px] flex-1 rounded-md border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100"
              placeholder="Search objective"
            />
            <select
              aria-label="Filter workflow status"
              value={status}
              onChange={(event) => setStatus(event.target.value)}
              className="rounded-md border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100"
            >
              <option value="">All statuses</option>
              <option value="COMPLETED">Completed</option>
              <option value="EXECUTING">Executing</option>
              <option value="AWAITING_APPROVAL">Awaiting approval</option>
              <option value="AWAITING_CLARIFICATION">Awaiting clarification</option>
              <option value="FAILED">Failed</option>
              <option value="BLOCKED">Blocked</option>
              <option value="CANCELLED">Cancelled</option>
            </select>
          </div>
        </CardContent>
      </Card>
      {loading ? (
        <div role="status" className="text-sm text-slate-400">
          Loading workflows...
        </div>
      ) : null}
      {error ? (
        <div role="alert" className="text-sm text-red-400">
          {error}
        </div>
      ) : null}
      {!loading && items.length === 0 ? (
        <Card>
          <CardContent className="py-10 text-center text-sm text-slate-400">
            No authorized workflows match these filters.
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-2">
          {items.map((workflow) => (
            <Card key={workflow.id}>
              <CardContent className="flex flex-col gap-3 py-4 md:flex-row md:items-center md:justify-between">
                <div className="min-w-0">
                  <div className="truncate text-sm font-medium text-slate-100">
                    {workflow.rawObjective}
                  </div>
                  <div className="mt-1 text-xs text-slate-500">
                    {workflow.status} · {workflow.completedStepCount}/{workflow.stepCount} steps ·
                    Verification {workflow.verificationStatus}
                  </div>
                </div>
                <Button variant="ghost" onClick={() => navigate(`/app/workflows/${workflow.id}`)}>
                  Inspect
                </Button>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
