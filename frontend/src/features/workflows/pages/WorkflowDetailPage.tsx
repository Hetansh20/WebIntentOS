import * as React from "react";
import { useParams } from "react-router-dom";
import { Card, CardContent, CardHeader, CardTitle } from "../../../components/ui/card";
import { PageHeader } from "../../../components/business/PageHeader";
import { StatusBadge } from "../../../components/business/StatusBadge";
import { fetchWorkflowDetail } from "../workflow.api";
import type { WorkflowDetailDto } from "@intentflow/shared";

export function WorkflowDetailPage() {
  const { workflowId } = useParams();
  const [detail, setDetail] = React.useState<WorkflowDetailDto | null>(null);
  const [error, setError] = React.useState("");

  React.useEffect(() => {
    if (!workflowId) return;
    void fetchWorkflowDetail(workflowId)
      .then(setDetail)
      .catch((err: unknown) =>
        setError(err instanceof Error ? err.message : "Unable to load workflow."),
      );
  }, [workflowId]);

  if (error)
    return (
      <div role="alert" className="text-sm text-[var(--danger)]">
        {error}
      </div>
    );
  if (!detail)
    return (
      <div role="status" className="text-sm text-[var(--text-secondary)]">
        Loading workflow details...
      </div>
    );

  return (
    <div className="space-y-5">
      <PageHeader
        title="Workflow Details"
        description={detail.workflow.rawObjective}
        badge={<StatusBadge status={detail.workflow.status} />}
      />
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Overview</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm text-[var(--text-secondary)]">
            <div>
              Status:{" "}
              <span className="font-medium text-[var(--text-primary)]">
                {detail.workflow.status}
              </span>
            </div>
            <div>
              Verification:{" "}
              <span className="font-medium text-[var(--text-primary)]">
                {detail.workflow.verificationStatus}
              </span>
            </div>
            <div className="tabular-nums">
              Steps:{" "}
              <span className="font-medium text-[var(--text-primary)]">
                {detail.workflow.completedStepCount}/{detail.workflow.stepCount}
              </span>
            </div>
            <div>
              Execution:{" "}
              <span className="font-mono text-xs text-[var(--text-primary)]">
                {detail.workflow.executionId ?? "None"}
              </span>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Plan</CardTitle>
          </CardHeader>
          <CardContent>
            <pre className="max-h-64 overflow-auto rounded border border-[var(--border)] bg-[var(--surface-subtle)] p-3 font-mono text-xs text-[var(--text-primary)]">
              {JSON.stringify(detail.plan, null, 2)}
            </pre>
          </CardContent>
        </Card>
      </div>
      <Card>
        <CardHeader>
          <CardTitle>Timeline</CardTitle>
        </CardHeader>
        <CardContent>
          {detail.timeline.length === 0 ? (
            <div className="text-sm text-[var(--text-muted)]">
              No persisted timeline events are available.
            </div>
          ) : (
            <ol className="space-y-3">
              {detail.timeline.map((event) => (
                <li key={String(event.id)} className="border-l-2 border-[var(--border)] pl-4">
                  <div className="text-sm font-medium text-[var(--text-primary)]">
                    {String(event.type)}
                  </div>
                  <div className="mt-1 font-mono text-xs tabular-nums text-[var(--text-muted)]">
                    {String(event.timestamp)} · {String(event.outcome)}
                  </div>
                </li>
              ))}
            </ol>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
