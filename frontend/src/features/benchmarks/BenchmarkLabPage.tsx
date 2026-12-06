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
    return {
      avgSpeedup,
      avgInteractionReduction,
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
          <CardContent className="p-6 text-sm text-rose-400">{error}</CardContent>
        </Card>
      ) : !report || !aggregate ? (
        <Card data-testid="benchmark-empty-state">
          <CardContent className="space-y-2 p-6">
            <div className="text-base font-medium">No measured benchmark run recorded yet</div>
            <p className="text-sm text-muted">
              IntentFlow never displays synthetic or hardcoded benchmark numbers. Run{" "}
              <code className="rounded bg-background px-1.5 py-0.5 text-xs">
                npm run benchmark:run
              </code>{" "}
              to generate real Playwright comparison measurements.
            </p>
          </CardContent>
        </Card>
      ) : (
        <>
          <Card>
            <CardContent className="space-y-1 p-4 text-sm">
              <div className="font-medium text-foreground">
                Methodology &amp; Provenance ({report.applicationVersion})
              </div>
              <p className="text-muted">
                Provider: <span className="text-foreground">{report.environment.providerMode}</span>{" "}
                · Browser: <span className="text-foreground">{report.environment.browser}</span> ·
                Measured: <span className="text-foreground">{report.generatedAt}</span>
              </p>
              <p className="text-xs text-muted">{report.supersededNotice}</p>
            </CardContent>
          </Card>
          <div className="grid gap-4 md:grid-cols-3">
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center gap-2 text-sm text-muted">
                  <Timer className="h-4 w-4 text-sky-400" />
                  Mean Median Speedup
                </CardTitle>
              </CardHeader>
              <CardContent className="text-2xl font-semibold">
                {aggregate.avgSpeedup.toFixed(2)}x
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center gap-2 text-sm text-muted">
                  <MousePointerClick className="h-4 w-4 text-emerald-400" />
                  Interaction Reduction
                </CardTitle>
              </CardHeader>
              <CardContent className="text-2xl font-semibold">
                {aggregate.avgInteractionReduction.toFixed(1)}%
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center gap-2 text-sm text-muted">
                  <ShieldCheck className="h-4 w-4 text-amber-400" />
                  Verified Trials
                </CardTitle>
              </CardHeader>
              <CardContent className="text-2xl font-semibold">
                {aggregate.verifiedTrials} / {aggregate.totalTrials}
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <Gauge className="h-4 w-4 text-sky-400" />
                Median Elapsed Time: Manual UI vs IntentFlow (ms)
              </CardTitle>
            </CardHeader>
            <CardContent className="h-72">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#27272a" />
                  <XAxis dataKey="name" stroke="#a1a1aa" />
                  <YAxis stroke="#a1a1aa" />
                  <Tooltip />
                  <Legend />
                  <Bar dataKey="ManualMs" name="Manual UI (ms)" fill="#f59e0b" />
                  <Bar dataKey="IntentMs" name="IntentFlow (ms)" fill="#38bdf8" />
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
                <thead className="border-b border-border/60 text-xs text-muted">
                  <tr>
                    <th className="py-2 pr-4">Scenario</th>
                    <th className="py-2 pr-4">Comparable</th>
                    <th className="py-2 pr-4">Manual Median (ms)</th>
                    <th className="py-2 pr-4">Intent Median (ms)</th>
                    <th className="py-2 pr-4">Time Delta</th>
                    <th className="py-2 pr-4">Manual Interactions</th>
                    <th className="py-2 pr-4">Intent Interactions</th>
                    <th className="py-2 pr-4">Interaction Reduction</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/40">
                  {report.scenarios.map((s) => (
                    <tr key={s.scenarioId}>
                      <td className="py-2 pr-4 font-medium">{s.scenarioName}</td>
                      <td className="py-2 pr-4 text-xs">
                        {s.comparable ? "Comparable" : "Non-Comparable"}
                      </td>
                      <td className="py-2 pr-4 font-mono">{s.manualMedianMs.toFixed(0)}</td>
                      <td className="py-2 pr-4 font-mono">{s.intentMedianMs.toFixed(0)}</td>
                      <td
                        className={`py-2 pr-4 font-mono ${s.timeReductionPct >= 0 ? "text-emerald-400" : "text-amber-400"}`}
                      >
                        {s.timeReductionPct >= 0 ? "-" : "+"}
                        {Math.abs(s.timeReductionPct).toFixed(1)}%
                      </td>
                      <td className="py-2 pr-4 font-mono">{s.manualMedianInteractions}</td>
                      <td className="py-2 pr-4 font-mono">{s.intentMedianInteractions}</td>
                      <td className="py-2 pr-4 font-mono text-emerald-400">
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
