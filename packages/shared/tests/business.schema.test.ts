import { describe, expect, it } from "vitest";
import {
  idempotencyKeySchema,
  inventoryAdjustmentRequestSchema,
  listProductsQuerySchema,
  paymentFailureAnalysisRequestSchema,
  pricePreviewRequestSchema,
  purchaseOrderPreviewRequestSchema,
  reportGenerateRequestSchema,
  salesCompareRequestSchema,
} from "../src/index.js";

describe("@intentflow/shared Phase 04 business schemas", () => {
  it("validates pagination, sort allowlists, and rejects excessive page size or unknown fields", () => {
    const valid = listProductsQuerySchema.safeParse({
      page: "2",
      limit: "25",
      sortBy: "priceInr",
      sortOrder: "desc",
      isPremium: "true",
    });
    expect(valid.success).toBe(true);
    if (valid.success) {
      expect(valid.data.page).toBe(2);
      expect(valid.data.limit).toBe(25);
      expect(valid.data.isPremium).toBe(true);
    }

    expect(listProductsQuerySchema.safeParse({ limit: 101 }).success).toBe(false);
    expect(listProductsQuerySchema.safeParse({ page: 0 }).success).toBe(false);
    expect(listProductsQuerySchema.safeParse({ sortBy: "passwordHash" }).success).toBe(false);
    expect(listProductsQuerySchema.safeParse({ unknownFilter: "1" }).success).toBe(false);
  });

  it("enforces strict selection and bounds on price preview and inventory adjustment contracts", () => {
    expect(
      pricePreviewRequestSchema.safeParse({
        selection: { categorySlug: "skincare", isPremium: true, activeOnly: true },
        operation: "PERCENTAGE_INCREASE",
        percentage: 10,
      }).success,
    ).toBe(true);

    // Missing category/product selection
    expect(
      pricePreviewRequestSchema.safeParse({
        selection: { isPremium: true },
        operation: "PERCENTAGE_INCREASE",
        percentage: 10,
      }).success,
    ).toBe(false);

    // Invalid >95% adjustment
    expect(
      pricePreviewRequestSchema.safeParse({
        selection: { categorySlug: "skincare" },
        operation: "PERCENTAGE_DECREASE",
        percentage: 99,
      }).success,
    ).toBe(false);

    // Missing targetPriceInr for EXPLICIT_PRICE
    expect(
      pricePreviewRequestSchema.safeParse({
        selection: { productIds: ["11111111-1111-4111-8111-111111111111"] },
        operation: "EXPLICIT_PRICE",
      }).success,
    ).toBe(false);

    expect(
      inventoryAdjustmentRequestSchema.safeParse({
        productId: "11111111-1111-4111-8111-111111111111",
        mode: "ADJUSTMENT_DELTA",
        quantity: 15,
        expectedVersion: 1,
        reason: "Manual cycle count reconciliation",
      }).success,
    ).toBe(true);
  });

  it("validates payment failure, sales comparison, PO preview, idempotency, and report schemas", () => {
    expect(
      paymentFailureAnalysisRequestSchema.safeParse({
        amountOperator: "GT",
        thresholdAmountInr: 5000,
        lastDays: 7,
      }).success,
    ).toBe(true);

    expect(
      salesCompareRequestSchema.safeParse({
        periodA: { label: "Oct 2026", from: "2026-10-01", to: "2026-10-31" },
        periodB: { label: "Nov 2026", from: "2026-11-01", to: "2026-11-30" },
        topLimit: 5,
      }).success,
    ).toBe(true);

    // targetStock < threshold rejected
    expect(
      purchaseOrderPreviewRequestSchema.safeParse({
        threshold: 20,
        targetStock: 10,
      }).success,
    ).toBe(false);

    expect(
      reportGenerateRequestSchema.safeParse({
        reportType: "FAILED_PAYMENTS",
        format: "CSV",
        filters: { amountOperator: "GT", thresholdAmountInr: 5000, lastDays: 7 },
      }).success,
    ).toBe(true);

    expect(
      reportGenerateRequestSchema.safeParse({
        reportType: "ARBITRARY_SQL",
        format: "CSV",
      }).success,
    ).toBe(false);

    expect(idempotencyKeySchema.safeParse("idem-key-123456").success).toBe(true);
    expect(idempotencyKeySchema.safeParse("short").success).toBe(false);
  });
});
