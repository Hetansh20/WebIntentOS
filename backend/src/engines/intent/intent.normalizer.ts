import {
  INTENT_ERROR_CODES,
  type ClarificationQuestion,
  type ProviderIntentOutput,
  type ResolvedDateInterval,
} from "@intentflow/shared";
import { istDatePartsToUtc, resolveDateWindow } from "../../business/date-range.js";
import { MAX_CATALOG_PRICE_PAISE, paiseToInrString } from "../../business/money.js";
import { IntentEngineError } from "./intent.errors.js";

const IST_OFFSET_MS = 330 * 60 * 1000;
const DAY_MS = 86_400_000;

function getIstCalendarParts(utcDate: Date): {
  year: number;
  month: number;
  day: number;
  dayOfWeek: number;
} {
  const istShifted = new Date(utcDate.getTime() + IST_OFFSET_MS);
  return {
    year: istShifted.getUTCFullYear(),
    month: istShifted.getUTCMonth() + 1,
    day: istShifted.getUTCDate(),
    dayOfWeek: istShifted.getUTCDay(), // 0 = Sun, 1 = Mon
  };
}

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  const d = new Date(Date.UTC(year, month - 1, day));
  return d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day;
}

// NUMERIC(12,2) stores up to twelve digits of paise.
const MAX_DATABASE_PAISE = 999_999_999_999n;
const UNIT_DECIMALS: Record<string, number> = {
  k: 3,
  thousand: 3,
  lac: 5,
  lakh: 5,
  lakhs: 5,
  crore: 7,
  crores: 7,
  cr: 7,
};

export function normalizeInrMoneyExpression(
  rawInput: string,
  currencyRaw?: string | null,
  purpose: "amount" | "catalogPrice" = "amount",
):
  | { ok: true; inrString: string; paise: number }
  | { ok: false; clarification?: ClarificationQuestion; errorMessage: string } {
  if (
    currencyRaw != null &&
    !["INR", "RS", "RS.", "₹"].includes(currencyRaw.trim().toUpperCase())
  ) {
    return {
      ok: false,
      errorMessage: `Unsupported currency '${currencyRaw}'. IntentFlow only supports INR.`,
      clarification: {
        id: "currency-inr",
        kind: "MISSING_PARAMETER",
        field: "currency",
        message: `Currency '${currencyRaw}' is not supported. Please specify the amount in INR (₹).`,
      },
    };
  }

  if (rawInput.length > 128) return { ok: false, errorMessage: "Amount exceeds the input limit." };
  const match =
    /^(?:₹|rs\.?|inr)?\s*([\d,]+)(?:\.(\d+))?\s*(k|thousand|lac|lakhs?|crores?|cr)?$/i.exec(
      rawInput.trim(),
    );
  if (!match) return { ok: false, errorMessage: "Invalid non-negative INR amount." };
  const integer = match[1]!;
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})+,\d{3})$/.test(integer)) {
    return { ok: false, errorMessage: "Invalid INR digit grouping." };
  }
  const places = 2 + (UNIT_DECIMALS[match[3]?.toLowerCase() ?? ""] ?? 0);
  const fraction = (match[2] ?? "").replace(/0+$/, "");
  if (fraction.length > places)
    return { ok: false, errorMessage: "Amount contains a fraction of one paise." };
  const exact = BigInt(integer.replace(/,/g, "") + fraction.padEnd(places, "0"));
  if (
    exact > MAX_DATABASE_PAISE ||
    (purpose === "catalogPrice" && (exact === 0n || exact > BigInt(MAX_CATALOG_PRICE_PAISE)))
  ) {
    return { ok: false, errorMessage: "Amount lies outside the supported monetary range." };
  }
  const paise = Number(exact);
  return {
    ok: true,
    inrString: paiseToInrString(paise),
    paise,
  };
}

export function normalizePercentageValue(rawInput: string): number {
  const match = /^(\d+(?:\.\d{1,4})?)\s*%?$/.exec(rawInput.trim());
  const num = match ? Number(match[1]) : NaN;
  if (!Number.isFinite(num) || num <= 0 || num > 95) {
    throw new IntentEngineError({
      statusCode: 400,
      code: INTENT_ERROR_CODES.INTENT_VALIDATION_FAILED,
      message: `Percentage adjustment '${rawInput}' must be > 0 and <= 95%.`,
      classification: "VALIDATION",
    });
  }
  return num;
}

type ProviderDateRange = NonNullable<ProviderIntentOutput["parameters"]["dateRange"]>;

