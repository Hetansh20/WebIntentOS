import {
  benchmarkReportSchema,
  type BenchmarkReportDto,
  type BenchmarkTrialDto,
} from "@intentflow/shared";
import { parseCsvRecords } from "../../business/csv.js";
import { benchmarkValuesEqual } from "./benchmark-equality.js";
import {
  BENCHMARK_FIXTURE_IDENTITY,
  BENCHMARK_REFERENCE_CLOCK_ISO,
  EXPECTED_FAILED_PAYMENT_BREAKDOWN,
  EXPECTED_FAILED_PAYMENT_REFS,
  EXPECTED_FAILED_PAYMENT_ROWS,
  EXPECTED_FAILED_PAYMENT_TOTAL_PAISE,
} from "./benchmark-canonical-fixture.js";

const ALLOWED_SCENARIO_IDS = new Set(["scenario-01", "scenario-02", "scenario-03", "scenario-04"]);
const BENCHMARK_CSV_COLUMNS = [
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
] as const;
const EXPECTED_PRICE_CHANGES = [
  { sku: "SKU-SKN-001", beforePaise: 149_900, afterPaise: 164_890 },
  { sku: "SKU-SKN-002", beforePaise: 125_000, afterPaise: 137_500 },
  { sku: "SKU-SKN-003", beforePaise: 210_000, afterPaise: 231_000 },
  { sku: "SKU-SKN-004", beforePaise: 240_000, afterPaise: 264_000 },
  { sku: "SKU-SKN-005", beforePaise: 180_000, afterPaise: 198_000 },
  { sku: "SKU-SKN-006", beforePaise: 320_000, afterPaise: 352_000 },
];

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function sameJson(left: unknown, right: unknown): boolean {
  return benchmarkValuesEqual(left, right);
}

function stringArray(value: unknown): string[] | null {
  return Array.isArray(value) && value.every((item) => typeof item === "string") ? value : null;
}

function parsePaise(value: unknown): bigint | null {
  if (typeof value !== "string") return null;
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(value);
  if (!match) return null;
  return BigInt(match[1]!) * 100n + BigInt((match[2] ?? "").padEnd(2, "0"));
}

