import { describe, expect, it, vi } from "vitest";
import { GenerateContentResponse, FinishReason } from "@google/genai";
import { parseCsvRecords, serializeToCsv } from "../src/business/csv.js";
import { parseAiEnv } from "../src/config/env.js";
import {
  normalizeDateRangeWithClock,
  normalizeInrMoneyExpression,
  normalizePercentageValue,
} from "../src/engines/intent/intent.normalizer.js";
import { GeminiIntentProvider } from "../src/engines/intent/providers/gemini.provider.js";
import { createIntentProviderFromEnv } from "../src/engines/intent/providers/provider.factory.js";
import { mapObjectiveToCandidateActions } from "../src/engines/intent/intent-policy.js";
import {
  loadEvaluationCases,
  verifyPersistedInterpretation,
} from "../src/engines/intent/evaluation.js";
import {
  captureReferenceInstant,
  FixedReferenceClock,
} from "../src/engines/intent/reference-clock.js";

describe("Phase 07 Intent Provider, Normalizers, IF-024 CSV & IF-025 Reference Clock Suite", () => {
  it("handles AI_ENABLED=false and missing credentials fail-closed", async () => {
    const disabledCfg = parseAiEnv({ AI_ENABLED: "false" });
    const disabledProvider = createIntentProviderFromEnv(disabledCfg);
    await expect(
      disabledProvider.interpret(
        { systemInstruction: "sys", userObjective: "test", responseJsonSchema: {} },
        { timeoutMs: 5000, maxOutputTokens: 512, maxRetries: 0 },
      ),
    ).rejects.toThrow(/AI_ENABLED=false/i);

    expect(() => parseAiEnv({ AI_ENABLED: "true", GEMINI_API_KEY: "" })).toThrow(/GEMINI_API_KEY/i);
    expect(() => new GeminiIntentProvider({ apiKey: "  ", modelId: "gemini-2.5-flash" })).toThrow(
      /not configured/i,
    );
  });

  it("normalizes INR monetary shorthand, strict operators, and rejects non-INR currencies", () => {
    expect(normalizeInrMoneyExpression("₹5,000")).toMatchObject({ ok: true, inrString: "5000.00" });
    expect(normalizeInrMoneyExpression("Rs 5000")).toMatchObject({
      ok: true,
      inrString: "5000.00",
    });
    expect(normalizeInrMoneyExpression("5k")).toMatchObject({ ok: true, inrString: "5000.00" });
    expect(normalizeInrMoneyExpression("1 lakh")).toMatchObject({
      ok: true,
      inrString: "100000.00",
    });
    expect(normalizeInrMoneyExpression("1.5 lakh")).toMatchObject({
      ok: true,
      inrString: "150000.00",
    });
    expect(normalizeInrMoneyExpression("2 crore")).toMatchObject({
      ok: true,
      inrString: "20000000.00",
    });

    expect(normalizeInrMoneyExpression("$500", "USD")).toMatchObject({ ok: false });
    expect(normalizeInrMoneyExpression("-100")).toMatchObject({ ok: false });
    expect(normalizeInrMoneyExpression("10.123")).toMatchObject({ ok: false });
  });

  it("normalizes percentages within (0, 95] and rejects out-of-range values", () => {
    expect(normalizePercentageValue("10%")).toBe(10);
    expect(normalizePercentageValue("5")).toBe(5);
    expect(() => normalizePercentageValue("0%")).toThrow();
    expect(() => normalizePercentageValue("-5%")).toThrow();
    expect(() => normalizePercentageValue("150%")).toThrow();
  });

  it("IF-025: normalizes rolling, calendar, month-boundary & leap-year dates from ONE fixed reference clock", () => {
    const clock = new FixedReferenceClock("2026-12-02T12:00:00.000Z");
    const captured = captureReferenceInstant(clock);

    const last7 = normalizeDateRangeWithClock({ kind: "RELATIVE_DAYS", days: 7 }, captured.instant);
    expect(last7.ok).toBe(true);
    if (last7.ok) {
      expect(last7.interval.fromUtcIso).toBe("2026-11-25T12:00:00.000Z");
      expect(last7.interval.toExclusiveUtcIso).toBe("2026-12-02T12:00:00.000Z");
    }

    const oct = normalizeDateRangeWithClock(
      { kind: "YEAR_MONTH", year: 2026, month: 10 },
      captured.instant,
    );
    expect(oct.ok).toBe(true);
    if (oct.ok) {
      expect(oct.interval.fromUtcIso).toBe("2026-09-30T18:30:00.000Z");
      expect(oct.interval.toExclusiveUtcIso).toBe("2026-10-31T18:30:00.000Z");
    }

    // Leap year Feb 2024 vs non-leap Feb 2025
    const leapFeb = normalizeDateRangeWithClock(
      { kind: "YEAR_MONTH", year: 2024, month: 2 },
      captured.instant,
    );
    expect(leapFeb.ok).toBe(true);
    if (leapFeb.ok) {
      expect(leapFeb.interval.toExclusiveUtcIso).toBe("2024-02-29T18:30:00.000Z");
    }

    // Omitted year triggers AMBIGUOUS_DATE clarification
    const missingYear = normalizeDateRangeWithClock(
      { kind: "YEAR_MONTH", month: 10, rawExpression: "October" },
      captured.instant,
    );
    expect(missingYear.ok).toBe(false);
    if (!missingYear.ok) {
      expect(missingYear.clarification?.kind).toBe("AMBIGUOUS_DATE");
    }

    // Invalid calendar date rejected
    const invalidFeb = normalizeDateRangeWithClock(
      { kind: "EXPLICIT_RANGE", from: "2026-02-30", to: "2026-03-02" },
      captured.instant,
    );
    expect(invalidFeb.ok).toBe(false);
  });

  it("IF-024: parses RFC-4180 CSV with embedded newlines, commas, escaped quotes, CRLF, empty cells, and UTF-8", () => {
    const csv = serializeToCsv(
      [
        {
          header: "SKU",
          kind: "string",
          value: (r: { sku: string; note: string; qty: number }) => r.sku,
        },
        {
          header: "Note",
          kind: "string",
          value: (r: { sku: string; note: string; qty: number }) => r.note,
        },
        {
          header: "Qty",
          kind: "number",
          value: (r: { sku: string; note: string; qty: number }) => r.qty,
        },
      ],
      [
        { sku: "SKU-1", note: 'Line 1\nLine 2, "quoted" — ₹500', qty: 10 },
        { sku: "SKU-2", note: "", qty: 0 },
      ],
    );

    const records = parseCsvRecords(csv);
    expect(records).toHaveLength(3); // 1 header + 2 data rows despite embedded \n
    expect(records[1]?.[0]).toBe("SKU-1");
    expect(records[1]?.[1]).toBe('Line 1\nLine 2, "quoted" — ₹500');
    expect(records[2]?.[1]).toBe("");
    expect(records[2]?.[2]).toBe("0");
  });
});

