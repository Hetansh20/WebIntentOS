import { describe, expect, it } from "vitest";
import type { AuthenticatedUser } from "../src/engines/permissions/permission.types.js";
import {
  getMissingPermissionsForAction,
  projectHistoricalBusinessData,
  sanitizeHistoricalActionPayload,
} from "../src/engines/audit/historical-data-auth.js";

const limitedActor: AuthenticatedUser = {
  userId: "00000000-0000-4000-8000-000000000001",
  sessionId: "00000000-0000-4000-8000-000000000002",
  name: "Limited",
  email: "limited@intentflow.demo",
  role: "VIEWER",
  permissions: ["workflows:read_own"],
};

function nestedValue(depth: number, value: unknown): unknown {
  let result = value;
  for (let index = 0; index < depth; index += 1) {
    result = { data: result };
  }
  return result;
}

describe("historical business-data authorization", () => {
  it("replaces sensitive values beyond the projection depth limit", () => {
    const projected = projectHistoricalBusinessData(
      limitedActor,
      nestedValue(22, { paymentReference: "sensitive-payment-marker" }),
    );
    const supplierProjected = projectHistoricalBusinessData(
      limitedActor,
      nestedValue(22, { supplierName: "sensitive-supplier-marker" }),
    );

    expect(JSON.stringify(projected)).not.toContain("sensitive-payment-marker");
    expect(JSON.stringify(projected)).toContain('"restricted":true');
    expect(JSON.stringify(supplierProjected)).not.toContain("sensitive-supplier-marker");
    expect(JSON.stringify(supplierProjected)).toContain('"restricted":true');
  });

  it("fails closed for missing, null, empty, and unknown action identities", () => {
    for (const actionId of [undefined, null, "", "   ", "future.unregistered_action"]) {
      expect(
        sanitizeHistoricalActionPayload({
          actor: limitedActor,
          actionId,
          payload: { result: "sensitive-unidentified-marker" },
        }),
      ).toMatchObject({ restricted: true });
    }

    expect(getMissingPermissionsForAction(limitedActor, undefined)).toContain(
      "UNKNOWN_ACTION_HISTORICAL_RESTRICTED",
    );
  });

  it("restricts deep arrays, excessive collections, and oversized output", () => {
    const deepArray = nestedValue(22, [[{ paymentId: "sensitive-array-marker" }]]);
    const oversizedArray = Array.from({ length: 501 }, (_, index) => ({
      value: `sensitive-array-${index}`,
    }));
    const oversizedObject = Object.fromEntries(
      Array.from({ length: 201 }, (_, index) => [`key-${index}`, `sensitive-key-${index}`]),
    );
    const oversizedString = { details: "sensitive-long-marker".repeat(500) };

    for (const value of [deepArray, oversizedArray, oversizedObject, oversizedString]) {
      const projected = projectHistoricalBusinessData(limitedActor, value);
      expect(JSON.stringify(projected)).not.toMatch(/sensitive-(array|key|long)-marker/);
      expect(JSON.stringify(projected)).toContain('"restricted":true');
    }
  });

  it("redacts restricted business fields nested beneath generic keys", () => {
    const projected = projectHistoricalBusinessData(limitedActor, {
      results: {
        observedState: {
          items: [{ failureCode: "sensitive-failure-code", supplierEmail: "sensitive@email" }],
        },
      },
    });

    const serialized = JSON.stringify(projected);
    expect(serialized).not.toContain("sensitive-failure-code");
    expect(serialized).not.toContain("sensitive@email");
  });

  it("preserves authorized action payloads and harmless workflow metadata", () => {
    const actor: AuthenticatedUser = {
      ...limitedActor,
      permissions: ["workflows:read_own", "payments:read"],
    };
    const payload = {
      status: "COMPLETED",
      payments: [{ paymentId: "PAY-1", failureCode: "BANK_DECLINED" }],
    };

    expect(
      sanitizeHistoricalActionPayload({
        actor,
        actionId: "payments.search",
        payload,
      }),
    ).toEqual(payload);
    expect(projectHistoricalBusinessData(limitedActor, { status: "COMPLETED" })).toEqual({
      status: "COMPLETED",
    });
  });
});