export function normalizeDateRangeWithClock(
  range: ProviderDateRange,
  referenceInstant: Date,
  fieldPrefix = "dateRange",
):
  | { ok: true; interval: ResolvedDateInterval }
  | { ok: false; clarification?: ClarificationQuestion; errorMessage: string } {
  const refIst = getIstCalendarParts(referenceInstant);

  if (range.kind === "UNSPECIFIED") {
    return {
      ok: false,
      errorMessage: "Date range was not specified.",
      clarification: {
        id: `${fieldPrefix}-missing`,
        kind: "AMBIGUOUS_DATE",
        field: fieldPrefix,
        message: "Please specify the date window (e.g., 'last 7 days' or 'October 2026').",
      },
    };
  }

  if (range.kind === "RELATIVE_DAYS") {
    const days = range.days ?? 7;
    const resolved = resolveDateWindow({
      lastDays: days,
      referenceDate: referenceInstant,
    });
    return {
      ok: true,
      interval: {
        fromUtcIso: resolved.from!.toISOString(),
        toExclusiveUtcIso: resolved.to!.toISOString(),
        toExclusive: resolved.toExclusive,
        sourceKind: `RELATIVE_DAYS_${days}`,
      },
    };
  }

  if (range.kind === "TODAY") {
    const startUtc = istDatePartsToUtc(refIst.year, refIst.month, refIst.day, 0, 0, 0, 0);
    return {
      ok: true,
      interval: {
        fromUtcIso: startUtc.toISOString(),
        toExclusiveUtcIso: new Date(startUtc.getTime() + DAY_MS).toISOString(),
        toExclusive: true,
        sourceKind: "TODAY",
      },
    };
  }

  if (range.kind === "YESTERDAY") {
    const todayStart = istDatePartsToUtc(refIst.year, refIst.month, refIst.day, 0, 0, 0, 0);
    const yesterdayStart = new Date(todayStart.getTime() - DAY_MS);
    return {
      ok: true,
      interval: {
        fromUtcIso: yesterdayStart.toISOString(),
        toExclusiveUtcIso: todayStart.toISOString(),
        toExclusive: true,
        sourceKind: "YESTERDAY",
      },
    };
  }

  if (range.kind === "THIS_WEEK" || range.kind === "LAST_WEEK") {
    const daysSinceMonday = (refIst.dayOfWeek + 6) % 7;
    const todayStart = istDatePartsToUtc(refIst.year, refIst.month, refIst.day, 0, 0, 0, 0);
    const thisWeekMonday = new Date(todayStart.getTime() - daysSinceMonday * DAY_MS);
    if (range.kind === "THIS_WEEK") {
      return {
        ok: true,
        interval: {
          fromUtcIso: thisWeekMonday.toISOString(),
          toExclusiveUtcIso: new Date(thisWeekMonday.getTime() + 7 * DAY_MS).toISOString(),
          toExclusive: true,
          sourceKind: "THIS_WEEK",
        },
      };
    }
    const lastWeekMonday = new Date(thisWeekMonday.getTime() - 7 * DAY_MS);
    return {
      ok: true,
      interval: {
        fromUtcIso: lastWeekMonday.toISOString(),
        toExclusiveUtcIso: thisWeekMonday.toISOString(),
        toExclusive: true,
        sourceKind: "LAST_WEEK",
      },
    };
  }

  if (range.kind === "THIS_MONTH" || range.kind === "LAST_MONTH") {
    let targetYear = refIst.year;
    let targetMonth = refIst.month;
    if (range.kind === "LAST_MONTH") {
      targetMonth -= 1;
      if (targetMonth === 0) {
        targetMonth = 12;
        targetYear -= 1;
      }
    }
    const startUtc = istDatePartsToUtc(targetYear, targetMonth, 1, 0, 0, 0, 0);
    const nextMonth = targetMonth === 12 ? 1 : targetMonth + 1;
    const nextYear = targetMonth === 12 ? targetYear + 1 : targetYear;
    const endUtc = istDatePartsToUtc(nextYear, nextMonth, 1, 0, 0, 0, 0);
    return {
      ok: true,
      interval: {
        fromUtcIso: startUtc.toISOString(),
        toExclusiveUtcIso: endUtc.toISOString(),
        toExclusive: true,
        sourceKind: range.kind,
      },
    };
  }

  if (range.kind === "YEAR_MONTH") {
    if (!range.month) {
      return {
        ok: false,
        errorMessage: "Month is required for YEAR_MONTH date range.",
      };
    }
    if (!range.year) {
      return {
        ok: false,
        errorMessage: `Year was omitted for month ${range.month}.`,
        clarification: {
          id: `${fieldPrefix}-year`,
          kind: "AMBIGUOUS_DATE",
          field: fieldPrefix,
          message: `Which year is intended for month ${range.month} (${range.rawExpression ?? "specified month"})?`,
        },
      };
    }
    const startUtc = istDatePartsToUtc(range.year, range.month, 1, 0, 0, 0, 0);
    const nextMonth = range.month === 12 ? 1 : range.month + 1;
    const nextYear = range.month === 12 ? range.year + 1 : range.year;
    const endUtc = istDatePartsToUtc(nextYear, nextMonth, 1, 0, 0, 0, 0);
    return {
      ok: true,
      interval: {
        fromUtcIso: startUtc.toISOString(),
        toExclusiveUtcIso: endUtc.toISOString(),
        toExclusive: true,
        sourceKind: `YEAR_MONTH_${range.year}_${String(range.month).padStart(2, "0")}`,
      },
    };
  }

  // EXPLICIT_RANGE
  if (!range.from || !range.to) {
    return {
      ok: false,
      errorMessage: "Explicit date range requires both 'from' and 'to'.",
      clarification: {
        id: `${fieldPrefix}-bounds`,
        kind: "AMBIGUOUS_DATE",
        field: fieldPrefix,
        message: "Please provide both start and end dates for the requested range.",
      },
    };
  }

  const dateOnlyRe = /^(\d{4})-(\d{2})-(\d{2})$/;
  for (const rawDate of [range.from, range.to]) {
    const m = dateOnlyRe.exec(rawDate.trim());
    if (m && !isValidCalendarDate(Number(m[1]), Number(m[2]), Number(m[3]))) {
      return {
        ok: false,
        errorMessage: `Invalid calendar date '${rawDate}'.`,
      };
    }
  }

  const resolved = resolveDateWindow({
    from: range.from,
    to: range.to,
    referenceDate: referenceInstant,
  });

  return {
    ok: true,
    interval: {
      fromUtcIso: resolved.from!.toISOString(),
      toExclusiveUtcIso: resolved.to!.toISOString(),
      toExclusive: resolved.toExclusive,
      sourceKind: "EXPLICIT_RANGE",
    },
  };
}
