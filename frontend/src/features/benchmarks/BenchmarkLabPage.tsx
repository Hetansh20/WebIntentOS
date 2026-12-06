import * as React from "react";
import {
  benchmarkReportSchema,
  createApiSuccessSchema,
  type BenchmarkReportDto,
} from "@intentflow/shared";
import { Download, Gauge, MousePointerClick, ShieldCheck, Timer } from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { z } from "zod";
import { PageHeader } from "../../components/business/PageHeader";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "../../components/ui/card";
import { API_BASE_URL, requestAndValidate } from "../../services/api-client";

const benchmarkResponseSchema = createApiSuccessSchema(
  z.object({
    available: z.boolean(),
    report: benchmarkReportSchema.nullable(),
  }),
);

export function BenchmarkLabPage() {
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [report, setReport] = React.useState<BenchmarkReportDto | null>(null);

  React.useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await requestAndValidate(`${API_BASE_URL}/benchmarks`, benchmarkResponseSchema);
        if (active) {
          setReport(res.data.data.report);
        }
      } catch (err) {
        if (active) {
          setError(err instanceof Error ? err.message : "Unable to load benchmark report.");
        }
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const chartData = React.useMemo(() => {
    if (!report) return [];
    return report.scenarios.map((s) => ({
      name: s.scenarioId.toUpperCase(),
      ManualMs: Math.round(s.manualMedianMs),
      IntentMs: Math.round(s.intentMedianMs),
      ManualInteractions: s.manualMedianInteractions,
      IntentInteractions: s.intentMedianInteractions,
    }));
  }, [report]);

  const aggregate = React.useMemo(() => {
    if (!report || report.scenarios.length === 0) return null;
    const avgSpeedup =
      report.scenarios.reduce((acc, s) => acc + s.speedupFactor, 0) / report.scenarios.length;
    const avgInteractionReduction =
      report.scenarios.reduce((acc, s) => acc + s.interactionReductionPct, 0) /
      report.scenarios.length;
    const verifiedTrials = report.trials.filter((t) => t.verified).length;
    const totalManualInteractions = report.scenarios.reduce(
      (acc, s) => acc + s.manualMedianInteractions,
      0,
    );
    const totalIntentInteractions = report.scenarios.reduce(
      (acc, s) => acc + s.intentMedianInteractions,
      0,
    );
    const aggregateInteractionReduction =
      totalManualInteractions > 0
        ? ((totalManualInteractions - totalIntentInteractions) / totalManualInteractions) * 100
        : avgInteractionReduction;
    return {
      avgSpeedup,
      avgInteractionReduction,
      aggregateInteractionReduction,
      totalTrials: report.trials.length,
      verifiedTrials,
    };
  }, [report]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Benchmark Lab"
        description="Measured Playwright manual-UI vs IntentFlow workflow latency and interaction counts on isolated intentflow_test."
        actions={
          report ? (
            <div className="flex items-center gap-2">
              <a href={`${API_BASE_URL}/benchmarks/export?format=json`} download>
                <Button variant="outline" size="sm">
                  <Download className="mr-1.5 h-3.5 w-3.5" />
                  Export JSON
                </Button>
              </a>
              <a href={`${API_BASE_URL}/benchmarks/export?format=csv`} download>
                <Button variant="outline" size="sm">
                  <Download className="mr-1.5 h-3.5 w-3.5" />
                  Export CSV
                </Button>
              </a>
            </div>
          ) : null
        }
      />

      {loading ? (
        <Card>
          <CardContent className="p-6 text-sm text-muted">
            Loading verified benchmark measurements...
          </CardContent>
        </Card>
      ) : error ? (
        <Card>
          <CardContent className="p-6 text-sm text-[var(--danger)]">{error}</CardContent>
        </Card>
      ) : !report || !aggregate ? (
        <Card data-testid="benchmark-empty-state">
          <CardContent className="space-y-2 p-6">
            <div className="text-base font-medium">No measured benchmark run recorded yet</div>
            <p className="text-sm text-[var(--text-secondary)]">
              IntentFlow never displays synthetic or hardcoded benchmark numbers. Run{" "}
              <code className="rounded border border-[var(--border)] bg-[var(--surface-subtle)] px-1.5 py-0.5 font-mono text-xs">
                npm run benchmark:run
              </code>{" "}
              to generate real Playwright comparison measurements.
            </p>
          </CardContent>
        </Card>
      ) : (
        <>
          <Card>
            <CardContent className="space-y-1.5 p-4 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-medium text-[var(--text-primary)]">
                  Methodology &amp; Provenance ({report.applicationVersion})
                </div>
                <Badge
                  variant={aggregate.aggregateInteractionReduction >= 70 ? "success" : "warning"}
                >
                  NFR-012 (70% target):{" "}
                  {aggregate.aggregateInteractionReduction >= 70 ? "MET" : "NOT MET"} (
                  {aggregate.aggregateInteractionReduction.toFixed(1)}%)
                </Badge>
              </div>
              <p className="text-[var(--text-secondary)]">
                Provider:{" "}
                <span className="text-[var(--text-primary)]">
                  {report.environment.providerMode}
                </span>{" "}
                · Browser:{" "}
                <span className="text-[var(--text-primary)]">{report.environment.browser}</span> ·
                Measured:{" "}
                <span className="font-mono text-xs text-[var(--text-primary)]">
                  {report.generatedAt}
                </span>
              </p>
              <p className="text-xs text-[var(--text-muted)]">{report.supersededNotice}</p>
            </CardContent>
          </Card>
          <div className="grid gap-4 md:grid-cols-3">
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center gap-2 text-sm text-[var(--text-secondary)]">
                  <Timer className="h-4 w-4 text-[var(--primary)]" aria-hidden="true" />
                  Mean Median Speedup
                </CardTitle>
              </CardHeader>
              <CardContent className="font-mono text-2xl font-semibold tabular-nums">
                {aggregate.avgSpeedup.toFixed(2)}x
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center gap-2 text-sm text-[var(--text-secondary)]">
                  <MousePointerClick className="h-4 w-4 text-[var(--success)]" aria-hidden="true" />
                  Aggregate Interaction Reduction
                </CardTitle>
              </CardHeader>
              <CardContent className="font-mono text-2xl font-semibold tabular-nums">
                {aggregate.aggregateInteractionReduction.toFixed(1)}%
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center gap-2 text-sm text-[var(--text-secondary)]">
                  <ShieldCheck className="h-4 w-4 text-[var(--warning)]" aria-hidden="true" />
                  Verified Trials
                </CardTitle>
              </CardHeader>
              <CardContent className="font-mono text-2xl font-semibold tabular-nums">
                {aggregate.verifiedTrials} / {aggregate.totalTrials}
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <Gauge className="h-4 w-4 text-[var(--primary)]" aria-hidden="true" />
                Median Elapsed Time: Manual UI vs IntentFlow (ms)
              </CardTitle>
            </CardHeader>
            <CardContent className="h-72">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
                  <XAxis dataKey="name" stroke="var(--text-secondary)" fontSize={12} />
                  <YAxis stroke="var(--text-secondary)" fontSize={12} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: "var(--surface)",
                      borderColor: "var(--border)",
                      borderRadius: "6px",
                      color: "var(--text-primary)",
                      fontSize: "12px",
                    }}
                  />
                  <Legend />
                  <Bar
                    dataKey="ManualMs"
                    name="Manual UI (ms)"
                    fill="var(--warning)"
                    radius={[3, 3, 0, 0]}
                  />
                  <Bar
                    dataKey="IntentMs"
                    name="IntentFlow (ms)"
                    fill="var(--primary)"
                    radius={[3, 3, 0, 0]}
                  />
                </BarChart>
              </ResponsiveContainer>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Scenario Breakdown</CardTitle>
            </CardHeader>
            <CardContent className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-[var(--border)] bg-[var(--surface-subtle)] text-xs text-[var(--text-secondary)]">
                  <tr>
                    <th className="px-3 py-2 font-semibold">Scenario</th>
                    <th className="px-3 py-2 font-semibold">Comparable</th>
                    <th className="px-3 py-2 text-right font-semibold">Manual Median (ms)</th>
                    <th className="px-3 py-2 text-right font-semibold">Intent Median (ms)</th>
                    <th className="px-3 py-2 text-right font-semibold">Time Delta</th>
                    <th className="px-3 py-2 text-right font-semibold">Manual Steps</th>
                    <th className="px-3 py-2 text-right font-semibold">Intent Steps</th>
                    <th className="px-3 py-2 text-right font-semibold">Reduction</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border)]">
                  {report.scenarios.map((s) => (
                    <tr key={s.scenarioId} className="hover:bg-[var(--surface-subtle)]">
                      <td className="px-3 py-2.5 font-medium text-[var(--text-primary)]">
                        {s.scenarioName}
                      </td>
                      <td className="px-3 py-2.5 text-xs text-[var(--text-secondary)]">
                        {s.comparable ? "Comparable" : "Non-Comparable"}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                        {s.manualMedianMs.toFixed(0)}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                        {s.intentMedianMs.toFixed(0)}
                      </td>
                      <td
                        className={`px-3 py-2.5 text-right font-mono tabular-nums ${s.timeReductionPct >= 0 ? "text-[var(--success)]" : "text-[var(--warning)]"}`}
                      >
                        {s.timeReductionPct >= 0 ? "-" : "+"}
                        {Math.abs(s.timeReductionPct).toFixed(1)}%
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                        {s.manualMedianInteractions}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                        {s.intentMedianInteractions}
                      </td>
                      <td
                        className={`px-3 py-2.5 text-right font-mono tabular-nums font-medium ${s.interactionReductionPct >= 0 ? "text-[var(--success)]" : "text-[var(--danger)]"}`}
                      >
                        {s.interactionReductionPct.toFixed(1)}%
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
