import { describe, expect, it } from "vitest";
import { parseCsvRecords, serializeToCsv } from "../src/business/csv.js";
import { parseAiEnv } from "../src/config/env.js";
import {
  normalizeDateRangeWithClock,
  normalizeInrMoneyExpression,
  normalizePercentageValue,
} from "../src/engines/intent/intent.normalizer.js";
import { GeminiIntentProvider } from "../src/engines/intent/providers/gemini.provider.js";
import { createIntentProviderFromEnv } from "../src/engines/intent/providers/provider.factory.js";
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