describe("Phase 07-V exact monetary and CSV boundaries", () => {
  it.each([
    ["Rs. 5000", "5000.00"],
    ["INR 5000", "5000.00"],
    ["5000", "5000.00"],
    ["₹1,23,45,678.99", "12345678.99"],
    ["9,999,999,999.99", "9999999999.99"],
    ["0.00001k", "0.01"],
    ["0.0000001 lakh", "0.01"],
    ["0.000000001 crore", "0.01"],
    ["0", "0.00"],
    ["2.0000", "2.00"],
  ])("parses %s exactly", (input, expected) => {
    expect(normalizeInrMoneyExpression(input)).toMatchObject({ ok: true, inrString: expected });
  });
  it.each([
    "1,23",
    "12,3456",
    "1,234,56",
    "1e4",
    "0xff",
    "$500",
    "NaN",
    "Infinity",
    "-1",
    "0.000001k",
    "10000000000",
    "₹ 1 INR",
    "",
    "0.0000000001 crore",
  ])("rejects %s", (input) => {
    expect(normalizeInrMoneyExpression(input).ok).toBe(false);
  });
  it("enforces catalog price limits independently of payment filter bounds", () => {
    expect(normalizeInrMoneyExpression("1 crore", "INR", "catalogPrice").ok).toBe(true);
    for (const price of ["10000000.01", "0"])
      expect(normalizeInrMoneyExpression(price, "INR", "catalogPrice").ok).toBe(false);
  });
  it.each(["0x10", "1e1", "NaN", "Infinity", "0.00001", "-10", "1%%", "95.0001"])(
    "rejects percentage %s",
    (input) => {
      expect(() => normalizePercentageValue(input)).toThrow();
    },
  );
  it("accepts both percentage boundaries supported by price adjustment", () => {
    expect(normalizePercentageValue("0.0001%")).toBe(0.0001);
    expect(normalizePercentageValue("95%")).toBe(95);
  });
  it("rejects malformed quotes and preserves empty cells and trailing record boundaries", () => {
    for (const text of ['a,"open', 'un"quoted', '"ok"x'])
      expect(() => parseCsvRecords(text)).toThrow();
    expect(parseCsvRecords('""')).toEqual([[""]]);
    expect(parseCsvRecords('a,\r\n"₹\r\n€",b\r\n')).toEqual([
      ["a", ""],
      ["₹\r\n€", "b"],
    ]);
  });
});

