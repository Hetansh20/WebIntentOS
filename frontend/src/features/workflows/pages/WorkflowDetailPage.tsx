import * as React from "react";
import { useParams } from "react-router-dom";
import { Card, CardContent, CardHeader, CardTitle } from "../../../components/ui/card";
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
      <div role="alert" className="text-sm text-red-400">
        {error}
      </div>
    );
  if (!detail)
    return (
      <div role="status" className="text-sm text-slate-400">
        Loading workflow details...
      </div>
    );

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-semibold text-slate-100">Workflow Details</h1>
        <p className="mt-1 text-sm text-slate-400">{detail.workflow.rawObjective}</p>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Overview</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            <div>
              Status: <span className="text-slate-100">{detail.workflow.status}</span>
            </div>
            <div>
              Verification:{" "}
              <span className="text-slate-100">{detail.workflow.verificationStatus}</span>
            </div>
            <div>
              Steps:{" "}
              <span className="text-slate-100">
                {detail.workflow.completedStepCount}/{detail.workflow.stepCount}
              </span>
            </div>
            <div>
              Execution:{" "}
              <span className="font-mono text-xs text-slate-300">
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
            <pre className="max-h-64 overflow-auto text-xs text-slate-300">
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
            <div className="text-sm text-slate-500">
              No persisted timeline events are available.
            </div>
          ) : (
            <ol className="space-y-3">
              {detail.timeline.map((event) => (
                <li key={String(event.id)} className="border-l border-slate-700 pl-4">
                  <div className="text-sm font-medium text-slate-200">{String(event.type)}</div>
                  <div className="mt-1 text-xs text-slate-500">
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
