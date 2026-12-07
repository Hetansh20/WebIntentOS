import type { OptimizationExplanationDto } from "@intentflow/shared";
import { Cpu, Scale } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "../../../components/ui/card";

export function ExplainableOptimizationPanel({
  explanation,
}: {
  explanation: OptimizationExplanationDto;
}) {
  return (
    <Card data-testid="optimization-explanation-panel" className="border-border/80">
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center justify-between text-base">
          <span className="flex items-center gap-2">
            <Scale className="h-4 w-4 text-sky-400" />
            Explainable Plan Optimization
          </span>
          <span className="rounded-full border border-[var(--border)] bg-[var(--surface-subtle)] px-2.5 py-0.5 text-xs font-medium text-[var(--text-primary)]">
            {explanation.optimality}
          </span>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <p className="text-muted">{explanation.optimalityLabel}</p>
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="rounded-md border border-border/60 bg-background/50 p-2.5">
            <div className="text-xs text-muted">Planner Cost Units</div>
            <div className="font-mono text-base font-semibold">
              {explanation.totalCostUnits} units
            </div>
          </div>
          <div className="rounded-md border border-border/60 bg-background/50 p-2.5">
            <div className="text-xs text-muted">Measured Execution Latency</div>
            <div className="font-mono text-base font-semibold">
              {explanation.totalDurationMs !== null
                ? `${explanation.totalDurationMs} ms`
                : "Not executed"}
            </div>
          </div>
          <div className="rounded-md border border-border/60 bg-background/50 p-2.5">
            <div className="text-xs text-muted">Allowlisted Steps</div>
            <div className="font-mono text-base font-semibold">{explanation.stepCount}</div>
          </div>
        </div>
        <div className="rounded-md border border-border/60 bg-background/40 p-2.5 text-xs">
          <div className="mb-1 flex items-center gap-1.5 font-medium text-foreground">
            <Cpu className="h-3.5 w-3.5 text-sky-400" />
            Deterministic Selection Rationale
          </div>
          <p className="text-muted">{explanation.rationale}</p>
        </div>
        {explanation.rejectedAlternatives.length > 0 ? (
          <div className="space-y-1">
            <div className="text-xs font-medium text-muted">Rejected Alternatives</div>
            <ul className="space-y-1 text-xs text-muted">
              {explanation.rejectedAlternatives.map((alt) => (
                <li key={alt.actionId} className="rounded border border-border/40 px-2 py-1">
                  <span className="font-mono text-foreground">{alt.actionId}</span> — {alt.reason}
                  {alt.estimatedCostUnits !== undefined
                    ? ` (${alt.estimatedCostUnits} cost units)`
                    : ""}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}