describe("Gemini request boundaries", () => {
  const req = { systemInstruction: "system", userObjective: "sales", responseJsonSchema: {} };
  const opts = { timeoutMs: 5000, maxRetries: 1, maxOutputTokens: 512 };
  const provider = () => new GeminiIntentProvider({ apiKey: "test-only", modelId: "test-model" });
  it.each([undefined, FinishReason.MAX_TOKENS, FinishReason.OTHER, FinishReason.SAFETY])(
    "rejects unfinished or blocked candidate %s",
    async (finishReason) => {
      const gemini = provider();
      const res = new GenerateContentResponse();
      res.candidates = [finishReason ? { finishReason } : {}];
      const sdk = vi.spyOn(gemini["client"].models, "generateContent").mockResolvedValue(res);
      await expect(gemini.interpret(req, opts)).rejects.toThrow();
      expect(sdk).toHaveBeenCalledTimes(1);
    },
  );
  it("allows four pending calls, rejects overflow, and releases slots on failure", async () => {
    const gemini = provider();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const sdk = vi
      .spyOn(gemini["client"].models, "generateContent")
      .mockImplementation(async () => {
        await gate;
        throw new Error("invalid request");
      });
    const pending = Promise.allSettled(
      Array.from({ length: 4 }, () => gemini.interpret(req, opts)),
    );
    await expect(gemini.interpret(req, opts)).rejects.toMatchObject({ statusCode: 429 });
    expect(sdk).toHaveBeenCalledTimes(4);
    release();
    await pending;
    await expect(gemini.interpret(req, opts)).rejects.toMatchObject({ statusCode: 503 });
    expect(sdk).toHaveBeenCalledTimes(5);
  });
  it("counts dispatches, bounds retries and honors pre-dispatch cancellation", async () => {
    const gemini = provider();
    const dispatched = vi.fn();
    const sdk = vi
      .spyOn(gemini["client"].models, "generateContent")
      .mockRejectedValue(Object.assign(new Error("temporarily unavailable"), { status: 503 }));
    await expect(
      gemini.interpret(req, { ...opts, maxRetries: 3, onProviderCall: dispatched }),
    ).rejects.toMatchObject({ statusCode: 503 });
    await expect(
      gemini.interpret(req, { ...opts, signal: AbortSignal.abort(), onProviderCall: dispatched }),
    ).rejects.toMatchObject({ statusCode: 504 });
    expect(sdk).toHaveBeenCalledTimes(2);
    expect(dispatched).toHaveBeenCalledTimes(2);
  });
  it.each([
    ["retry-after", "1"],
    ["retry-after-ms", "1000"],
  ])("honors the provider's %s header before retrying", async (header, value) => {
    vi.useFakeTimers();
    try {
      const gemini = provider();
      const sdk = vi
        .spyOn(gemini["client"].models, "generateContent")
        .mockRejectedValueOnce(
          Object.assign(new Error("rate limited"), {
            status: 429,
            headers: new Headers({ [header]: value }),
          }),
        )
        .mockRejectedValueOnce(Object.assign(new Error("invalid request"), { status: 400 }));
      const pending = gemini.interpret(req, opts);
      const rejected = pending.then(
        () => {
          throw new Error("Expected the provider request to fail.");
        },
        (error: unknown) => {
          expect(error).toMatchObject({ statusCode: 503 });
        },
      );

      await vi.advanceTimersByTimeAsync(999);
      expect(sdk).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1);
      await rejected;
      expect(sdk).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });
  it("does not retry quota exhaustion", async () => {
    const gemini = provider();
    const sdk = vi.spyOn(gemini["client"].models, "generateContent").mockRejectedValue(
      Object.assign(new Error("quota exhausted"), {
        status: 429,
        headers: new Headers({ "retry-after": "1" }),
      }),
    );

    await expect(gemini.interpret(req, opts)).rejects.toMatchObject({
      statusCode: 429,
      code: "AI_QUOTA_EXCEEDED",
    });
    expect(sdk).toHaveBeenCalledTimes(1);
  });
});

