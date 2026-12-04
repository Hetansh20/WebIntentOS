import { BUSINESS_ERROR_CODES } from "@intentflow/shared";
import { AppError } from "../errors/app-error.js";

export const MAX_CATALOG_PRICE_PAISE = 1_000_000_000; // ₹1,00,00,000.00 (₹10M)

export interface DecimalLike {
  toString(): string;
}

/**
 * Parses a decimal string or number representation into exact integer paise without float math.
 */
export function decimalToPaise(value: DecimalLike | string | number): number {
  const raw = typeof value === "number" ? value.toFixed(2) : value.toString().trim();
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(raw);
  if (!match) {
    throw new AppError(
      400,
      BUSINESS_ERROR_CODES.VALIDATION_ERROR,
      `Invalid monetary decimal amount: '${raw}'.`,
    );
  }

  const sign = match[1] === "-" ? -1 : 1;
  const whole = match[2]!;
  const fracRaw = match[3] ?? "";
  if (fracRaw.length > 2) {
    // Allow trailing zeros like ".000", otherwise reject unsupported sub-paise precision
    const trailing = fracRaw.slice(2);
    if (!/^0+$/.test(trailing)) {
      throw new AppError(
        400,
        BUSINESS_ERROR_CODES.VALIDATION_ERROR,
        `Monetary precision cannot exceed 2 decimal places: '${raw}'.`,
      );
    }
  }
  const fracPadded = fracRaw.slice(0, 2).padEnd(2, "0");
  const paise = sign * (Number(whole) * 100 + Number(fracPadded));
  if (!Number.isSafeInteger(paise)) {
    throw new AppError(
      400,
      BUSINESS_ERROR_CODES.VALIDATION_ERROR,
      "Monetary value exceeds safe integer range.",
    );
  }
  return paise;
}

export function paiseToInrString(paise: number): string {
  if (!Number.isSafeInteger(paise) || paise < 0) {
    throw new AppError(
      400,
      BUSINESS_ERROR_CODES.VALIDATION_ERROR,
      `Monetary amount must be non-negative: ${paise}`,
    );
  }
  const rupees = Math.floor(paise / 100);
  const rem = paise % 100;
  return `${rupees}.${String(rem).padStart(2, "0")}`;
}

export function signedPaiseToDeltaString(deltaPaise: number): string {
  if (!Number.isSafeInteger(deltaPaise)) {
    throw new Error(`Invalid signed paise value: ${deltaPaise}`);
  }
  if (deltaPaise === 0) return "0.00";
  const sign = deltaPaise > 0 ? "+" : "-";
  return `${sign}${paiseToInrString(Math.abs(deltaPaise))}`;
}

/**
 * Parses a positive percentage up to 4 fractional digits into scaled micro-units (100% = 1_000_000).
 */
function percentageToScaleParts(percentage: number): bigint {
  if (!Number.isFinite(percentage) || percentage <= 0 || percentage > 95) {
    throw new AppError(
      400,
      BUSINESS_ERROR_CODES.VALIDATION_ERROR,
      "Percentage adjustment must be > 0 and <= 95.",
    );
  }
  const fixed = percentage.toFixed(4);
  const [wholeStr, fracStr = "0000"] = fixed.split(".");
  return BigInt(wholeStr!) * 10_000n + BigInt(fracStr.padEnd(4, "0"));
}

/**
 * Applies a percentage increase/decrease with deterministic HALF_UP rounding to integer paise.
 */
export function applyPercentageDeltaPaise(
  currentPaise: number,
  operation: "PERCENTAGE_INCREASE" | "PERCENTAGE_DECREASE",
  percentage: number,
): number {
  if (!Number.isSafeInteger(currentPaise) || currentPaise <= 0) {
    throw new AppError(
      400,
      BUSINESS_ERROR_CODES.VALIDATION_ERROR,
      "Base product price must be positive.",
    );
  }

  const pctTenThousandths = percentageToScaleParts(percentage);
  const baseScale = 1_000_000n; // 100 * 10_000
  const factor =
    operation === "PERCENTAGE_INCREASE"
      ? baseScale + pctTenThousandths
      : baseScale - pctTenThousandths;

  const numerator = BigInt(currentPaise) * factor;
  // Deterministic HALF_UP integer division by 1_000_000
  const roundedPaiseBigInt = (numerator * 2n + baseScale) / (2n * baseScale);
  const roundedPaise = Number(roundedPaiseBigInt);

  if (!Number.isSafeInteger(roundedPaise) || roundedPaise <= 0) {
    throw new AppError(
      400,
      BUSINESS_ERROR_CODES.VALIDATION_ERROR,
      "Calculated new price must remain strictly positive.",
    );
  }
  if (roundedPaise > MAX_CATALOG_PRICE_PAISE) {
    throw new AppError(
      400,
      BUSINESS_ERROR_CODES.VALIDATION_ERROR,
      "Calculated new price exceeds maximum supported catalog limit (₹1,00,00,000.00).",
    );
  }
  return roundedPaise;
}

export function computePercentageChange(
  currentPaise: number,
  previousPaise: number,
): number | null {
  if (previousPaise === 0) {
    return null;
  }
  const diff = currentPaise - previousPaise;
  return Math.round((diff / previousPaise) * 10_000) / 100;
}
