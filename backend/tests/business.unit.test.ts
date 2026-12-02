import { describe, expect, it } from "vitest";
import {
  assertServicePermissions,
  type BusinessAuthorizationContext,
} from "../src/business/authorization-context.js";
import {
  computeSha256Hex,
  sanitizeCsvTextCell,
  sanitizeDownloadFileName,
  serializeToCsv,
} from "../src/business/csv.js";
import {
  formatIstDayKey,
  formatIstMonthKey,
  parseIstDateBoundary,
  resolveDateWindow,
} from "../src/business/date-range.js";
import {
  applyPercentageDeltaPaise,
  computePercentageChange,
  decimalToPaise,
  paiseToInrString,
  signedPaiseToDeltaString,
} from "../src/business/money.js";
import { buildPaginationMeta, computePaginationOffset } from "../src/business/pagination.js";
import { PermissionEngine } from "../src/engines/permissions/permission.engine.js";
import {
  calculateAvailableStock,
  calculateReorderUnits,
} from "../src/modules/inventory/inventory.service.js";

describe("Phase 04 Business Domain Unit Suite", () => {
  it("computes integer-paise monetary arithmetic and HALF_UP rounding accurately", () => {
    expect(decimalToPaise("1499.00")).toBe(149_900);
    expect(decimalToPaise("5000")).toBe(500_000);
    expect(decimalToPaise("73794.5")).toBe(7_379_450);
    expect(() => decimalToPaise("12.345")).toThrow();
    expect(paiseToInrString(149_900)).toBe("1499.00");
    expect(signedPaiseToDeltaString(14990)).toBe("+149.90");
    expect(signedPaiseToDeltaString(-14990)).toBe("-149.90");

    // +10% on ₹1,499.00 -> ₹1,648.90
    expect(applyPercentageDeltaPaise(149_900, "PERCENTAGE_INCREASE", 10)).toBe(164_890);
    // Exact half-paise tie rounding HALF_UP: 5 paise * 1.10 = 5.5 -> 6 paise
    expect(applyPercentageDeltaPaise(5, "PERCENTAGE_INCREASE", 10)).toBe(6);
    // Decrease
    expect(applyPercentageDeltaPaise(10_000, "PERCENTAGE_DECREASE", 25)).toBe(7_500);
    expect(() => applyPercentageDeltaPaise(10_000, "PERCENTAGE_INCREASE", 99)).toThrow();

    // Percentage change safe zero-denominator handling
    expect(computePercentageChange(123_986_900, 30_349_400)).toBe(308.53);
    expect(computePercentageChange(50_000, 0)).toBeNull();
  });

  it("resolves Asia/Kolkata IST calendar boundaries and validates date windows", () => {
    const octStart = parseIstDateBoundary("2026-10-01", "start");
    const octEnd = parseIstDateBoundary("2026-10-31", "end");
    expect(octStart.date.toISOString()).toBe("2026-09-30T18:30:00.000Z");
    expect(octEnd.date.toISOString()).toBe("2026-10-31T18:30:00.000Z");
    expect(octEnd.exclusive).toBe(true);

    // Verify IST formatting maps 2026-09-30T19:00:00Z -> 2026-10-01 IST
    const istMidnightPlus30m = new Date("2026-09-30T19:00:00.000Z");
    expect(formatIstDayKey(istMidnightPlus30m)).toBe("2026-10-01");
    expect(formatIstMonthKey(istMidnightPlus30m)).toBe("2026-10");

    // Rolling 7-day window uses fixed referenceDate cleanly
    const ref = new Date("2026-12-02T12:00:00.000Z");
    const rolling = resolveDateWindow({ lastDays: 7, referenceDate: ref });
    expect(rolling.from?.toISOString()).toBe("2026-11-25T12:00:00.000Z");
    expect(rolling.to?.toISOString()).toBe("2026-12-02T12:00:00.000Z");

    // Reversed & oversized spans rejected
    expect(() => resolveDateWindow({ from: "2026-11-10", to: "2026-11-01" })).toThrow();
    expect(() => resolveDateWindow({ from: "2025-01-01", to: "2026-12-31" })).toThrow();
  });

  it("computes pagination offsets and replenishment quantities deterministically", () => {
    expect(computePaginationOffset(3, 20)).toEqual({ skip: 40, take: 20 });
    expect(buildPaginationMeta(2, 20, 45)).toEqual({
      page: 2,
      limit: 20,
      totalItems: 45,
      totalPages: 3,
    });
    expect(buildPaginationMeta(1, 20, 0).totalPages).toBe(0);

    expect(calculateAvailableStock(12, 4)).toBe(8);
    expect(calculateAvailableStock(2, 5)).toBe(0);
    expect(calculateReorderUnits(8, 50)).toBe(42);
    expect(calculateReorderUnits(55, 50)).toBe(0);
  });

  it("neutralizes CSV formula injection while preserving typed numeric/decimal columns", () => {
    expect(sanitizeCsvTextCell('=CMD("calc")')).toBe(`'=CMD("calc")`);
    expect(sanitizeCsvTextCell("+1+1")).toBe("'+1+1");
    expect(sanitizeCsvTextCell("-2*3")).toBe("'-2*3");
    expect(sanitizeCsvTextCell("@SUM(1,2)")).toBe("'@SUM(1,2)");
    expect(sanitizeCsvTextCell("\t=1+1")).toBe("'\t=1+1");
    expect(sanitizeCsvTextCell("  +EVIL")).toBe("'  +EVIL");
    expect(sanitizeCsvTextCell("Normal Skincare Serum")).toBe("Normal Skincare Serum");

    const csv = serializeToCsv(
      [
        {
          header: "Label",
          kind: "string",
          value: (r: { label: string; amount: string }) => r.label,
        },
        { header: "Amount", kind: "decimal", value: (r) => r.amount },
      ],
      [{ label: '=HYPERLINK("http://evil")', amount: "-149.90" }],
    );
    expect(csv).toContain(`"'=HYPERLINK(""http://evil"")",-149.90`);
    expect(computeSha256Hex(csv)).toMatch(/^[a-f0-9]{64}$/);

    expect(sanitizeDownloadFileName("../../secret\r\nname?.exe")).toBe("secret__name_.exe.csv");
  });

  it("enforces fail-closed service-layer authorization context", () => {
    const engine = new PermissionEngine();
    const viewerCtx: BusinessAuthorizationContext = {
      correlationId: "corr-1",
      actor: {
        userId: "33333333-3333-4333-8333-333333333333",
        sessionId: "99999999-9999-4999-8999-999999999999",
        name: "Viewer",
        email: "viewer@intentflow.demo",
        role: "VIEWER",
        permissions: ["products:read", "orders:read"],
      },
    };

    expect(() => assertServicePermissions(engine, viewerCtx, ["products:read"])).not.toThrow();
    expect(() => assertServicePermissions(engine, viewerCtx, ["payments:read"])).toThrow();
  });
});