describe("Phase 08 Preflight IF-034 Persistence Assertions & IF-033 Policy Separation", () => {
  it("IF-034: rejects mismatched persisted workflow owner, status, goal JSON, or fabricated steps", () => {
    const eval01 = loadEvaluationCases().find((c) => c.id === "eval-01")!;
    const validIntent = {
      schemaVersion: "1.0" as const,
      objectiveType: "PAYMENT_INVESTIGATION" as const,
      subObjectives: ["PAYMENT_SEARCH" as const, "REPORT_GENERATION" as const],
      referenceTimestampIso: "2026-12-02T12:00:00.000Z",
      businessTimezone: "Asia/Kolkata" as const,
      resolvedDateRange: {
        fromUtcIso: "2026-11-25T12:00:00.000Z",
        toExclusiveUtcIso: "2026-12-02T12:00:00.000Z",
        toExclusive: false,
      },
      resolvedComparisonPeriodA: null,
      resolvedComparisonPeriodB: null,
      normalizedMoneyFilter: {
        operator: "GT" as const,
        amountInr: "5000.00",
        currency: "INR" as const,
      },
      normalizedPriceAdjustment: null,
      normalizedStockTarget: null,
      normalizedFilters: { status: "FAILED" },
      resolvedEntities: { productIds: [], categoryIds: [], supplierIds: [], reportIds: [] },
      canonicalScopes: {},
      requestedOutputs: [
        "FAILURE_ANALYSIS" as const,
        "MATCHING_RECORDS" as const,
        "CSV_REPORT" as const,
      ],
      candidateActionIds: [
        "payments.analyze_failures" as const,
        "payments.search" as const,
        "reports.generate" as const,
      ],
      requiresHumanApproval: false,
      autonomousExecutionBlockedByPhase: false,
      missingParameters: [],
      ambiguities: [],
      promptVersion: "intent-interpreter.v2",
      providerId: "gemini",
      modelId: "gemini-2.5-flash",
    };

    const failures = verifyPersistedInterpretation({
      testCase: eval01,
      expectedOwnerUserId: "user-1",
      outcome: {
        interpretationStatus: "READY_FOR_PLANNING",
        intent: validIntent,
        clarifications: [],
      },
      workflow: {
        id: "wf-1",
        ownerUserId: "user-other",
        status: "COMPLETED",
        intentType: "PRODUCT_SEARCH",
        interpretedGoalJson: { ...validIntent, objectiveType: "PRODUCT_SEARCH" },
        clarificationPrompt: null,
        clarificationMetaJson: null,
        planJson: { fake: true },
        totalPlannedCost: 5,
        resultDescriptorsJson: { fake: true },
        completedAt: new Date(),
      },
      workflowStepCount: 2,
      auditLogs: [
        { eventType: "INTENT_INTERPRETED", outcome: "SUCCESS", actorUserId: "user-other" },
      ],
    });

    expect(failures.some((f) => f.includes("persisted.ownerUserId"))).toBe(true);
    expect(failures.some((f) => f.includes("persisted.status"))).toBe(true);
    expect(failures.some((f) => f.includes("persisted.intentType"))).toBe(true);
    expect(failures.some((f) => f.includes("Expected 0 workflow steps"))).toBe(true);
    expect(failures.some((f) => f.includes("fabricated planning or execution artifacts"))).toBe(
      true,
    );
    expect(failures.some((f) => f.includes("persisted.interpretedGoalJson.objectiveType"))).toBe(
      true,
    );
    expect(failures.some((f) => f.includes("actorUserId"))).toBe(true);
  });

  it("IF-033: INVENTORY_REPLENISHMENT without PURCHASE_ORDER_DRAFT never maps purchase_orders.create_draft", () => {
    const actions = mapObjectiveToCandidateActions(
      "INVENTORY_REPLENISHMENT",
      [],
      ["REPLENISHMENT_PLAN", "SUPPLIER_GROUPING", "PURCHASE_ORDER_DRAFT_PREVIEW"],
    );
    expect(actions).toEqual(["inventory.calculate_reorder"]);
    expect(actions).not.toContain("purchase_orders.create_draft");
  });
});