function validateScenarioCorrectnessEvidence(trial: BenchmarkTrialDto, errors: string[]): void {
  if (!trial.passed) {
    if (trial.appBenchmarkOraclePassed || !trial.failureReason) {
      errors.push(
        `Failed trial '${trial.trialId}' must include a failureReason and must not claim its correctness oracle passed.`,
      );
    }
    return;
  }

  const evidence = trial.correctnessEvidence;
  const oracle = asRecord(evidence.oracle);
  const expectedKinds: Record<string, string> = {
    "scenario-01": "FAILED_PAYMENTS",
    "scenario-02": "PURCHASE_ORDER_REPLENISHMENT",
    "scenario-03": "PREMIUM_SKINCARE_PRICE_UPDATE",
    "scenario-04": "SALES_PERIOD_COMPARISON",
  };
  if (
    !oracle ||
    oracle.kind !== expectedKinds[trial.scenarioId] ||
    typeof oracle.objective !== "string" ||
    oracle.objective.trim().length === 0 ||
    typeof oracle.actorUserId !== "string" ||
    oracle.actorUserId.trim().length === 0
  ) {
    errors.push(`Passing trial '${trial.trialId}' is missing its typed scenario oracle evidence.`);
    return;
  }

  if (trial.method === "INTENT") {
    const requiredGoals = stringArray(evidence.requiredGoals);
    const verifiedGoals = stringArray(evidence.verifiedGoals);
    if (
      typeof evidence.workflowId !== "string" ||
      evidence.workflowId !== oracle.workflowId ||
      typeof evidence.providerInvocationId !== "string" ||
      evidence.providerInvocationId.trim().length === 0 ||
      evidence.providerObjective !== oracle.objective ||
      typeof evidence.providerId !== "string" ||
      evidence.providerId.trim().length === 0 ||
      typeof evidence.modelId !== "string" ||
      evidence.modelId.trim().length === 0 ||
      evidence.workflowStatus !== "COMPLETED" ||
      evidence.verificationStatus !== "PASSED" ||
      evidence.verificationRunStatus !== "PASSED" ||
      evidence.allMandatoryGoalsSatisfied !== true ||
      !requiredGoals ||
      requiredGoals.length === 0 ||
      !verifiedGoals ||
      !sameJson([...requiredGoals].sort(), [...verifiedGoals].sort()) ||
      !trial.appInternalVerified
    ) {
      errors.push(
        `Passing intent trial '${trial.trialId}' is missing actor-bound completed workflow verification evidence.`,
      );
    }
  } else if (oracle.workflowId !== null) {
    errors.push(`Manual trial '${trial.trialId}' must not claim a workflowId.`);
  }

  if (trial.scenarioId === "scenario-01") {
    const filters = asRecord(oracle.reportFilters);
    const checksumPattern = /^[a-f0-9]{64}$/;
    const shaValues = [
      oracle.downloadedSha256,
      oracle.persistedSha256,
      oracle.reportChecksumSha256,
    ];
    const paymentRefsValid = [
      oracle.expectedPaymentRefs,
      oracle.databasePaymentRefs,
      oracle.analysisPaymentRefs,
      oracle.csvPaymentRefs,
    ].every((value) => sameJson(value, EXPECTED_FAILED_PAYMENT_REFS));
    const breakdownValid = [
      oracle.expectedBreakdown,
      oracle.databaseBreakdown,
      oracle.analysisBreakdown,
      oracle.csvBreakdown,
    ].every((value) => sameJson(value, EXPECTED_FAILED_PAYMENT_BREAKDOWN));
    const paymentRowsValid = [
      oracle.expectedPaymentRows,
      oracle.databasePaymentRows,
      oracle.csvPaymentRows,
    ].every((value) => sameJson(value, EXPECTED_FAILED_PAYMENT_ROWS));
    if (
      oracle.windowStart !== "2026-11-25T12:00:00.000Z" ||
      oracle.windowEnd !== BENCHMARK_REFERENCE_CLOCK_ISO ||
      oracle.analysisWindowStart !== oracle.windowStart ||
      oracle.analysisWindowEnd !== oracle.windowEnd ||
      oracle.reportWindowStart !== oracle.windowStart ||
      oracle.reportWindowEnd !== oracle.windowEnd ||
      oracle.amountOperator !== "GT" ||
      oracle.thresholdAmountInr !== 5000 ||
      !paymentRefsValid ||
      oracle.expectedTotalPaise !== EXPECTED_FAILED_PAYMENT_TOTAL_PAISE ||
      oracle.databaseTotalPaise !== EXPECTED_FAILED_PAYMENT_TOTAL_PAISE ||
      oracle.analysisTotalPaise !== EXPECTED_FAILED_PAYMENT_TOTAL_PAISE ||
      oracle.csvTotalPaise !== EXPECTED_FAILED_PAYMENT_TOTAL_PAISE ||
      !breakdownValid ||
      !paymentRowsValid ||
      typeof oracle.reportId !== "string" ||
      oracle.reportOwnerUserId !== oracle.actorUserId ||
      oracle.reportType !== "FAILED_PAYMENTS" ||
      oracle.reportWorkflowId !== oracle.workflowId ||
      oracle.reportRowCount !== 8 ||
      filters?.amountOperator !== "GT" ||
      Number(filters?.thresholdAmountInr) !== 5000 ||
      !shaValues.every((value) => typeof value === "string" && checksumPattern.test(value)) ||
      new Set(shaValues).size !== 1
    ) {
      errors.push(
        `Payment trial '${trial.trialId}' evidence does not prove the exact seven-day result.`,
      );
    }
  } else if (trial.scenarioId === "scenario-02") {
    const expectedItems = oracle.expectedItems;
    const actualItems = oracle.actualItems;
    const purchaseOrderIds = stringArray(oracle.purchaseOrderIds);
    const inventoryBefore = oracle.inventoryBefore;
    const inventoryAfter = oracle.inventoryAfter;
    const actualRows = Array.isArray(actualItems) ? actualItems.map((item) => asRecord(item)) : [];
    const itemMathValid =
      actualRows.length === 12 &&
      actualRows.every(
        (item) =>
          item !== null &&
          typeof item.supplierId === "string" &&
          typeof item.supplierCode === "string" &&
          typeof item.sku === "string" &&
          typeof item.availableStock === "number" &&
          typeof item.targetStock === "number" &&
          item.targetStock === 50 &&
          item.availableStock < 10 &&
          item.orderQuantity === item.targetStock - item.availableStock,
      );
    const supplierCount = new Set(
      actualRows.map((item) => item?.supplierId).filter((value) => typeof value === "string"),
    ).size;
    const units = actualRows.reduce(
      (sum, item) => sum + (typeof item?.orderQuantity === "number" ? item.orderQuantity : 0),
      0,
    );
    if (
      oracle.threshold !== 10 ||
      oracle.targetStock !== 50 ||
      !Array.isArray(expectedItems) ||
      !sameJson(expectedItems, actualItems) ||
      !itemMathValid ||
      supplierCount !== 9 ||
      units !== 556 ||
      !purchaseOrderIds ||
      purchaseOrderIds.length !== 9 ||
      new Set(purchaseOrderIds).size !== 9 ||
      oracle.orderCount !== 9 ||
      oracle.itemCount !== 12 ||
      oracle.totalUnits !== 556 ||
      oracle.allDraft !== true ||
      oracle.approvalConfirmed !== true ||
      !Array.isArray(inventoryBefore) ||
      inventoryBefore.length === 0 ||
      !sameJson(inventoryBefore, inventoryAfter) ||
      oracle.inventoryUnchanged !== true
    ) {
      errors.push(
        `Purchase-order trial '${trial.trialId}' evidence does not prove exact supplier/item quantities and unchanged inventory.`,
      );
    }
  } else if (trial.scenarioId === "scenario-03") {
    const changedSkus = EXPECTED_PRICE_CHANGES.map((change) => change.sku);
    if (
      oracle.categorySlug !== "skincare" ||
      oracle.premiumOnly !== true ||
      oracle.percentageIncrease !== 10 ||
      !sameJson(oracle.expectedChanges, EXPECTED_PRICE_CHANGES) ||
      !sameJson(oracle.actualChanges, EXPECTED_PRICE_CHANGES) ||
      !sameJson(oracle.changedSkus, changedSkus) ||
      oracle.unselectedProductsUnchanged !== true ||
      oracle.approvalConfirmed !== true
    ) {
      errors.push(
        `Price-update trial '${trial.trialId}' evidence does not prove the exact approved SKU changes.`,
      );
    }
  } else if (trial.scenarioId === "scenario-04") {
    const periodA = asRecord(oracle.periodA);
    const periodB = asRecord(oracle.periodB);
    const actualPeriodA = asRecord(oracle.actualPeriodA);
    const actualPeriodB = asRecord(oracle.actualPeriodB);
    const expectedTopProducts = oracle.expectedTopProducts;
    const actualTopProducts = oracle.actualTopProducts;
    const actualTopRows = Array.isArray(actualTopProducts)
      ? actualTopProducts.map((item) => asRecord(item))
      : [];
    const expectedLabelA = trial.method === "MANUAL" ? "Oct 2026" : "Period A";
    const expectedLabelB = trial.method === "MANUAL" ? "Nov 2026" : "Period B";
    const rankValid =
      actualTopRows.length === 5 &&
      actualTopRows.every((item, index) => item?.rank === index + 1) &&
      actualTopRows.every((item, index) => {
        const next = actualTopRows[index + 1];
        if (!item || !next) return true;
        const revenue = parsePaise(item.revenueInr);
        const nextRevenue = parsePaise(next.revenueInr);
        if (
          revenue === null ||
          nextRevenue === null ||
          typeof item.unitsSold !== "number" ||
          typeof next.unitsSold !== "number" ||
          typeof item.sku !== "string" ||
          typeof next.sku !== "string"
        ) {
          return false;
        }
        return (
          revenue > nextRevenue ||
          (revenue === nextRevenue &&
            (item.unitsSold > next.unitsSold ||
              (item.unitsSold === next.unitsSold && item.sku.localeCompare(next.sku) <= 0)))
        );
      });
    if (
      periodA?.from !== "2026-09-30T18:30:00.000Z" ||
      periodA?.to !== "2026-10-31T18:30:00.000Z" ||
      periodB?.from !== "2026-10-31T18:30:00.000Z" ||
      periodB?.to !== "2026-11-30T18:30:00.000Z" ||
      !actualPeriodA ||
      !actualPeriodB ||
      actualPeriodA.label !== expectedLabelA ||
      actualPeriodB.label !== expectedLabelB ||
      ![
        "from",
        "to",
        "qualifyingOrderCount",
        "unitsSold",
        "netRevenueInr",
        "averageOrderValueInr",
      ].every(
        (key) => actualPeriodA[key] === periodA[key] && actualPeriodB[key] === periodB[key],
      ) ||
      !sameJson(oracle.expectedDelta, oracle.actualDelta) ||
      !Array.isArray(expectedTopProducts) ||
      expectedTopProducts.length !== 5 ||
      !sameJson(expectedTopProducts, actualTopProducts) ||
      !rankValid ||
      oracle.rankingMetric !== "NET_REVENUE_DESC_UNITS_DESC_SKU_ASC"
    ) {
      errors.push(
        `Sales trial '${trial.trialId}' evidence does not prove the exact comparison and ranked top-five result.`,
      );
    }
  }
}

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
  const seenExecutionOrders = new Set<number>();
  const seenProviderInvocationIds = new Set<string>();

  if (report.environment.trialsPerMethod !== 3) {
    errors.push(`trialsPerMethod must be exactly 3, got ${report.environment.trialsPerMethod}`);
  }
  if (report.fixtureIdentity !== BENCHMARK_FIXTURE_IDENTITY || !report.applicationVersion) {
    errors.push("Benchmark fixture identity or application version is incompatible.");
  }
  if (report.referenceClockIso !== BENCHMARK_REFERENCE_CLOCK_ISO) {
    errors.push(`Benchmark reference clock must be '${BENCHMARK_REFERENCE_CLOCK_ISO}'.`);
  }
  if (!/^[a-f0-9]{40}$/.test(report.sourceCommit)) {
    errors.push("sourceCommit must be a full lowercase 40-character Git SHA.");
  }
  if (
    !report.environment.database.toLowerCase().includes("postgresql") ||
    !report.environment.database.toLowerCase().includes("intentflow_test")
  ) {
    errors.push("Benchmark database must identify the isolated intentflow_test database.");
  }
  if (
    report.environment.browser !== "Microsoft Edge (Playwright headless)" ||
    report.environment.providerMode !== "Deterministic Replay Provider (5ms fixed latency)"
  ) {
    errors.push("Benchmark browser or provider mode is incompatible with the canonical protocol.");
  }
  if (
    report.scenarios.length !== ALLOWED_SCENARIO_IDS.size ||
    new Set(report.scenarios.map((scenario) => scenario.scenarioId)).size !==
      ALLOWED_SCENARIO_IDS.size
  ) {
    errors.push("Report must contain each of the four supported scenarios exactly once.");
  }

  for (const trial of report.trials) {
    validateScenarioCorrectnessEvidence(trial, errors);
    if (trial.method === "INTENT") {
      const invocationId = trial.correctnessEvidence.providerInvocationId;
      if (typeof invocationId === "string") {
        if (seenProviderInvocationIds.has(invocationId)) {
          errors.push(`Duplicate provider invocation id '${invocationId}'.`);
        }
        seenProviderInvocationIds.add(invocationId);
      }
    }
    if (!ALLOWED_SCENARIO_IDS.has(trial.scenarioId)) {
      errors.push(`Unsupported scenarioId '${trial.scenarioId}'.`);
    }
    if (seenTrialIds.has(trial.trialId)) {
      errors.push(`Duplicate trialId '${trial.trialId}'.`);
    }
    seenTrialIds.add(trial.trialId);
    if (seenExecutionOrders.has(trial.executionOrder)) {
      errors.push(`Duplicate executionOrder '${trial.executionOrder}'.`);
    }
    seenExecutionOrders.add(trial.executionOrder);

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
  if (
    report.trials.length !== 24 ||
    [...seenExecutionOrders].sort((a, b) => a - b).some((order, index) => order !== index + 1)
  ) {
    errors.push("Benchmark must contain 24 trials with unique executionOrder values 1 through 24.");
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
    const expectedTrialNumbers = [1, 2, 3];
    for (const [method, methodTrials] of [
      ["MANUAL", manualAll],
      ["INTENT", intentAll],
    ] as const) {
      const trialNumbers = methodTrials.map((trial) => trial.trialNumber).sort((a, b) => a - b);
      if (
        methodTrials.length !== 3 ||
        trialNumbers.some((trialNumber, index) => trialNumber !== expectedTrialNumbers[index])
      ) {
        errors.push(
          `Scenario '${summary.scenarioId}' must contain exactly trial numbers 1, 2, and 3 for ${method}.`,
        );
      }
    }
    if (
      manualAll.length !== summary.manualTrialsAttempted ||
      intentAll.length !== summary.intentTrialsAttempted ||
      summary.manualTrialsAttempted !== 3 ||
      summary.intentTrialsAttempted !== 3
    ) {
      errors.push(`Scenario '${summary.scenarioId}' trial count mismatch.`);
    }
    const scenarioOracles = [...manualAll, ...intentAll]
      .map((trial) => asRecord(trial.correctnessEvidence.oracle))
      .filter((oracle): oracle is Record<string, unknown> => oracle !== null);
    const scenarioActors = new Set(scenarioOracles.map((oracle) => oracle.actorUserId));
    const scenarioObjectives = new Set(scenarioOracles.map((oracle) => oracle.objective));
    if (
      scenarioOracles.length !== manualAll.length + intentAll.length ||
      scenarioActors.size > 1 ||
      scenarioObjectives.size > 1
    ) {
      errors.push(`Scenario '${summary.scenarioId}' trials do not share one actor and objective.`);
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

    const shouldBeComparable = manualOk.length === 3 && intentOk.length === 3;
    if (summary.comparable !== shouldBeComparable) {
      errors.push(
        `Scenario '${summary.scenarioId}' comparability must require all three trials to pass for both methods.`,
      );
    }

    if (summary.comparable) {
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
      if (
        !approxEqual(Math.min(...mTimes), summary.manualMinMs, 0.05) ||
        !approxEqual(Math.max(...mTimes), summary.manualMaxMs, 0.05)
      ) {
        errors.push(`Scenario '${summary.scenarioId}' manual timing range mismatch.`);
      }
      if (!approxEqual(iMedian, summary.intentMedianMs, 0.05)) {
        errors.push(`Scenario '${summary.scenarioId}' intentMedianMs mismatch.`);
      }
      if (
        !approxEqual(Math.min(...iTimes), summary.intentMinMs, 0.05) ||
        !approxEqual(Math.max(...iTimes), summary.intentMaxMs, 0.05)
      ) {
        errors.push(`Scenario '${summary.scenarioId}' intent timing range mismatch.`);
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
    } else if (
      summary.manualMedianMs !== 0 ||
      summary.manualMinMs !== 0 ||
      summary.manualMaxMs !== 0 ||
      summary.intentMedianMs !== 0 ||
      summary.intentMinMs !== 0 ||
      summary.intentMaxMs !== 0 ||
      summary.speedupFactor !== 0 ||
      summary.timeReductionPct !== 0 ||
      summary.manualMedianInteractions !== 0 ||
      summary.intentMedianInteractions !== 0 ||
      summary.interactionReductionPct !== 0
    ) {
      errors.push(
        `Scenario '${summary.scenarioId}' must report zero comparative metrics when it is non-comparable.`,
      );
    }
  }

  if (csvText !== undefined) {
    let records: string[][];
    try {
      records = parseCsvRecords(csvText);
    } catch (error) {
      errors.push(
        `CSV is not valid RFC-4180 data: ${error instanceof Error ? error.message : String(error)}`,
      );
      records = [];
    }
    const header = records[0] ?? [];
    if (
      header.length !== BENCHMARK_CSV_COLUMNS.length ||
      header.some((column, index) => column !== BENCHMARK_CSV_COLUMNS[index])
    ) {
      errors.push("CSV header does not match the benchmark trial schema.");
    }
    const dataRecords = records.slice(1);
    if (dataRecords.length !== report.trials.length) {
      errors.push(
        `CSV row count (${dataRecords.length}) does not match JSON trials (${report.trials.length}).`,
      );
    } else {
      const byId = new Map<string, BenchmarkTrialDto>(report.trials.map((t) => [t.trialId, t]));
      const csvIds = new Set<string>();
      for (const cols of dataRecords) {
        if (cols.length !== BENCHMARK_CSV_COLUMNS.length) {
          errors.push(
            `CSV row has ${cols.length} columns; expected ${BENCHMARK_CSV_COLUMNS.length}.`,
          );
          continue;
        }
        const trialId = cols[0] ?? "";
        if (csvIds.has(trialId)) {
          errors.push(`CSV contains duplicate trialId '${trialId}'.`);
        }
        csvIds.add(trialId);
        const scenarioId = cols[1] ?? "";
        const match = byId.get(trialId);
        if (!match) {
          errors.push(`CSV references unknown trialId '${trialId}'.`);
          continue;
        }
        if (
          match.scenarioId !== scenarioId ||
          match.scenarioName !== cols[2] ||
          match.method !== cols[3] ||
          match.trialNumber !== Number(cols[4]) ||
          !approxEqual(match.elapsedMs, Number(cols[5]), 0.05) ||
          match.interactionCount !== Number(cols[6]) ||
          match.navigationCount !== Number(cols[7]) ||
          String(match.passed) !== cols[8] ||
          String(match.verified) !== cols[9] ||
          match.recordedAt !== cols[10]
        ) {
          errors.push(`CSV row mismatch for trialId '${trialId}'.`);
        }
      }
      if (csvIds.size !== byId.size || [...byId.keys()].some((trialId) => !csvIds.has(trialId))) {
        errors.push("CSV trial identity set does not exactly match JSON trials.");
      }
    }
  }

  return errors.length === 0 ? { valid: true, report } : { valid: false, errors };
}
