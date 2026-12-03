import { ACTION_IDS, type PermissionCode } from "@intentflow/shared";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  resolveActionInputBindings,
  validateActionBinding,
} from "../src/engines/action-registry/action-bindings.js";
import * as ActionContextModule from "../src/engines/action-registry/action-context.js";
import { createActionExecutionContext } from "../src/engines/action-registry/action-context.js";
import {
  computeAggregatePlanCost,
  createActionCost,
} from "../src/engines/action-registry/action-cost.js";
import { ActionRegistry } from "../src/engines/action-registry/action-registry.js";
import { createActionRegistry } from "../src/engines/action-registry/action-registry.factory.js";
import { buildCanonicalScope } from "../src/engines/action-registry/action-scope.js";
import { defineAction } from "../src/engines/action-registry/action.types.js";
import { verifyRegistryStaticIntegrity } from "../src/engines/action-registry/verify-registry.js";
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

function createTestRegistry(withBypassResolverActor?: AuthenticatedUser): ActionRegistry {
  const permissionEngine = new PermissionEngine();
  const services = buildBusinessServices(
    {} as PrismaClient,
    {
      permissionEngine,
    } as unknown as Parameters<typeof buildBusinessServices>[1],
  );
  return createActionRegistry(services, permissionEngine, {
    ...(withBypassResolverActor
      ? {
          executionContextResolver: {
            resolveExecutionContext: async (ctx) => ({
              ...ctx,
              actor: withBypassResolverActor,
            }),
          },
        }
      : {}),
  });
}

