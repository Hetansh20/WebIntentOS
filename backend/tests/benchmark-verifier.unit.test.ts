import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { BenchmarkReportDto, BenchmarkTrialDto } from "@intentflow/shared";
import { validateBenchmarkReportSemantic } from "../src/modules/benchmarks/benchmark-validator.js";
import { BenchmarksService } from "../src/modules/benchmarks/benchmarks.service.js";
import { PermissionEngine } from "../src/engines/permissions/permission.engine.js";

function makeTrial(
  scenarioId: string,
  method: "MANUAL" | "INTENT",
  trialNumber: number,
  elapsedMs: number,
  interactions: number,
): BenchmarkTrialDto {
  return {
    trialId: `${scenarioId}:${method}:${trialNumber}`,
    scenarioId,
    scenarioName: `Scenario ${scenarioId}`,
    method,
    trialNumber,
    executionOrder: trialNumber,
    coldStart: trialNumber === 1,
    elapsedMs,
    interactionCount: interactions,
    navigationCount: 1,
    interactionTrace: Array.from({ length: interactions }, (_, idx) => ({
      sequence: idx + 1,
      type: "NAVIGATION" as const,
      label: `Step ${idx + 1}`,
      control: "btn",
      elapsedOffsetMs: idx * 100,
      status: "COMPLETED" as const,
    })),
    appBenchmarkOraclePassed: true,
    appInternalVerified: method === "INTENT",
    passed: true,
    verified: true,
    correctnessEvidence: { checked: true },
    recordedAt: "2026-12-06T09:00:00.000Z",
  };
}

function makeValidReport(): BenchmarkReportDto {
  const scenarios = ["scenario-01", "scenario-02", "scenario-03", "scenario-04"];
  const trials: BenchmarkTrialDto[] = [];
  for (const sid of scenarios) {
    for (let i = 1; i <= 3; i++) {
      trials.push(makeTrial(sid, "MANUAL", i, 2000, 5));
      trials.push(makeTrial(sid, "INTENT", i, 1500, 3));
    }
  }
  return {
    generatedAt: "2026-12-06T09:00:00.000Z",
    applicationVersion: "0.1.0",
    sourceCommit: "test-sha",
    fixtureIdentity: "intentflow-canonical-v1",
    referenceClockIso: "2026-12-02T12:00:00.000Z",
    supersededNotice: "Regenerated under IF-092..IF-096.",
    environment: {
      browser: "Microsoft Edge",
      database: "intentflow_test",
      providerMode: "Deterministic Replay",
      trialsPerMethod: 3,
      harnessOverrides: { rateLimitMax: 2000, aiRateLimitMax: 500, note: "Test only" },
    },
    scenarios: scenarios.map((sid) => ({
      scenarioId: sid,
      scenarioName: `Scenario ${sid}`,
      comparable: true,
      trialsPerMethod: 3,
      manualTrialsAttempted: 3,
      intentTrialsAttempted: 3,
      manualSuccessCount: 3,
      intentSuccessCount: 3,
      manualMedianMs: 2000,
      manualMinMs: 2000,
      manualMaxMs: 2000,
      intentMedianMs: 1500,
      intentMinMs: 1500,
      intentMaxMs: 1500,
      speedupFactor: 2000 / 1500,
      timeReductionPct: 25,
      manualMedianInteractions: 5,
      intentMedianInteractions: 3,
      interactionReductionPct: 40,
      manualPassRate: 1,
      intentPassRate: 1,
    })),
    trials,
  };
}

