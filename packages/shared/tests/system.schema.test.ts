import { describe, expect, it } from "vitest";
import {
  apiErrorResponseSchema,
  healthResponseSchema,
  readinessResponseSchema,
} from "../src/index.js";

describe("@intentflow/shared system schemas", () => {
  it("validates a valid health response", () => {
    const parsed = healthResponseSchema.safeParse({
      ok: true,
      correlationId: "req-123",
      data: {
        service: "intentflow-api",
        status: "ok",
        version: "0.1.0",
        timestamp: "2026-12-02T13:00:00.000Z",
      },
    });
    expect(parsed.success).toBe(true);
  });

  it("rejects invalid health responses and unexpected fields", () => {
    const missingVersion = healthResponseSchema.safeParse({
      ok: true,
      correlationId: "req-123",
      data: {
        service: "intentflow-api",
        status: "ok",
        timestamp: "2026-12-02T13:00:00.000Z",
      },
    });
    expect(missingVersion.success).toBe(false);

    const extraField = healthResponseSchema.safeParse({
      ok: true,
      correlationId: "req-123",
      data: {
        service: "intentflow-api",
        status: "ok",
        version: "0.1.0",
        timestamp: "2026-12-02T13:00:00.000Z",
        secret: "should-not-pass",
      },
    });
    expect(extraField.success).toBe(false);
  });

  it("validates ready and unavailable readiness responses", () => {
    const ready = readinessResponseSchema.safeParse({
      ok: true,
      correlationId: "req-456",
      data: {
        status: "ready",
        checks: { database: "connected" },
      },
    });
    expect(ready.success).toBe(true);

    const unavailable = readinessResponseSchema.safeParse({
      ok: false,
      correlationId: "req-789",
      data: {
        status: "not_ready",
        checks: { database: "unavailable" },
      },
      error: {
        code: "DATABASE_UNAVAILABLE",
        message: "Database unavailable.",
      },
    });
    expect(unavailable.success).toBe(true);
  });

  it("rejects malformed readiness and error responses", () => {
    const badReadiness = readinessResponseSchema.safeParse({
      ok: true,
      correlationId: "req-000",
      data: {
        status: "ready",
        checks: { database: "unavailable" },
      },
    });
    expect(badReadiness.success).toBe(false);

    const badError = apiErrorResponseSchema.safeParse({
      ok: false,
      correlationId: "req-000",
      error: { code: "" },
    });
    expect(badError.success).toBe(false);
  });
});
