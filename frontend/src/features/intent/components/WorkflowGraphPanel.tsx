import * as React from "react";
import { ReactFlow, Background, Controls, MiniMap, type Edge, type Node } from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Loader2,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "../../../components/ui/card";
import { StatusBadge } from "../../../components/business/StatusBadge";

export interface GraphStepInfo {
  stepId: string;
  stepIndex: number;
  actionId: string;
  title?: string;
  actionMode?: string;
  dependsOn?: string[];
  dependsOnStepIndices?: number[];
  estimatedCost?: number;
  cost?: { totalCost?: number };
  approvalPolicy?: string;
  concreteInput?: Record<string, unknown>;
  status?: string;
  outcome?: string | null;
  attemptCount?: number;
  durationMs?: number | null;
  output?: Record<string, unknown> | null;
  verificationStatus?: string | null;
}

function StepStatusIcon({ status }: { status: string }) {
  switch (status) {
    case "VERIFIED":
    case "SUCCEEDED":
      return <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />;
    case "RUNNING":
    case "RECOVERING":
    case "RETRYING":
      return <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-400" aria-hidden="true" />;
    case "AWAITING_APPROVAL":
      return <ShieldAlert className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />;
    case "FAILED":
    case "CANCELLED":
      return <XCircle className="h-3.5 w-3.5 text-red-400" aria-hidden="true" />;
    case "OUTCOME_UNKNOWN":
      return <AlertCircle className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />;
    case "VERIFYING":
      return <ShieldCheck className="h-3.5 w-3.5 text-indigo-400" aria-hidden="true" />;
    default:
      return <Clock className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />;
  }
}

