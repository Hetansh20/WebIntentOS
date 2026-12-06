import { describe, expect, it } from "vitest";
import { istDateTimeInputToIso } from "./payment-date.js";

describe("istDateTimeInputToIso", () => {
  it("converts a local IST date-time input to its exact UTC instant", () => {
    expect(istDateTimeInputToIso("2026-11-25T17:30")).toBe("2026-11-25T12:00:00.000Z");
  });

  it("rejects malformed or impossible date-time values", () => {
    expect(() => istDateTimeInputToIso("2026-02-30T12:00")).toThrow("Invalid IST date-time value.");
  });
});
