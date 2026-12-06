import {
  benchmarkReportSchema,
  type BenchmarkReportDto,
  type BenchmarkTrialDto,
} from "@intentflow/shared";

const ALLOWED_SCENARIO_IDS = new Set(["scenario-01", "scenario-02", "scenario-03", "scenario-04"]);

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid] ?? 0;
  return ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
}

function approxEqual(a: number, b: number, eps = 1e-3): boolean {
  return Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= eps;
}

export function validateBenchmarkReportSemantic(
  raw: unknown,
  csvText?: string,
): { valid: true; report: BenchmarkReportDto } | { valid: false; errors: string[] } {
  const parsed = benchmarkReportSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      valid: false,
      errors: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`),
    };
  }

  const report = parsed.data;
  const errors: string[] = [];
  const seenTrialIds = new Set<string>();

  if (report.environment.trialsPerMethod < 3) {
    errors.push(`trialsPerMethod must be >= 3, got ${report.environment.trialsPerMethod}`);
  }
  if (!report.fixtureIdentity || !report.applicationVersion) {
    errors.push("Missing fixtureIdentity or applicationVersion.");
  }

  for (const trial of report.trials) {
    if (!ALLOWED_SCENARIO_IDS.has(trial.scenarioId)) {
      errors.push(`Unsupported scenarioId '${trial.scenarioId}'.`);
    }
    if (seenTrialIds.has(trial.trialId)) {
      errors.push(`Duplicate trialId '${trial.trialId}'.`);
    }
    seenTrialIds.add(trial.trialId);

    if (!Number.isFinite(trial.elapsedMs) || trial.elapsedMs < 0) {
      errors.push(`Invalid elapsedMs on trial '${trial.trialId}'.`);
    }
    if (trial.interactionCount !== trial.interactionTrace.length) {
      errors.push(
        `Trial '${trial.trialId}' interactionCount (${trial.interactionCount}) != interactionTrace.length (${trial.interactionTrace.length}).`,
      );
    }
    if (Object.keys(trial.correctnessEvidence).length === 0) {
      errors.push(`Trial '${trial.trialId}' is missing correctnessEvidence.`);
    }
    if (trial.passed && !trial.appBenchmarkOraclePassed) {
      errors.push(
        `Trial '${trial.trialId}' marked passed=true while appBenchmarkOraclePassed=false.`,
      );
    }
    if (trial.method === "INTENT" && trial.passed && !trial.appInternalVerified) {
      errors.push(
        `Intent trial '${trial.trialId}' marked passed=true while appInternalVerified=false.`,
      );
    }
  }

  const expectedTotalTrials = report.scenarios.reduce(
    (acc, s) => acc + s.manualTrialsAttempted + s.intentTrialsAttempted,
    0,
  );
  if (expectedTotalTrials !== report.trials.length) {
    errors.push(
      `Total attempted trials across scenarios (${expectedTotalTrials}) != trials.length (${report.trials.length}).`,
    );
  }

  for (const summary of report.scenarios) {
    if (!ALLOWED_SCENARIO_IDS.has(summary.scenarioId)) {
      errors.push(`Unsupported scenario summary '${summary.scenarioId}'.`);
    }
    const manualAll = report.trials.filter(
      (t) => t.scenarioId === summary.scenarioId && t.method === "MANUAL",
    );
    const intentAll = report.trials.filter(
      (t) => t.scenarioId === summary.scenarioId && t.method === "INTENT",
    );
    if (manualAll.length === 0 || intentAll.length === 0) {
      errors.push(`Scenario '${summary.scenarioId}' missing MANUAL or INTENT trials.`);
      continue;
    }
    if (
      manualAll.length !== summary.manualTrialsAttempted ||
      intentAll.length !== summary.intentTrialsAttempted
    ) {
      errors.push(`Scenario '${summary.scenarioId}' trial count mismatch.`);
    }

    const manualOk = manualAll.filter((t) => t.passed);
    const intentOk = intentAll.filter((t) => t.passed);
    if (
      manualOk.length !== summary.manualSuccessCount ||
      intentOk.length !== summary.intentSuccessCount
    ) {
      errors.push(`Scenario '${summary.scenarioId}' success count mismatch.`);
    }

    const manualPassRate = manualOk.length / manualAll.length;
    const intentPassRate = intentOk.length / intentAll.length;
    if (
      !approxEqual(manualPassRate, summary.manualPassRate) ||
      !approxEqual(intentPassRate, summary.intentPassRate)
    ) {
      errors.push(`Scenario '${summary.scenarioId}' pass rate mismatch.`);
    }

    if (summary.comparable && manualOk.length > 0 && intentOk.length > 0) {
      const mTimes = manualOk.map((t) => t.elapsedMs);
      const iTimes = intentOk.map((t) => t.elapsedMs);
      const mMedian = median(mTimes);
      const iMedian = median(iTimes);
      const mInt = median(manualOk.map((t) => t.interactionCount));
      const iInt = median(intentOk.map((t) => t.interactionCount));
      const intRed = mInt > 0 ? ((mInt - iInt) / mInt) * 100 : 0;
      const timeRed = mMedian > 0 ? ((mMedian - iMedian) / mMedian) * 100 : 0;
      const speedup = iMedian > 0 ? mMedian / iMedian : 0;

      if (!approxEqual(mMedian, summary.manualMedianMs, 0.05)) {
        errors.push(`Scenario '${summary.scenarioId}' manualMedianMs mismatch.`);
      }
      if (!approxEqual(iMedian, summary.intentMedianMs, 0.05)) {
        errors.push(`Scenario '${summary.scenarioId}' intentMedianMs mismatch.`);
      }
      if (!approxEqual(mInt, summary.manualMedianInteractions, 0.05)) {
        errors.push(`Scenario '${summary.scenarioId}' manualMedianInteractions mismatch.`);
      }
      if (!approxEqual(iInt, summary.intentMedianInteractions, 0.05)) {
        errors.push(`Scenario '${summary.scenarioId}' intentMedianInteractions mismatch.`);
      }
      if (!approxEqual(intRed, summary.interactionReductionPct, 0.05)) {
        errors.push(`Scenario '${summary.scenarioId}' interactionReductionPct mismatch.`);
      }
      if (!approxEqual(timeRed, summary.timeReductionPct, 0.05)) {
        errors.push(`Scenario '${summary.scenarioId}' timeReductionPct mismatch.`);
      }
      if (!approxEqual(speedup, summary.speedupFactor, 0.01)) {
        errors.push(`Scenario '${summary.scenarioId}' speedupFactor mismatch.`);
      }
    }
  }

  if (csvText !== undefined) {
    const lines = csvText.trim().split(/\r?\n/);
    const dataLines = lines.slice(1).filter((l) => l.trim().length > 0);
    if (dataLines.length !== report.trials.length) {
      errors.push(
        `CSV row count (${dataLines.length}) does not match JSON trials (${report.trials.length}).`,
      );
    } else {
      const byId = new Map<string, BenchmarkTrialDto>(report.trials.map((t) => [t.trialId, t]));
      for (const line of dataLines) {
        const cols = line.split(",");
        const trialId = cols[0] ?? "";
        const scenarioId = cols[1] ?? "";
        const method = cols[3] ?? "";
        const trialNum = Number(cols[4]);
        const elapsedMs = Number(cols[5]);
        const interactionCount = Number(cols[6]);
        const passed = cols[8] === "true";
        const match = byId.get(trialId);
        if (!match) {
          errors.push(`CSV references unknown trialId '${trialId}'.`);
          continue;
        }
        if (
          match.scenarioId !== scenarioId ||
          match.method !== method ||
          match.trialNumber !== trialNum ||
          !approxEqual(match.elapsedMs, elapsedMs, 0.05) ||
          match.interactionCount !== interactionCount ||
          match.passed !== passed
        ) {
          errors.push(`CSV row mismatch for trialId '${trialId}'.`);
        }
      }
    }
  }

  return errors.length === 0 ? { valid: true, report } : { valid: false, errors };
}
