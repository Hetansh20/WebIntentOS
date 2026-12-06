import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { BenchmarkReportDto, BenchmarkTrialDto } from "@intentflow/shared";
import { benchmarkValuesEqual } from "../src/modules/benchmarks/benchmark-equality.js";
import {
  BENCHMARK_FIXTURE_IDENTITY,
  BENCHMARK_REFERENCE_CLOCK_ISO,
  EXPECTED_FAILED_PAYMENT_BREAKDOWN,
  EXPECTED_FAILED_PAYMENT_REFS,
  EXPECTED_FAILED_PAYMENT_ROWS,
  EXPECTED_FAILED_PAYMENT_TOTAL_PAISE,
} from "../src/modules/benchmarks/benchmark-canonical-fixture.js";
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
  const actorUserId = "benchmark-actor";
  const objective = `Objective for ${scenarioId}`;
  const workflowId = method === "INTENT" ? `${scenarioId}-workflow-${trialNumber}` : null;
  const purchaseItems = Array.from({ length: 12 }, (_, index) => {
    const orderQuantity = index === 11 ? 50 : 46;
    const supplierIndex = (index % 9) + 1;
    return {
      supplierId: `supplier-${supplierIndex}`,
      supplierCode: `SUP-${String(supplierIndex).padStart(2, "0")}`,
      sku: `SKU-${String(index + 1).padStart(2, "0")}`,
      availableStock: 50 - orderQuantity,
      targetStock: 50,
      orderQuantity,
    };
  }).sort((a, b) => a.supplierCode.localeCompare(b.supplierCode) || a.sku.localeCompare(b.sku));
  const priceChanges = [
    { sku: "SKU-SKN-001", beforePaise: 149_900, afterPaise: 164_890 },
    { sku: "SKU-SKN-002", beforePaise: 125_000, afterPaise: 137_500 },
    { sku: "SKU-SKN-003", beforePaise: 210_000, afterPaise: 231_000 },
    { sku: "SKU-SKN-004", beforePaise: 240_000, afterPaise: 264_000 },
    { sku: "SKU-SKN-005", beforePaise: 180_000, afterPaise: 198_000 },
    { sku: "SKU-SKN-006", beforePaise: 320_000, afterPaise: 352_000 },
  ];
  const topProducts = Array.from({ length: 5 }, (_, index) => ({
    rank: index + 1,
    productId: `product-${index + 1}`,
    sku: `SKU-${index + 1}`,
    name: `Product ${index + 1}`,
    categorySlug: "skincare",
    categoryName: "Skincare",
    unitsSold: 20 - index,
    orderCount: 10 - index,
    revenueInr: `${500 - index}.00`,
  }));
  const oracle = (() => {
    if (scenarioId === "scenario-01") {
      const checksum = "a".repeat(64);
      return {
        kind: "FAILED_PAYMENTS",
        objective,
        actorUserId,
        workflowId,
        windowStart: "2026-11-25T12:00:00.000Z",
        windowEnd: "2026-12-02T12:00:00.000Z",
        analysisWindowStart: "2026-11-25T12:00:00.000Z",
        analysisWindowEnd: "2026-12-02T12:00:00.000Z",
        reportWindowStart: "2026-11-25T12:00:00.000Z",
        reportWindowEnd: "2026-12-02T12:00:00.000Z",
        amountOperator: "GT",
        thresholdAmountInr: 5000,
        expectedPaymentRefs: EXPECTED_FAILED_PAYMENT_REFS,
        databasePaymentRefs: EXPECTED_FAILED_PAYMENT_REFS,
        analysisPaymentRefs: EXPECTED_FAILED_PAYMENT_REFS,
        csvPaymentRefs: EXPECTED_FAILED_PAYMENT_REFS,
        expectedPaymentRows: EXPECTED_FAILED_PAYMENT_ROWS,
        databasePaymentRows: EXPECTED_FAILED_PAYMENT_ROWS,
        csvPaymentRows: EXPECTED_FAILED_PAYMENT_ROWS,
        expectedTotalPaise: EXPECTED_FAILED_PAYMENT_TOTAL_PAISE,
        databaseTotalPaise: EXPECTED_FAILED_PAYMENT_TOTAL_PAISE,
        analysisTotalPaise: EXPECTED_FAILED_PAYMENT_TOTAL_PAISE,
        csvTotalPaise: EXPECTED_FAILED_PAYMENT_TOTAL_PAISE,
        expectedBreakdown: EXPECTED_FAILED_PAYMENT_BREAKDOWN,
        databaseBreakdown: EXPECTED_FAILED_PAYMENT_BREAKDOWN,
        analysisBreakdown: EXPECTED_FAILED_PAYMENT_BREAKDOWN,
        csvBreakdown: EXPECTED_FAILED_PAYMENT_BREAKDOWN,
        reportId: "report-id",
        reportOwnerUserId: actorUserId,
        reportType: "FAILED_PAYMENTS",
        reportWorkflowId: workflowId,
        reportRowCount: 8,
        reportFilters: {
          from: "2026-11-25T12:00:00.000Z",
          to: "2026-12-02T12:00:00.000Z",
          amountOperator: "GT",
          thresholdAmountInr: 5000,
        },
        downloadedSha256: checksum,
        persistedSha256: checksum,
        reportChecksumSha256: checksum,
      };
    }

    if (scenarioId === "scenario-02") {
      const inventory = [{ sku: "SKU-01", quantityOnHand: 5, reservedQuantity: 0, version: 1 }];
      return {
        kind: "PURCHASE_ORDER_REPLENISHMENT",
        objective,
        actorUserId,
        workflowId,
        threshold: 10,
        targetStock: 50,
        expectedItems: purchaseItems,
        actualItems: purchaseItems,
        purchaseOrderIds: Array.from({ length: 9 }, (_, index) => `po-${index + 1}`),
        orderCount: 9,
        itemCount: 12,
        totalUnits: 556,
        allDraft: true,
        approvalConfirmed: true,
        inventoryBefore: inventory,
        inventoryAfter: inventory,
        inventoryUnchanged: true,
      };
    }
    if (scenarioId === "scenario-03") {
      return {
        kind: "PREMIUM_SKINCARE_PRICE_UPDATE",
        objective,
        actorUserId,
        workflowId,
        categorySlug: "skincare",
        premiumOnly: true,
        percentageIncrease: 10,
        expectedChanges: priceChanges,
        actualChanges: priceChanges,
        changedSkus: priceChanges.map((item) => item.sku),
        unselectedProductsUnchanged: true,
        approvalConfirmed: true,
      };
    }
    const periodA = {
      from: "2026-09-30T18:30:00.000Z",
      to: "2026-10-31T18:30:00.000Z",
      qualifyingOrderCount: 20,
      unitsSold: 40,
      netRevenueInr: "1000.00",
      averageOrderValueInr: "50.00",
      revenuePaise: 100_000,
      topProducts: [],
    };
    const periodB = {
      from: "2026-10-31T18:30:00.000Z",
      to: "2026-11-30T18:30:00.000Z",
      qualifyingOrderCount: 30,
      unitsSold: 60,
      netRevenueInr: "2000.00",
      averageOrderValueInr: "66.67",
      revenuePaise: 200_000,
      topProducts,
    };
    const delta = {
      absoluteRevenueDifferenceInr: "+1000.00",
      percentageChange: 100,
      percentageChangeAvailable: true,
      orderCountDifference: 10,
      unitsSoldDifference: 20,
    };
    return {
      kind: "SALES_PERIOD_COMPARISON",
      objective,
      actorUserId,
      workflowId,
      periodA,
      periodB,
      expectedDelta: delta,
      expectedTopProducts: topProducts,
      actualPeriodA: {
        ...periodA,
        label: method === "MANUAL" ? "Oct 2026" : "Period A",
      },
      actualPeriodB: {
        ...periodB,
        label: method === "MANUAL" ? "Nov 2026" : "Period B",
      },
      actualDelta: delta,
      actualTopProducts: topProducts,
      rankingMetric: "NET_REVENUE_DESC_UNITS_DESC_SKU_ASC",
    };
  })();

  return {
    trialId: `${scenarioId}:${method}:${trialNumber}`,
    scenarioId,
    scenarioName: `Scenario ${scenarioId}`,
    method,
    trialNumber,
    executionOrder:
      (Number(scenarioId.slice(-2)) - 1) * 6 +
      (method === "MANUAL" ? trialNumber * 2 - 1 : trialNumber * 2),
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
    correctnessEvidence: {
      oracle,
      ...(method === "INTENT"
        ? {
            workflowId,
            providerInvocationId: `${scenarioId}-provider-${trialNumber}`,
            providerObjective: objective,
            providerId: "fake-benchmark-runner",
            modelId: "fake-gemini-2.5-flash",
            workflowStatus: "COMPLETED",
            verificationStatus: "PASSED",
            verificationRunStatus: "PASSED",
            allMandatoryGoalsSatisfied: true,
            requiredGoals: ["goal"],
            verifiedGoals: ["goal"],
          }
        : {}),
    },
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
    sourceCommit: "a".repeat(40),
    sourcePatchSha256: "b".repeat(64),
    fixtureIdentity: BENCHMARK_FIXTURE_IDENTITY,
    referenceClockIso: BENCHMARK_REFERENCE_CLOCK_ISO,
    supersededNotice: "Regenerated under IF-092..IF-096.",
    environment: {
      browser: "Microsoft Edge (Playwright headless)",
      database: "PostgreSQL 16 (intentflow_test)",
      providerMode: "Deterministic Replay Provider (5ms fixed latency)",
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

describe("benchmarkValuesEqual", () => {
  it("compares JSON objects independent of property insertion order", () => {
    expect(benchmarkValuesEqual({ first: 1, second: 2 }, { second: 2, first: 1 })).toBe(true);
  });

  it("preserves array order when comparing ranked benchmark results", () => {
    expect(benchmarkValuesEqual([{ rank: 1 }, { rank: 2 }], [{ rank: 2 }, { rank: 1 }])).toBe(
      false,
    );
  });
});

describe("IF-095 & IF-096 Semantic Benchmark Verifier & Production Packaging", () => {
  it("accepts a semantically valid report and matching CSV", () => {
    const report = structuredClone(makeValidReport());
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

  it("rejects a duplicated CSV trial row that hides a missing JSON trial", () => {
    const report = makeValidReport();
    const header =
      "trialId,scenarioId,scenarioName,method,trialNumber,elapsedMs,interactionCount,navigationCount,passed,verified,recordedAt";
    const rows = report.trials.map((trial) =>
      [
        trial.trialId,
        trial.scenarioId,
        trial.scenarioName,
        trial.method,
        trial.trialNumber,
        trial.elapsedMs,
        trial.interactionCount,
        trial.navigationCount,
        trial.passed,
        trial.verified,
        trial.recordedAt,
      ].join(","),
    );
    rows[rows.length - 1] = rows[0]!;

    expect(validateBenchmarkReportSemantic(report, [header, ...rows].join("\r\n")).valid).toBe(
      false,
    );
  });

  it("parses RFC-4180 scenario names containing commas and embedded newlines", () => {
    const report = makeValidReport();
    report.trials[0]!.scenarioName = 'Scenario, "quoted"\ncontinued';
    const header =
      "trialId,scenarioId,scenarioName,method,trialNumber,elapsedMs,interactionCount,navigationCount,passed,verified,recordedAt";
    const rows = report.trials.map((trial) =>
      [
        trial.trialId,
        trial.scenarioId,
        `"${trial.scenarioName.replace(/"/g, '""')}"`,
        trial.method,
        trial.trialNumber,
        trial.elapsedMs,
        trial.interactionCount,
        trial.navigationCount,
        trial.passed,
        trial.verified,
        trial.recordedAt,
      ].join(","),
    );

    expect(validateBenchmarkReportSemantic(report, [header, ...rows].join("\r\n")).valid).toBe(
      true,
    );
  });

  it("requires exactly three distinct trial numbers for every scenario and method", () => {
    const report = makeValidReport();
    const duplicateTrial = structuredClone(report.trials[0]!);
    duplicateTrial.trialId = "scenario-01:MANUAL:4";
    duplicateTrial.trialNumber = 4;
    report.trials.push(duplicateTrial);
    report.scenarios[0]!.manualTrialsAttempted = 4;
    report.scenarios[0]!.manualSuccessCount = 4;
    report.scenarios[0]!.manualPassRate = 1;

    expect(validateBenchmarkReportSemantic(report).valid).toBe(false);
  });

  it("rejects passing trials with mismatched scenario-specific correctness evidence", () => {
    const paymentMismatch = makeValidReport();
    const paymentOracle = paymentMismatch.trials[0]!.correctnessEvidence.oracle as Record<
      string,
      unknown
    >;
    paymentOracle.csvPaymentRefs = ["PAY-2026-0391"];
    expect(validateBenchmarkReportSemantic(paymentMismatch).valid).toBe(false);

    const purchaseMismatch = makeValidReport();
    const purchaseOracle = purchaseMismatch.trials.find(
      (trial) => trial.scenarioId === "scenario-02",
    )!.correctnessEvidence.oracle as Record<string, unknown>;
    purchaseOracle.inventoryUnchanged = false;
    expect(validateBenchmarkReportSemantic(purchaseMismatch).valid).toBe(false);

    const salesMismatch = makeValidReport();
    const salesOracle = salesMismatch.trials.find((trial) => trial.scenarioId === "scenario-04")!
      .correctnessEvidence.oracle as Record<string, unknown>;
    salesOracle.rankingMetric = "REVENUE_ASC";
    expect(validateBenchmarkReportSemantic(salesMismatch).valid).toBe(false);
  });

  it("rejects payment CSV row substitutions that preserve the reference set and aggregates", () => {
    const report = structuredClone(makeValidReport());
    const oracle = report.trials[0]!.correctnessEvidence.oracle as Record<string, unknown>;
    const rows = oracle.csvPaymentRows as Array<{
      paymentRef: string;
      amountPaise: number;
      failureCode: string;
    }>;
    [rows[0]!.amountPaise, rows[5]!.amountPaise] = [rows[5]!.amountPaise, rows[0]!.amountPaise];

    expect(validateBenchmarkReportSemantic(report).valid).toBe(false);
  });

  it("rejects incompatible benchmark fixture, reference clock, and source provenance", () => {
    const invalidReports = [
      { fixtureIdentity: "another-fixture" },
      { referenceClockIso: "2026-12-03T12:00:00.000Z" },
      { sourceCommit: "not-a-commit-sha" },
      { sourcePatchSha256: "invalid-patch-fingerprint" },
    ];

    for (const change of invalidReports) {
      const report = { ...makeValidReport(), ...change };
      expect(validateBenchmarkReportSemantic(report).valid).toBe(false);
    }
  });

  it("accepts sales API labels and property-order-independent JSON evidence", () => {
    const report = makeValidReport();
    const salesTrials = report.trials.filter((trial) => trial.scenarioId === "scenario-04");

    for (const trial of salesTrials) {
      const oracle = trial.correctnessEvidence.oracle as Record<string, unknown>;
      const actualPeriodA = oracle.actualPeriodA as Record<string, unknown>;
      const actualPeriodB = oracle.actualPeriodB as Record<string, unknown>;
      actualPeriodA.label = trial.method === "MANUAL" ? "Oct 2026" : "Period A";
      actualPeriodB.label = trial.method === "MANUAL" ? "Nov 2026" : "Period B";

      const expectedDelta = oracle.expectedDelta as Record<string, unknown>;
      oracle.actualDelta = Object.fromEntries(Object.entries(expectedDelta).reverse());

      const expectedTopProducts = oracle.expectedTopProducts as Record<string, unknown>[];
      oracle.actualTopProducts = expectedTopProducts.map((product) =>
        Object.fromEntries(Object.entries(product).reverse()),
      );
    }

    expect(validateBenchmarkReportSemantic(report).valid).toBe(true);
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
