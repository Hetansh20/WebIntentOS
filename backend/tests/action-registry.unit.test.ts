import { ACTION_IDS, type PermissionCode } from "@intentflow/shared";
import { describe, expect, it } from "vitest";
import {
  resolveActionInputBindings,
  validateActionBinding,
} from "../src/engines/action-registry/action-bindings.js";
import {
  createActionExecutionContext,
  createTrustedApprovalCapability,
} from "../src/engines/action-registry/action-context.js";
import {
  computeAggregatePlanCost,
  createActionCost,
} from "../src/engines/action-registry/action-cost.js";
import { ActionRegistry } from "../src/engines/action-registry/action-registry.js";
import { createActionRegistry } from "../src/engines/action-registry/action-registry.factory.js";
import { PermissionEngine } from "../src/engines/permissions/permission.engine.js";
import type { AuthenticatedUser } from "../src/engines/permissions/permission.types.js";
import type { PrismaClient } from "../src/generated/prisma/client.js";
import { buildBusinessServices } from "../src/modules/business.wiring.js";

function makeActor(
  role: "ADMIN" | "MANAGER" | "VIEWER",
  permissions: readonly PermissionCode[],
): AuthenticatedUser {
  return {
    userId: "11111111-1111-4111-8111-111111111111",
    email: `${role.toLowerCase()}@intentflow.local`,
    name: `${role} User`,
    role,
    permissions: [...permissions],
    sessionId: "22222222-2222-4222-8222-222222222222",
    sessionVersion: 1,
  };
}

function createTestRegistry(): ActionRegistry {
  const permissionEngine = new PermissionEngine();
  const services = buildBusinessServices(
    {} as PrismaClient,
    {
      permissionEngine,
    } as unknown as Parameters<typeof buildBusinessServices>[1],
  );
  return createActionRegistry(services, permissionEngine);
}

