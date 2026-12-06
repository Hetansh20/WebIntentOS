import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { BenchmarkReportDto } from "@intentflow/shared";
import type { AuthenticatedUser } from "../../engines/permissions/permission.types.js";
import type { PermissionEngine } from "../../engines/permissions/permission.engine.js";
import { AppError } from "../../errors/app-error.js";
import { validateBenchmarkReportSemantic } from "./benchmark-validator.js";

const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));

function resolveBenchmarkJsonPath(): string | null {
  const envPath = process.env.BENCHMARK_ARTIFACT_PATH?.trim();
  if (envPath) {
    const resolved = path.resolve(envPath);
    return fs.existsSync(resolved) && fs.statSync(resolved).isFile() ? resolved : null;
  }
  const candidates = [
    // Packaged production artifact inside backend/dist/assets/
    path.resolve(MODULE_DIR, "..", "..", "assets", "benchmark-results.json"),
    // Monorepo docs fallback
    path.resolve(
      MODULE_DIR,
      "..",
      "..",
      "..",
      "..",
      "docs",
      "benchmarks",
      "benchmark-results.json",
    ),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return candidate;
    }
  }
  return null;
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
    reason?: string;
    report: BenchmarkReportDto | null;
  } {
    this.assertCanReadBenchmarks(actor);
    const filePath = resolveBenchmarkJsonPath();
    if (!filePath) {
      return { available: false, reason: "ARTIFACT_NOT_FOUND", report: null };
    }
    try {
      const raw = JSON.parse(fs.readFileSync(filePath, "utf8")) as unknown;
      const validation = validateBenchmarkReportSemantic(raw);
      if (!validation.valid) {
        return { available: false, reason: "ARTIFACT_VALIDATION_FAILED", report: null };
      }
      return { available: true, report: validation.report };
    } catch {
      return { available: false, reason: "ARTIFACT_READ_ERROR", report: null };
    }
  }

  exportCsv(actor: AuthenticatedUser): string {
    const { available, report } = this.getLatestReport(actor);
    if (!available || !report) {
      throw new AppError(404, "NOT_FOUND", "No verified benchmark report is available.");
    }
    const header = [
      "trialId",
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
        t.trialId,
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
