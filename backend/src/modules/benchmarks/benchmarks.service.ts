import fs from "node:fs";
import path from "node:path";
import { benchmarkReportSchema, type BenchmarkReportDto } from "@intentflow/shared";
import type { AuthenticatedUser } from "../../engines/permissions/permission.types.js";
import type { PermissionEngine } from "../../engines/permissions/permission.engine.js";
import { AppError } from "../../errors/app-error.js";

function resolveBenchmarkJsonPath(): string {
  const cwd = process.cwd();
  const candidates = [
    path.resolve(cwd, "docs", "benchmarks", "benchmark-results.json"),
    path.resolve(cwd, "..", "docs", "benchmarks", "benchmark-results.json"),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return candidates[1]!;
}

export class BenchmarksService {
  constructor(private readonly permissionEngine: PermissionEngine) {}

  private assertCanReadBenchmarks(actor: AuthenticatedUser) {
    const canReadAll = this.permissionEngine.evaluatePermissions(actor, [
      "workflows:read_all",
    ]).allowed;
    const canReadOwn = this.permissionEngine.evaluatePermissions(actor, [
      "workflows:read_own",
    ]).allowed;
    if (!canReadAll && !canReadOwn) {
      throw new AppError(
        403,
        "PERMISSION_DENIED",
        "Benchmark results require workflows:read_own or workflows:read_all permission.",
      );
    }
  }

  getLatestReport(actor: AuthenticatedUser): {
    available: boolean;
    report: BenchmarkReportDto | null;
  } {
    this.assertCanReadBenchmarks(actor);
    const filePath = resolveBenchmarkJsonPath();
    if (!fs.existsSync(filePath)) {
      return { available: false, report: null };
    }
    const raw = JSON.parse(fs.readFileSync(filePath, "utf8")) as unknown;
    const parsed = benchmarkReportSchema.safeParse(raw);
    if (!parsed.success) {
      return { available: false, report: null };
    }
    return { available: true, report: parsed.data };
  }

  exportCsv(actor: AuthenticatedUser): string {
    const { available, report } = this.getLatestReport(actor);
    if (!available || !report) {
      throw new AppError(404, "NOT_FOUND", "No verified benchmark report is available.");
    }
    const header = [
      "scenarioId",
      "scenarioName",
      "method",
      "trialNumber",
      "elapsedMs",
      "interactionCount",
      "navigationCount",
      "passed",
      "verified",
      "recordedAt",
    ].join(",");
    const rows = report.trials.map((t) =>
      [
        t.scenarioId,
        `"${t.scenarioName.replace(/"/g, '""')}"`,
        t.method,
        t.trialNumber,
        t.elapsedMs.toFixed(2),
        t.interactionCount,
        t.navigationCount,
        t.passed,
        t.verified,
        t.recordedAt,
      ].join(","),
    );
    return [header, ...rows].join("\n");
  }
}