export function WorkflowGraphPanel({
  steps,
  selectedStepId,
  onSelectStep,
}: {
  steps: GraphStepInfo[];
  selectedStepId: string | null;
  onSelectStep: (stepId: string | null) => void;
}) {
  const selectedStep = steps.find((s) => s.stepId === selectedStepId) ?? null;

  const nodes: Node[] = steps.map((step, index) => {
    const lifecycle =
      step.verificationStatus === "PASSED" && step.status === "SUCCEEDED"
        ? "VERIFIED"
        : (step.status ?? "PLANNED");
    const cost = step.estimatedCost ?? step.cost?.totalCost ?? 0;
    const isSelected = step.stepId === selectedStepId;
    return {
      id: step.stepId,
      position: { x: index * 270, y: 60 },
      selected: isSelected,
      data: {
        label: (
          <div className="min-w-[210px] text-left">
            <div className="flex items-center justify-between gap-2 text-xs text-slate-400">
              <span>Step {step.stepIndex + 1}</span>
              <span className="inline-flex items-center gap-1 font-medium text-slate-200">
                <StepStatusIcon status={lifecycle} />
                {lifecycle}
              </span>
            </div>
            <div className="mt-1 font-medium text-slate-100">{step.title ?? step.actionId}</div>
            <div className="mt-0.5 font-mono text-[11px] text-slate-400">
              {step.actionId}
              {step.actionMode ? ` · ${step.actionMode}` : ""}
            </div>
            <div className="mt-1 flex items-center justify-between text-[11px] text-slate-400">
              <span>Cost {cost}</span>
              {step.approvalPolicy === "HUMAN_APPROVAL_REQUIRED" ? (
                <span className="text-amber-300">Approval gate</span>
              ) : null}
            </div>
          </div>
        ),
      },
    };
  });

  const edges: Edge[] = [];
  for (const step of steps) {
    const depIds = step.dependsOn ?? [];
    for (const depId of depIds) {
      if (steps.some((s) => s.stepId === depId)) {
        edges.push({
          id: `${depId}->${step.stepId}`,
          source: depId,
          target: step.stepId,
          animated: step.status === "RUNNING",
        });
      }
    }
    if (depIds.length === 0 && step.dependsOnStepIndices) {
      for (const depIdx of step.dependsOnStepIndices) {
        const source = steps.find((s) => s.stepIndex === depIdx);
        if (source) {
          edges.push({
            id: `${source.stepId}->${step.stepId}`,
            source: source.stepId,
            target: step.stepId,
            animated: step.status === "RUNNING",
          });
        }
      }
    }
  }

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between">
        <CardTitle>Workflow graph</CardTitle>
        <span className="text-xs text-slate-400">{steps.length} step(s)</span>
      </CardHeader>
      <CardContent className="space-y-4">
        {steps.length === 0 ? (
          <div className="flex h-[220px] items-center justify-center rounded-md border border-slate-800 bg-slate-950/60 text-sm text-slate-500">
            The validated plan is not available yet.
          </div>
        ) : (
          <>
            <div className="hidden h-[300px] overflow-hidden rounded-md border border-slate-800 bg-slate-950 md:block">
              <ReactFlow
                nodes={nodes}
                edges={edges}
                fitView
                nodesDraggable={false}
                nodesConnectable={false}
                elementsSelectable
                deleteKeyCode={null}
                onNodeClick={(_event, node) => onSelectStep(node.id)}
              >
                <Background />
                <Controls showInteractive={false} />
                <MiniMap />
              </ReactFlow>
            </div>

            <div className="space-y-2 md:hidden" aria-label="Mobile workflow steps">
              {steps.map((step) => {
                const lifecycle = step.status ?? "PLANNED";
                return (
                  <button
                    key={step.stepId}
                    type="button"
                    onClick={() =>
                      onSelectStep(step.stepId === selectedStepId ? null : step.stepId)
                    }
                    className={`w-full rounded-md border p-3 text-left transition ${
                      step.stepId === selectedStepId
                        ? "border-indigo-500 bg-slate-900"
                        : "border-slate-800 bg-slate-950"
                    }`}
                  >
                    <div className="flex items-center justify-between text-xs text-slate-400">
                      <span>Step {step.stepIndex + 1}</span>
                      <span className="inline-flex items-center gap-1 text-slate-200">
                        <StepStatusIcon status={lifecycle} />
                        {lifecycle}
                      </span>
                    </div>
                    <div className="mt-1 text-sm font-medium text-slate-100">
                      {step.title ?? step.actionId}
                    </div>
                    <div className="mt-0.5 font-mono text-xs text-slate-400">{step.actionId}</div>
                  </button>
                );
              })}
            </div>

            {selectedStep ? (
              <div
                data-testid="graph-node-inspector"
                className="rounded-md border border-slate-800 bg-slate-950 p-3 text-xs text-slate-300"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="font-medium text-slate-100">
                    Node Inspector: Step {selectedStep.stepIndex + 1} ({selectedStep.actionId})
                  </div>
                  <StatusBadge status={selectedStep.status ?? "PLANNED"} />
                </div>
                <div className="mt-2 grid gap-2 sm:grid-cols-3">
                  <div>
                    <span className="text-slate-500">Mode: </span>
                    {selectedStep.actionMode ?? "DEFAULT"}
                  </div>
                  <div>
                    <span className="text-slate-500">Attempts: </span>
                    {selectedStep.attemptCount ?? 0}
                  </div>
                  <div>
                    <span className="text-slate-500">Duration: </span>
                    {selectedStep.durationMs !== undefined && selectedStep.durationMs !== null
                      ? `${selectedStep.durationMs} ms`
                      : "—"}
                  </div>
                </div>
                {selectedStep.concreteInput ? (
                  <details className="mt-2">
                    <summary className="cursor-pointer text-slate-400">Planned parameters</summary>
                    <pre className="mt-1 max-h-40 overflow-auto rounded bg-slate-900 p-2 text-[11px] text-slate-300">
                      {JSON.stringify(selectedStep.concreteInput, null, 2)}
                    </pre>
                  </details>
                ) : null}
              </div>
            ) : null}
          </>
        )}
      </CardContent>
    </Card>
  );
}
