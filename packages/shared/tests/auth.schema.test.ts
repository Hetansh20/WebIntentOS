import { describe, expect, it } from "vitest";
import {
  authenticatedUserSchema,
  authUserResponseSchema,
  csrfResponseSchema,
  isKnownPermissionCode,
  loginRequestSchema,
  logoutResponseSchema,
  PERMISSION_CODES,
  ROLE_CODES,
} from "../src/index.js";

describe("@intentflow/shared auth & permission schemas", () => {
  it("exports known roles and permissions", () => {
    expect(ROLE_CODES).toEqual(["ADMIN", "MANAGER", "VIEWER"]);
    expect(PERMISSION_CODES).toHaveLength(16);
    expect(isKnownPermissionCode("products:update_price")).toBe(true);
    expect(isKnownPermissionCode("unknown:perm")).toBe(false);
  });

  it("validates login requests and rejects empty or oversized credentials or extra fields", () => {
    const valid = loginRequestSchema.safeParse({
      email: "  admin@intentflow.demo ",
      password: "StrongDemoPassword123!",
    });
    expect(valid.success).toBe(true);
    if (valid.success) {
      expect(valid.data.email).toBe("admin@intentflow.demo");
    }

    expect(loginRequestSchema.safeParse({ email: "not-an-email", password: "abc" }).success).toBe(
      false,
    );
    expect(
      loginRequestSchema.safeParse({ email: "admin@intentflow.demo", password: "" }).success,
    ).toBe(false);
    expect(
      loginRequestSchema.safeParse({
        email: "admin@intentflow.demo",
        password: "a".repeat(73),
      }).success,
    ).toBe(false);
    expect(
      loginRequestSchema.safeParse({
        email: "admin@intentflow.demo",
        password: "Password123!",
        role: "ADMIN",
      }).success,
    ).toBe(false);
  });

  it("validates auth/me, csrf, and logout response contracts strictly", () => {
    const userPayload = {
      id: "11111111-1111-4111-8111-111111111111",
      name: "Aarav Mehta",
      email: "admin@intentflow.demo",
      role: "ADMIN",
      permissions: ["products:read", "products:update_price"],
    };
    expect(authenticatedUserSchema.safeParse(userPayload).success).toBe(true);
    expect(
      authenticatedUserSchema.safeParse({ ...userPayload, passwordHash: "$2b$12$secret" }).success,
    ).toBe(false);

    expect(
      authUserResponseSchema.safeParse({
        ok: true,
        correlationId: "corr-1",
        data: { user: userPayload },
      }).success,
    ).toBe(true);

    expect(
      csrfResponseSchema.safeParse({
        ok: true,
        correlationId: "corr-2",
        data: { csrfToken: "v1.nonce.scope.123.sig" },
      }).success,
    ).toBe(true);

    expect(
      logoutResponseSchema.safeParse({
        ok: true,
        correlationId: "corr-3",
        data: { loggedOut: true },
      }).success,
    ).toBe(true);
  });
});
