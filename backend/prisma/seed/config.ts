import "dotenv/config";

export const SEED_VERSION = "1.0.0";
export const SEED_PRNG_SEED = 20261202;
export const DEFAULT_REFERENCE_DATE_ISO = "2026-12-02T12:00:00.000Z";

export function getSeedReferenceDate(): Date {
  const raw = process.env.SEED_REFERENCE_DATE ?? DEFAULT_REFERENCE_DATE_ISO;
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) {
    throw new Error(`Invalid SEED_REFERENCE_DATE: ${raw}`);
  }
  return parsed;
}

export function assertSafeSeedEnvironment(): void {
  if (process.env.NODE_ENV === "production" && process.env.ALLOW_PROD_SEED !== "true") {
    throw new Error(
      "Refusing to run seed script in NODE_ENV=production without ALLOW_PROD_SEED=true.",
    );
  }
}

/**
 * Deterministic 32-bit PRNG (Mulberry32) so seeded records are reproducible.
 */
export function createPrng(seed: number = SEED_PRNG_SEED): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function randomInt(rng: () => number, min: number, max: number): number {
  return Math.floor(rng() * (max - min + 1)) + min;
}

export function pickOne<T>(rng: () => number, items: readonly T[]): T {
  const item = items[Math.floor(rng() * items.length)];
  if (item === undefined) {
    throw new Error("pickOne called with empty array");
  }
  return item;
}

/**
 * Exact integer-paise to "INR decimal(12,2)" string conversion without IEEE-754 float math.
 */
export function paiseToInrString(paise: number): string {
  if (!Number.isSafeInteger(paise) || paise < 0) {
    throw new Error(`Invalid nonnegative integer paise amount: ${paise}`);
  }
  const rupees = Math.floor(paise / 100);
  const rem = paise % 100;
  return `${rupees}.${String(rem).padStart(2, "0")}`;
}

/**
 * Converts an Asia/Kolkata wall-clock timestamp into a UTC Date.
 */
export function istToUtcDate(
  year: number,
  month1Based: number,
  day: number,
  hour = 12,
  minute = 0,
  second = 0,
): Date {
  const utcMs = Date.UTC(year, month1Based - 1, day, hour, minute, second) - 330 * 60 * 1000;
  return new Date(utcMs);
}