describe("IF-095 & IF-096 Semantic Benchmark Verifier & Production Packaging", () => {
  it("accepts a semantically valid report and matching CSV", () => {
    const report = makeValidReport();
    const csvHeader =
      "trialId,scenarioId,scenarioName,method,trialNumber,elapsedMs,interactionCount,navigationCount,passed,verified,recordedAt";
    const csvRows = report.trials.map((t) =>
      [
        t.trialId,
        t.scenarioId,
        `"${t.scenarioName}"`,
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
    const res = validateBenchmarkReportSemantic(report, [csvHeader, ...csvRows].join("\n"));
    expect(res.valid).toBe(true);
  });

  it("rejects manipulated aggregate interactionReductionPct, timeReductionPct, duplicate trials, trace mismatch, false passed flag, and CSV drift", () => {
    const base = makeValidReport();

    const tamperedInt = structuredClone(base);
    tamperedInt.scenarios[0]!.interactionReductionPct = 99;
    expect(validateBenchmarkReportSemantic(tamperedInt).valid).toBe(false);

    const tamperedTime = structuredClone(base);
    tamperedTime.scenarios[0]!.timeReductionPct = 95;
    expect(validateBenchmarkReportSemantic(tamperedTime).valid).toBe(false);

    const dupTrial = structuredClone(base);
    dupTrial.trials[1]!.trialId = dupTrial.trials[0]!.trialId;
    expect(validateBenchmarkReportSemantic(dupTrial).valid).toBe(false);

    const traceMismatch = structuredClone(base);
    traceMismatch.trials[0]!.interactionCount = 99;
    expect(validateBenchmarkReportSemantic(traceMismatch).valid).toBe(false);

    const falsePass = structuredClone(base);
    falsePass.trials[0]!.appBenchmarkOraclePassed = false;
    expect(validateBenchmarkReportSemantic(falsePass).valid).toBe(false);

    const unsupportedScenario = structuredClone(base);
    unsupportedScenario.trials[0]!.scenarioId = "scenario-99";
    expect(validateBenchmarkReportSemantic(unsupportedScenario).valid).toBe(false);

    const missingEvidence = structuredClone(base);
    missingEvidence.trials[0]!.correctnessEvidence = {};
    expect(validateBenchmarkReportSemantic(missingEvidence).valid).toBe(false);

    const csvDrift = validateBenchmarkReportSemantic(base, "trialId,scenarioId\nbad,row");
    expect(csvDrift.valid).toBe(false);
  });

  it("handles BENCHMARK_ARTIFACT_PATH missing, invalid, and valid artifacts safely regardless of CWD", () => {
    const service = new BenchmarksService(new PermissionEngine());
    const actor = {
      userId: "00000000-0000-4000-8000-000000000001",
      sessionId: "00000000-0000-4000-8000-000000000002",
      name: "Admin",
      email: "admin@intentflow.demo",
      role: "ADMIN" as const,
      permissions: ["workflows:read_own"] as never,
    };

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "if096-bench-"));
    const prevEnv = process.env.BENCHMARK_ARTIFACT_PATH;
    try {
      process.env.BENCHMARK_ARTIFACT_PATH = path.join(tmpDir, "missing.json");
      expect(service.getLatestReport(actor)).toEqual({
        available: false,
        reason: "ARTIFACT_NOT_FOUND",
        report: null,
      });

      const invalidPath = path.join(tmpDir, "invalid.json");
      const bad = makeValidReport();
      bad.scenarios[0]!.interactionReductionPct = 88;
      fs.writeFileSync(invalidPath, JSON.stringify(bad));
      process.env.BENCHMARK_ARTIFACT_PATH = invalidPath;
      expect(service.getLatestReport(actor)).toEqual({
        available: false,
        reason: "ARTIFACT_VALIDATION_FAILED",
        report: null,
      });

      const validPath = path.join(tmpDir, "valid.json");
      fs.writeFileSync(validPath, JSON.stringify(makeValidReport()));
      process.env.BENCHMARK_ARTIFACT_PATH = validPath;
      const loaded = service.getLatestReport(actor);
      expect(loaded.available).toBe(true);
      expect(loaded.report?.trials).toHaveLength(24);
    } finally {
      if (prevEnv === undefined) delete process.env.BENCHMARK_ARTIFACT_PATH;
      else process.env.BENCHMARK_ARTIFACT_PATH = prevEnv;
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
