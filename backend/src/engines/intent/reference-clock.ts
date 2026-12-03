import { BUSINESS_TIMEZONE } from "../../business/date-range.js";

export interface ReferenceClock {
  now(): Date;
}

export class SystemReferenceClock implements ReferenceClock {
  now(): Date {
    return new Date();
  }
}

export class FixedReferenceClock implements ReferenceClock {
  private readonly fixedInstant: Date;

  constructor(instant: Date | string) {
    const d = typeof instant === "string" ? new Date(instant) : new Date(instant.getTime());
    if (Number.isNaN(d.getTime())) {
      throw new Error("FixedReferenceClock requires a valid Date or ISO timestamp.");
    }
    this.fixedInstant = d;
  }

  now(): Date {
    return new Date(this.fixedInstant.getTime());
  }
}

export interface CapturedReferenceInstant {
  readonly instant: Date;
  readonly iso: string;
  readonly timezone: typeof BUSINESS_TIMEZONE;
}

export function captureReferenceInstant(clock: ReferenceClock): CapturedReferenceInstant {
  const captured = clock.now();
  if (Number.isNaN(captured.getTime())) {
    throw new Error("ReferenceClock returned an invalid Date.");
  }
  const frozenDate = new Date(captured.getTime());
  return Object.freeze({
    instant: frozenDate,
    iso: frozenDate.toISOString(),
    timezone: BUSINESS_TIMEZONE,
  });
}
