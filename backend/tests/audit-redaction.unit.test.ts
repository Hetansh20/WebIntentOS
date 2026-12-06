import { describe, expect, it } from "vitest";
import { redactAuditValue } from "../src/engines/audit/audit-redaction.js";

describe("Audit redaction", () => {
  it("redacts nested secrets and bounds untrusted metadata", () => {
    const result = redactAuditValue({
      password: "password-value",
      nested: {
        csrfToken: "csrf-value",
        geminiApiKey: "key-value",
        safe: "visible",
      },
      content: "x".repeat(5000),
    }) as Record<string, unknown>;

    expect(result.password).toBe("[REDACTED]");
    expect((result.nested as Record<string, unknown>).safe).toBe("visible");
    expect((result.nested as Record<string, unknown>).csrfToken).toBe("[REDACTED]");
    expect((result.nested as Record<string, unknown>).geminiApiKey).toBe("[REDACTED]");
    expect(String(result.content)).toContain("[TRUNCATED]");
  });
});
