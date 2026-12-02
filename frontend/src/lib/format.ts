import { ApiClientError } from "../services/api-client";

const IST_TIMEZONE = "Asia/Kolkata";

export function formatApiErrorMessage(error: unknown): string {
  if (error instanceof ApiClientError) {
    return error.correlationId
      ? `${error.message} (Correlation ID: ${error.correlationId})`
      : error.message;
  }
  if (error instanceof Error) {
    return error.message;
  }
  return "An unexpected server error occurred.";
}

export function deriveStockStatus(
  availableStock: number,
  isLowStock: boolean,
): "OUT_OF_STOCK" | "LOW_STOCK" | "IN_STOCK" {
  if (availableStock <= 0) return "OUT_OF_STOCK";
  if (isLowStock) return "LOW_STOCK";
  return "IN_STOCK";
}

/**
 * Formats an exact non-negative/signed INR decimal string (e.g. "1239869.00" or "-149.90")
 * using Indian numbering commas without passing monetary values through IEEE-754 float math.
 */
export function formatInrString(rawDecimal: string | null | undefined): string {
  if (rawDecimal === null || rawDecimal === undefined || rawDecimal === "") {
    return "—";
  }
  const trimmed = rawDecimal.trim();
  const match = /^([+-]?)(\d+)(?:\.(\d+))?$/.exec(trimmed);
  if (!match) {
    return trimmed;
  }
  const sign = match[1] === "-" ? "-" : "";
  const whole = match[2]!;
  const frac = (match[3] ?? "00").padEnd(2, "0").slice(0, 2);

  // Indian numbering: last 3 digits, then groups of 2 digits
  let formattedWhole = whole;
  if (whole.length > 3) {
    const lastThree = whole.slice(-3);
    const leading = whole.slice(0, -3);
    const groupedLeading = leading.replace(/\B(?=(\d{2})+(?!\d))/g, ",");
    formattedWhole = `${groupedLeading},${lastThree}`;
  }

  return `${sign}₹${formattedWhole}.${frac}`;
}

export function formatNumberCount(value: number | null | undefined): string {
  if (value === null || value === undefined) {
    return "—";
  }
  return new Intl.NumberFormat("en-IN").format(value);
}

/**
 * Formats an ISO UTC timestamp string in Asia/Kolkata (IST) display format.
 */
export function formatIstDateTime(isoTimestamp: string | null | undefined): string {
  if (!isoTimestamp) return "—";
  const parsed = new Date(isoTimestamp);
  if (Number.isNaN(parsed.getTime())) return isoTimestamp;
  return `${new Intl.DateTimeFormat("en-IN", {
    timeZone: IST_TIMEZONE,
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  }).format(parsed)} IST`;
}

/**
 * Formats an ISO UTC timestamp as calendar date in Asia/Kolkata (IST) without browser timezone drift.
 */
export function formatIstDate(isoTimestamp: string | null | undefined): string {
  if (!isoTimestamp) return "—";
  if (/^\d{4}-\d{2}-\d{2}$/.test(isoTimestamp.trim())) {
    return isoTimestamp.trim();
  }
  const parsed = new Date(isoTimestamp);
  if (Number.isNaN(parsed.getTime())) return isoTimestamp;
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: IST_TIMEZONE,
    year: "numeric",
    month: "short",
    day: "2-digit",
  }).format(parsed);
}

export function formatChartInrCompact(value: number): string {
  if (!Number.isFinite(value)) return "₹0";
  if (Math.abs(value) >= 100_000) {
    return `₹${(value / 100_000).toFixed(1)}L`;
  }
  if (Math.abs(value) >= 1_000) {
    return `₹${(value / 1_000).toFixed(0)}K`;
  }
  return `₹${value.toFixed(0)}`;
}
