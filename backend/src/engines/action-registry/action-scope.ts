import crypto from "node:crypto";
import { resolveDateWindow } from "../../business/date-range.js";

function normalizeValueForScope(value: unknown): unknown {
  if (value === undefined) {
    return undefined;
  }
  if (value === null || typeof value === "boolean" || typeof value === "number") {
    return value;
  }
  if (typeof value === "string") {
    return value.trim();
  }
  if (Array.isArray(value)) {
    const normalizedItems = value
      .map((item) => normalizeValueForScope(item))
      .filter((item) => item !== undefined);
    if (normalizedItems.every((item) => typeof item === "string")) {
      return [...new Set(normalizedItems as string[])].sort((a, b) => a.localeCompare(b));
    }
    return normalizedItems;
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort((a, b) =>
      a.localeCompare(b),
    )) {
      const normalized = normalizeValueForScope((value as Record<string, unknown>)[key]);
      if (normalized !== undefined) {
        out[key] = normalized;
      }
    }
    return out;
  }
  return String(value);
}

export interface CanonicalScopeOptions {
  excludePagination?: boolean;
  resolveRelativeDates?: boolean;
}

export function buildCanonicalScope(
  actionId: string,
  normalizedInput: Record<string, unknown>,
  options: CanonicalScopeOptions = {},
): { scope: Record<string, unknown>; fingerprint: string } {
  const inputCopy: Record<string, unknown> = { ...normalizedInput };

  if (options.excludePagination) {
    delete inputCopy.page;
    delete inputCopy.limit;
    delete inputCopy.sortBy;
    delete inputCopy.sortOrder;
  }

  if (
    options.resolveRelativeDates &&
    (inputCopy.from !== undefined || inputCopy.to !== undefined || inputCopy.lastDays !== undefined)
  ) {
    const resolved = resolveDateWindow({
      from: typeof inputCopy.from === "string" ? inputCopy.from : undefined,
      to: typeof inputCopy.to === "string" ? inputCopy.to : undefined,
      lastDays: typeof inputCopy.lastDays === "number" ? inputCopy.lastDays : undefined,
      referenceDate:
        typeof inputCopy.referenceDateIso === "string"
          ? new Date(inputCopy.referenceDateIso)
          : undefined,
    });
    inputCopy.resolvedFromUtc = resolved.from?.toISOString() ?? null;
    inputCopy.resolvedToUtc = resolved.to?.toISOString() ?? null;
    inputCopy.resolvedToExclusive = resolved.toExclusive;
  }

  const canonical = normalizeValueForScope({
    actionId,
    criteria: inputCopy,
  }) as Record<string, unknown>;

  const fingerprint = crypto.createHash("sha256").update(JSON.stringify(canonical)).digest("hex");

  return {
    scope: canonical,
    fingerprint,
  };
}
