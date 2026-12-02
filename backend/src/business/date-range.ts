import { BUSINESS_ERROR_CODES } from "@intentflow/shared";
import { AppError } from "../errors/app-error.js";

export const BUSINESS_TIMEZONE = "Asia/Kolkata" as const;
const IST_OFFSET_MS = 330 * 60 * 1000;
const DAY_MS = 86_400_000;
const MAX_QUERY_SPAN_DAYS = 366;

const DATE_ONLY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function istDatePartsToUtc(
  year: number,
  month1Based: number,
  day: number,
  hour = 0,
  minute = 0,
  second = 0,
  ms = 0,
): Date {
  const utcMs = Date.UTC(year, month1Based - 1, day, hour, minute, second, ms) - IST_OFFSET_MS;
  return new Date(utcMs);
}

/**
 * Parses a date or datetime string using Asia/Kolkata boundaries for YYYY-MM-DD inputs.
 * Date-only `end` boundaries return the exclusive start of the next IST calendar day.
 */
export function parseIstDateBoundary(
  raw: string,
  bound: "start" | "end",
): { date: Date; exclusive: boolean } {
  const trimmed = raw.trim();
  const match = DATE_ONLY_RE.exec(trimmed);
  if (match) {
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const startUtc = istDatePartsToUtc(year, month, day, 0, 0, 0, 0);
    if (bound === "start") {
      return { date: startUtc, exclusive: false };
    }
    return { date: new Date(startUtc.getTime() + DAY_MS), exclusive: true };
  }

  const parsedMs = Date.parse(trimmed);
  if (Number.isNaN(parsedMs)) {
    throw new AppError(400, BUSINESS_ERROR_CODES.VALIDATION_ERROR, `Invalid date value: '${raw}'.`);
  }
  return { date: new Date(parsedMs), exclusive: false };
}

export interface ResolvedDateWindow {
  from?: Date;
  to?: Date;
  toExclusive: boolean;
}

export function resolveDateWindow(params: {
  from?: string;
  to?: string;
  lastDays?: number;
  referenceDate?: Date;
  maxSpanDays?: number;
}): ResolvedDateWindow {
  const maxDays = params.maxSpanDays ?? MAX_QUERY_SPAN_DAYS;

  if (params.lastDays !== undefined && !params.from && !params.to) {
    const ref = params.referenceDate ?? new Date();
    const start = new Date(ref.getTime() - params.lastDays * DAY_MS);
    return { from: start, to: ref, toExclusive: false };
  }

  const startBound = params.from ? parseIstDateBoundary(params.from, "start") : undefined;
  const endBound = params.to ? parseIstDateBoundary(params.to, "end") : undefined;

  if (startBound && endBound) {
    if (
      endBound.exclusive
        ? startBound.date.getTime() >= endBound.date.getTime()
        : startBound.date.getTime() > endBound.date.getTime()
    ) {
      throw new AppError(
        400,
        BUSINESS_ERROR_CODES.VALIDATION_ERROR,
        "Date range start ('from') must not be later than end ('to').",
      );
    }

    const spanMs = endBound.date.getTime() - startBound.date.getTime();
    if (spanMs > maxDays * DAY_MS) {
      throw new AppError(
        400,
        BUSINESS_ERROR_CODES.VALIDATION_ERROR,
        `Requested date range exceeds the maximum allowed ${maxDays}-day window.`,
      );
    }
  }

  return {
    from: startBound?.date,
    to: endBound?.date,
    toExclusive: endBound?.exclusive ?? false,
  };
}

export function buildPrismaTimestampFilter(window: ResolvedDateWindow):
  | {
      gte?: Date;
      lt?: Date;
      lte?: Date;
    }
  | undefined {
  if (!window.from && !window.to) {
    return undefined;
  }
  return {
    ...(window.from ? { gte: window.from } : {}),
    ...(window.to ? (window.toExclusive ? { lt: window.to } : { lte: window.to }) : {}),
  };
}

export function formatIstDayKey(date: Date): string {
  const ist = new Date(date.getTime() + IST_OFFSET_MS);
  const y = ist.getUTCFullYear();
  const m = String(ist.getUTCMonth() + 1).padStart(2, "0");
  const d = String(ist.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function formatIstMonthKey(date: Date): string {
  const ist = new Date(date.getTime() + IST_OFFSET_MS);
  const y = ist.getUTCFullYear();
  const m = String(ist.getUTCMonth() + 1).padStart(2, "0");
  return `${y}-${m}`;
}