describe("Phase 06 Action Registry Unit & Security Suite", () => {
  it("registers all 14 canonical actions, freezes registry, and rejects unknown or duplicate actions", () => {
    const registry = createTestRegistry();
    expect(registry.isFrozen()).toBe(true);

    const listed = registry.list();
    expect(listed.length).toBe(14);
    for (const id of ACTION_IDS) {
      expect(registry.has(id)).toBe(true);
      expect(registry.get(id).id).toBe(id);
    }

    expect(() => registry.get("sql.execute")).toThrow(/Unregistered or invalid action/i);
    expect(() => registry.get("products.delete")).toThrow(/Unregistered or invalid action/i);
    expect(registry.has("arbitrary.exec")).toBe(false);

    // Frozen registry cannot accept new registrations
    expect(() => registry.register(registry.get("products.search"))).toThrow(/frozen/i);

    // Unfrozen registry rejects duplicate registration and invalid metadata
    const fresh = new ActionRegistry(new PermissionEngine());
    const sample = registry.get("products.search");
    fresh.register(sample);
    expect(() => fresh.register(sample)).toThrow(/Duplicate action registration/i);

    expect(() =>
      fresh.register({
        ...sample,
        id: "products.compare",
        cost: {
          baseCost: -1,
          databaseCost: 0,
          computationCost: 0,
          mutationCost: 0,
          interactionCost: 0,
          totalCost: -1,
        },
      }),
    ).toThrow(/metadata validation failed/i);

    expect(() =>
      fresh.register({
        ...sample,
        id: "products.compare",
        requiredPermissions: ["nonexistent:perm" as PermissionCode],
      }),
    ).toThrow(/unknown permission/i);

    expect(() =>
      fresh.register({
        ...sample,
        id: "products.update_price",
        sideEffect: "BUSINESS_MUTATION",
        approvalPolicy: "NOT_REQUIRED",
      }),
    ).toThrow(/approvalPolicy === 'REQUIRED'/i);

    expect(() =>
      fresh.register({
        ...sample,
        id: "reports.generate",
        sideEffect: "ARTIFACT_CREATION",
        idempotency: {
          policy: "NOT_REQUIRED",
          scopeDescription: "none",
          keyHeaderSupported: false,
        },
        retryPolicy: {
          retryable: true,
          maxAttempts: 2,
          retryableErrorCodes: ["ACTION_TIMEOUT"],
          backoffStrategy: "FIXED",
          backoffMs: 250,
          requiresStateVerificationBeforeRetry: false,
          requiresIdempotencyKey: false,
        },
      }),
    ).toThrow(/must not enable automatic retries/i);
  });

  it("strictly validates inputs and outputs, rejecting unknown fields, SQL-like keys, forged approval flags, and malformed outputs", () => {
    const registry = createTestRegistry();

    expect(() =>
      registry.validateInput("products.search", { q: "Serum", rawSql: "DROP TABLE products" }),
    ).toThrow(/Input validation failed/i);

    expect(() =>
      registry.validateInput("products.compare", { ids: ["not-a-uuid", "still-bad"] }),
    ).toThrow(/Input validation failed/i);

    expect(() =>
      registry.validateInput("products.update_price", {
        mode: "EXECUTE",
        confirmationId: "33333333-3333-4333-8333-333333333333",
        approved: true,
      }),
    ).toThrow(/Input validation failed/i);

    expect(() =>
      registry.validateOutput("products.compare", { products: [], comparisonSummary: {} }),
    ).toThrow(/Output contract validation failed/i);
  });

  it("validates typed port bindings and cost aggregation deterministically", () => {
    const registry = createTestRegistry();
    const searchDef = registry.get("products.search");
    const compareDef = registry.get("products.compare");

    // Valid port binding: products.search.productIds -> products.compare.ids
    expect(() =>
      validateActionBinding({
        sourceDefinition: searchDef,
        targetDefinition: compareDef,
        binding: { sourceStepId: "step-1", outputKey: "productIds", targetInputKey: "ids" },
      }),
    ).not.toThrow();

    // Incompatible port binding: NUMBER -> UUID_ARRAY
    expect(() =>
      validateActionBinding({
        sourceDefinition: searchDef,
        targetDefinition: compareDef,
        binding: { sourceStepId: "step-1", outputKey: "matchingCount", targetInputKey: "ids" },
      }),
    ).toThrow(/Incompatible binding types/i);

    // Resolve valid bindings cleanly & reject >10 items for products.compare
    const stepOutputs = new Map<
      string,
      { definition: typeof searchDef; output: Record<string, unknown> }
    >();
    const twoIds = ["11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222"];
    stepOutputs.set("step-1", {
      definition: searchDef,
      output: { productIds: twoIds, matchingCount: 2 },
    });

    const resolved = resolveActionInputBindings({
      targetDefinition: compareDef,
      baseInput: {},
      bindings: [{ sourceStepId: "step-1", outputKey: "productIds", targetInputKey: "ids" }],
      stepOutputs,
    });
    expect(resolved.ids).toEqual(twoIds);

    const elevenIds = Array.from(
      { length: 11 },
      (_, i) => `11111111-1111-4111-8111-1111111111${String(i).padStart(2, "0")}`,
    );
    stepOutputs.set("step-too-many", {
      definition: searchDef,
      output: { productIds: elevenIds },
    });
    expect(() =>
      resolveActionInputBindings({
        targetDefinition: compareDef,
        baseInput: {},
        bindings: [
          { sourceStepId: "step-too-many", outputKey: "productIds", targetInputKey: "ids" },
        ],
        stepOutputs,
      }),
    ).toThrow(/exceeds maxItems/i);

    const c1 = createActionCost({ baseCost: 1, databaseCost: 1, computationCost: 0 });
    const c2 = createActionCost({
      baseCost: 1,
      databaseCost: 2,
      computationCost: 1,
      mutationCost: 1,
    });
    expect(computeAggregatePlanCost([c1, c2])).toBe(7);
  });

  it("enforces role-aware discovery, dynamic permissions, AI-safe catalogue projection, and blocks unapproved EXECUTE mutations", async () => {
    const registry = createTestRegistry();
    const viewer = makeActor("VIEWER", ["products:read", "inventory:read", "orders:read"]);
    const manager = makeActor("MANAGER", [
      "products:read",
      "inventory:read",
      "suppliers:read",
      "orders:read",
      "payments:read",
      "purchase_orders:create",
      "reports:generate",
      "reports:export",
    ]);

    const viewerCatalogue = registry.getAiSafeCatalogueForActor(viewer);
    expect(viewerCatalogue.some((e) => e.id === "products.search")).toBe(true);
    expect(viewerCatalogue.some((e) => e.id === "products.update_price")).toBe(false);
    expect(viewerCatalogue.some((e) => e.id === "payments.analyze_failures")).toBe(false);

    // Serializable AI projection contains zero handlers or secrets
    const managerCatalogue = registry.getAiSafeCatalogueForActor(manager);
    const serialized = JSON.stringify(managerCatalogue);
    expect(serialized).not.toContain("handler");
    expect(
      managerCatalogue.find((e) => e.id === "purchase_orders.create_draft")?.availability,
    ).toBe("APPROVAL_REQUIRED");
    expect(managerCatalogue.find((e) => e.id === "reports.generate")?.availability).toBe(
      "CONDITIONAL_PERMISSION",
    );

    // Dynamic permission enforcement: manager lacks sales:read so SALES_SUMMARY report is denied
    expect(() =>
      registry.checkAuthorization("reports.generate", manager, {
        reportType: "SALES_SUMMARY",
        format: "CSV",
        filters: {},
      }),
    ).toThrow(/lacks required permission/i);

    // Supplier filter requires suppliers:read dynamically
    expect(() =>
      registry.checkAuthorization("products.search", viewer, {
        supplierId: "33333333-3333-4333-8333-333333333333",
      }),
    ).toThrow(/lacks required permission/i);

    // Approval-gated EXECUTE blocked without server-issued TrustedApprovalCapability
    const admin = makeActor("ADMIN", [
      "products:read",
      "products:update_price",
      "purchase_orders:create",
      "inventory:read",
      "suppliers:read",
    ]);
    const unapprovedCtx = createActionExecutionContext({
      actor: admin,
      correlationId: "corr-unapproved",
    });

    await expect(
      registry.execute(
        "products.update_price",
        { mode: "EXECUTE", confirmationId: "44444444-4444-4444-8444-444444444444" },
        unapprovedCtx,
      ),
    ).rejects.toThrow(/requires a trusted server-validated approval capability/i);

    // Forged/mismatched approval capability (wrong actionId) rejected
    const wrongActionCap = createTrustedApprovalCapability({
      confirmationId: "44444444-4444-4444-8444-444444444444",
      issuedToUserId: admin.userId,
      actionId: "purchase_orders.create_draft",
      expiresAtIso: new Date(Date.now() + 60_000).toISOString(),
    });
    await expect(
      registry.execute(
        "products.update_price",
        { mode: "EXECUTE", confirmationId: "44444444-4444-4444-8444-444444444444" },
        createActionExecutionContext({
          actor: admin,
          correlationId: "corr-wrong-cap",
          approvalCapability: wrongActionCap,
        }),
      ),
    ).rejects.toThrow(/does not match actor, action, or confirmationId/i);
  });
});