describe("Phase 06-V Action Registry Unit, Immutability, Scope & Binding Suite", () => {
  it("IF-022: registers all 14 canonical actions, passes graph integrity, and freezes registry", () => {
    const registry = createTestRegistry();
    expect(registry.isFrozen()).toBe(true);
    const integrity = verifyRegistryStaticIntegrity(registry);
    expect(integrity.registeredCount).toBe(14);
    expect(integrity.dependencyEdgesChecked).toBe(7);

    for (const id of ACTION_IDS) {
      expect(registry.has(id)).toBe(true);
      expect(registry.getPublicMetadata(id).id).toBe(id);
    }

    expect(() => registry.getPublicMetadata("sql.execute")).toThrow(/Unregistered or invalid/i);
    expect(() => registry.getPublicMetadata("products.delete")).toThrow(/Unregistered or invalid/i);
    expect(() =>
      registry.register(
        defineAction({
          id: "products.search",
          version: 1,
          title: "Late Registration",
          description: "Should fail because registry is frozen.",
          category: "PRODUCTS",
          inputSchema: z.object({}).strict(),
          outputSchema: z.object({}).strict(),
          requiredPermissions: ["products:read"],
          riskLevel: "LOW",
          sideEffect: "READ_ONLY",
          approvalPolicy: "NOT_REQUIRED",
          preconditions: [],
          effects: [],
          inputPorts: [],
          outputPorts: [],
          dependencies: [],
          cost: createActionCost({ baseCost: 1, databaseCost: 0, computationCost: 0 }),
          timeoutMs: 1000,
          retryPolicy: {
            retryable: false,
            maxAttempts: 1,
            retryableErrorCodes: [],
            backoffStrategy: "NONE",
            backoffMs: 0,
            requiresStateVerificationBeforeRetry: false,
            requiresIdempotencyKey: false,
          },
          idempotency: {
            policy: "NOT_REQUIRED",
            scopeDescription: "None",
            keyHeaderSupported: false,
          },
          verification: {
            strategy: "FILTER_SCHEMA_CHECK",
            mutatesState: false,
            readbackChecks: ["ok"],
          },
          businessServiceName: "Test",
          handler: async () => ({}),
        }),
      ),
    ).toThrow(/frozen/i);
  });

  it("IF-015: enforces deep metadata immutability, defensive cloning, and handler encapsulation", () => {
    const permissionEngine = new PermissionEngine();
    const customRegistry = new ActionRegistry(permissionEngine);

    const originalPermissions: PermissionCode[] = ["products:read"];
    const originalScopeKeys = ["q"];
    const originalCost = createActionCost({ baseCost: 1, databaseCost: 1, computationCost: 0 });
    const originalRetry = {
      retryable: true,
      maxAttempts: 2,
      retryableErrorCodes: ["ACTION_TIMEOUT"],
      backoffStrategy: "FIXED" as const,
      backoffMs: 250,
      requiresStateVerificationBeforeRetry: false,
      requiresIdempotencyKey: false,
    };

    customRegistry.register(
      defineAction({
        id: "products.search",
        version: 1,
        title: "Encapsulated Search",
        description: "Tests deep cloning and immutability of registered action metadata.",
        category: "PRODUCTS",
        inputSchema: z.object({ q: z.string().optional() }).strict(),
        outputSchema: z.object({ ok: z.boolean() }).strict(),
        requiredPermissions: originalPermissions,
        riskLevel: "LOW",
        sideEffect: "READ_ONLY",
        approvalPolicy: "NOT_REQUIRED",
        preconditions: [],
        effects: [
          {
            factType: "PRODUCTS_RESOLVED",
            scopeKeys: originalScopeKeys,
            description: "Products resolved.",
          },
        ],
        inputPorts: [{ key: "q", type: "STRING", required: false, description: "Query" }],
        outputPorts: [{ key: "productIds", type: "PRODUCT_ID_LIST", description: "IDs" }],
        dependencies: [],
        cost: originalCost,
        timeoutMs: 5000,
        retryPolicy: originalRetry,
        idempotency: {
          policy: "NOT_REQUIRED",
          scopeDescription: "Read-only",
          keyHeaderSupported: false,
        },
        verification: {
          strategy: "FILTER_SCHEMA_CHECK",
          mutatesState: false,
          readbackChecks: ["ok"],
        },
        businessServiceName: "TestService",
        handler: async () => ({ ok: true }),
      }),
    );

    // Mutate original objects after registration
    originalPermissions.push("users:manage");
    originalScopeKeys.push("mutatedKey");
    expect(() => {
      (originalCost as { totalCost: number }).totalCost = 999;
    }).toThrow();
    originalRetry.maxAttempts = 5;

    const meta = customRegistry.getPublicMetadata("products.search");
    expect(meta.requiredPermissions).toEqual(["products:read"]);
    expect(meta.effects[0]?.scopeKeys).toEqual(["q"]);
    expect(meta.cost.totalCost).toBe(2);
    expect(meta.retryPolicy.maxAttempts).toBe(2);
    expect((customRegistry as unknown as Record<string, unknown>).get).toBeUndefined();
    expect((meta as unknown as Record<string, unknown>).handler).toBeUndefined();

    // Mutating returned metadata must not affect subsequent reads or authorization
    meta.requiredPermissions.push("users:manage");
    meta.retryPolicy.maxAttempts = 5;
    meta.cost.totalCost = 999;
    meta.effects[0]?.scopeKeys.push("tampered");
    meta.dependencies.push({
      actionId: "orders.search",
      optional: false,
      outputPortKey: "orderIds",
      targetInputKey: "q",
      compatibleTypes: ["STRING"],
    });

    const metaAfter = customRegistry.getPublicMetadata("products.search");
    expect(metaAfter.requiredPermissions).toEqual(["products:read"]);
    expect(metaAfter.retryPolicy.maxAttempts).toBe(2);
    expect(metaAfter.cost.totalCost).toBe(2);
    expect(metaAfter.effects[0]?.scopeKeys).toEqual(["q"]);
    expect(metaAfter.dependencies).toEqual([]);
  });

  it("IF-014 & IF-021: removes unrestricted capability issuance and blocks autonomous EXECUTE in Phase 06-V", async () => {
    // Unrestricted capability factory must not be exported in production module
    expect(
      (ActionContextModule as Record<string, unknown>).createTrustedApprovalCapability,
    ).toBeUndefined();
    expect((ActionContextModule as Record<string, unknown>).TRUSTED_APPROVAL_BRAND).toBeUndefined();

    const admin = makeActor("ADMIN", ["products:read", "products:update_price"]);
    const registry = createTestRegistry(admin);
    const ctx = createActionExecutionContext({
      actor: admin,
      correlationId: "corr-if014",
      idempotencyKey: "idem-if014-1",
      approvalEvidenceId: "forged-approval-id",
    });

    // Plain JSON or arbitrary confirmationId cannot execute autonomous mutation
    await expect(
      registry.execute(
        "products.update_price",
        {
          mode: "EXECUTE",
          confirmationId: "33333333-3333-4333-8333-333333333333",
        },
        ctx,
      ),
    ).rejects.toThrow(/Phase 10 WorkflowApproval engine/i);
  });

  it("IF-001: fails closed when no database ExecutionContextResolver is attached", async () => {
    const registry = createTestRegistry();
    const admin = makeActor("ADMIN", ["products:read"]);
    const ctx = createActionExecutionContext({
      actor: admin,
      correlationId: "corr-fail-closed",
    });

    await expect(registry.execute("products.search", {}, ctx)).rejects.toThrow(/failed closed/i);
  });

  it("IF-017: produces distinct canonical scope fingerprints for different filters/dates and identical for equivalent inputs", () => {
    const s1 = buildCanonicalScope(
      "products.search",
      {
        supplierId: "11111111-1111-4111-8111-111111111111",
        minPriceInr: 500,
        page: 1,
        limit: 20,
      },
      { excludePagination: true },
    );

    const s2 = buildCanonicalScope(
      "products.search",
      {
        supplierId: "22222222-2222-4222-8222-222222222222",
        minPriceInr: 500,
        page: 2,
        limit: 50,
      },
      { excludePagination: true },
    );

    const s1Page2 = buildCanonicalScope(
      "products.search",
      {
        minPriceInr: 500,
        supplierId: "11111111-1111-4111-8111-111111111111",
        page: 2,
        limit: 50,
      },
      { excludePagination: true },
    );

    expect(s1.fingerprint).not.toBe(s2.fingerprint);
    expect(s1.fingerprint).toBe(s1Page2.fingerprint);

    const d1 = buildCanonicalScope(
      "payments.analyze_failures",
      {
        lastDays: 7,
        referenceDateIso: "2026-12-01T12:00:00.000Z",
      },
      { resolveRelativeDates: true },
    );
    const d2 = buildCanonicalScope(
      "payments.analyze_failures",
      {
        lastDays: 7,
        referenceDateIso: "2026-12-02T12:00:00.000Z",
      },
      { resolveRelativeDates: true },
    );
    expect(d1.fingerprint).not.toBe(d2.fingerprint);
  });

  it("IF-018: enforces domain-aware port compatibility and rejects unsafe bindings & prototype keys", () => {
    const registry = createTestRegistry();
    const productsSearchMeta = registry.getPublicMetadata("products.search");
    const reportsExportMeta = registry.getPublicMetadata("reports.export");
    const suppliersResolveMeta = registry.getPublicMetadata("suppliers.resolve");
    const paymentsAnalyzeMeta = registry.getPublicMetadata("payments.analyze_failures");
    const reportsGenerateMeta = registry.getPublicMetadata("reports.generate");

    // Product IDs cannot bind into Report ID port
    expect(() =>
      validateActionBinding({
        sourceMetadata: productsSearchMeta,
        targetMetadata: reportsExportMeta,
        binding: {
          sourceStepId: "step-1",
          outputKey: "productIds",
          targetInputKey: "reportId",
        },
      }),
    ).toThrow(/Incompatible binding types/i);

    // Prototype pollution property names rejected
    expect(() =>
      resolveActionInputBindings({
        targetMetadata: reportsExportMeta,
        baseInput: {},
        bindings: [
          {
            sourceStepId: "step-1",
            outputKey: "__proto__",
            targetInputKey: "reportId",
          },
        ],
        stepOutputs: new Map([
          [
            "step-1",
            {
              metadata: reportsGenerateMeta,
              output: { reportId: "11111111-1111-4111-8111-111111111111" },
            },
          ],
        ]),
      }),
    ).toThrow(/Unsafe/i);

    // Duplicate target bindings rejected
    expect(() =>
      resolveActionInputBindings({
        targetMetadata: suppliersResolveMeta,
        baseInput: {},
        bindings: [
          { sourceStepId: "step-1", outputKey: "productIds", targetInputKey: "productIds" },
          { sourceStepId: "step-1", outputKey: "productIds", targetInputKey: "productIds" },
        ],
        stepOutputs: new Map([
          [
            "step-1",
            {
              metadata: productsSearchMeta,
              output: { productIds: ["11111111-1111-4111-8111-111111111111"] },
            },
          ],
        ]),
      }),
    ).toThrow(/Duplicate binding/i);

    // Valid domain-aware binding: payments.analyze_failures.reportFilter -> reports.generate.filters
    const resolved = resolveActionInputBindings({
      targetMetadata: reportsGenerateMeta,
      baseInput: { reportType: "FAILED_PAYMENTS", format: "CSV" },
      bindings: [
        {
          sourceStepId: "step-analyze",
          outputKey: "reportFilter",
          targetInputKey: "filters",
        },
      ],
      stepOutputs: new Map([
        [
          "step-analyze",
          {
            metadata: paymentsAnalyzeMeta,
            output: {
              reportFilter: {
                amountOperator: "GT",
                thresholdAmountInr: 5000,
                lastDays: 7,
              },
            },
          },
        ],
      ]),
      validateResolvedTargetInput: (input) => registry.validateInput("reports.generate", input),
    });

    expect(resolved.reportType).toBe("FAILED_PAYMENTS");
    expect((resolved.filters as { thresholdAmountInr: number }).thresholdAmountInr).toBe(5000);
  });

  it("IF-023: accurately classifies AI-safe catalogue availability and executionReadiness", () => {
    const registry = createTestRegistry();
    const admin = makeActor("ADMIN", [
      "products:read",
      "products:update_price",
      "reports:export",
      "payments:read",
    ]);
    const entries = new Map(
      registry
        .getAiSafeCatalogueForActor(admin, { includeUnavailable: true })
        .map((e) => [e.id, e]),
    );

    expect(entries.get("products.update_price")?.availability).toBe("APPROVAL_AND_PHASE_BLOCKED");
    expect(
      entries.get("products.update_price")?.executionReadiness.autonomousMutationBlockedByPhase,
    ).toBe(true);
    expect(entries.get("reports.export")?.availability).toBe("OWNERSHIP_OR_DYNAMIC_CHECK_REQUIRED");
    expect(entries.get("reports.export")?.executionReadiness.requiresResourceOwnershipCheck).toBe(
      true,
    );
    expect(entries.get("products.search")?.availability).toBe("CONDITIONAL_PERMISSION");
    expect(entries.get("payments.analyze_failures")?.availability).toBe("AVAILABLE");
    expect(entries.get("sales.get_summary")?.availability).toBe("UNAVAILABLE");
  });

  it("computes deterministic heuristic plan costs", () => {
    const registry = createTestRegistry();
    const total = computeAggregatePlanCost([
      registry.getPublicMetadata("payments.analyze_failures").cost,
      registry.getPublicMetadata("reports.generate").cost,
    ]);
    expect(total).toBe(7);
  });
});
