import "dotenv/config";
import { createHash } from "node:crypto";
import { execSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { chromium, type Browser, type Page } from "playwright";
import {
  type BenchmarkReportDto,
  type BenchmarkScenarioSummaryDto,
  type BenchmarkTrialDto,
  type InteractionTraceEntryDto,
  type InteractionTraceType,
  type ProviderIntentOutput,
} from "@intentflow/shared";
import { seedCatalog } from "../prisma/seed/catalog.seed.js";
import { seedRbac } from "../prisma/seed/rbac.seed.js";
import { seedSales } from "../prisma/seed/sales.seed.js";
import { computeSha256Hex, serializeToCsv, type CsvColumnDef } from "../src/business/csv.js";
import { buildPrismaTimestampFilter, resolveDateWindow } from "../src/business/date-range.js";
import {
  computePercentageChange,
  decimalToPaise,
  paiseToInrString,
  signedPaiseToDeltaString,
} from "../src/business/money.js";
import { createApp } from "../src/app.js";
import { parseAiEnv, type AuthEnvConfig } from "../src/config/env.js";
import { closeDatabase, getPrismaClient, initDatabasePool } from "../src/database/client.js";
import { benchmarkValuesEqual } from "../src/modules/benchmarks/benchmark-equality.js";
import {
  BENCHMARK_FIXTURE_IDENTITY,
  BENCHMARK_REFERENCE_CLOCK_ISO,
  EXPECTED_FAILED_PAYMENT_BREAKDOWN,
  EXPECTED_FAILED_PAYMENT_REFS,
  EXPECTED_FAILED_PAYMENT_ROWS,
  EXPECTED_FAILED_PAYMENT_TOTAL_PAISE,
} from "../src/modules/benchmarks/benchmark-canonical-fixture.js";
import {
  validatePaymentCsvRows,
  type ExpectedPaymentCsvRow,
  type PaymentCsvEvidenceRow,
} from "../src/modules/benchmarks/benchmark-payment-csv.js";
import {
  assertConnectedTestDatabaseIdentity,
  assertSafeTestDatabaseUrl,
} from "../src/database/test-db-guard.js";
import { loadEvaluationCases } from "../src/engines/intent/evaluation.js";
import type { IntentProvider } from "../src/engines/intent/providers/intent-provider.js";
import { FixedReferenceClock } from "../src/engines/intent/reference-clock.js";
import { AuthRepository } from "../src/modules/auth/auth.repository.js";
import { validateBenchmarkReportSemantic } from "../src/modules/benchmarks/benchmark-validator.js";
import { PasswordService } from "../src/security/password.service.js";
import { closeHttpServer, listenHttpServer } from "./test-server-lifecycle.js";

const EDGE_PATH = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const FRONTEND_DIST = path.resolve(process.cwd(), "..", "frontend", "dist");
const BENCHMARK_DIR = path.resolve(process.cwd(), "..", "docs", "benchmarks");
const TRIALS_PER_METHOD = 3;
const REFERENCE_CLOCK_ISO = BENCHMARK_REFERENCE_CLOCK_ISO;
const PAYMENT_WINDOW_START_ISO = "2026-11-25T12:00:00.000Z";
const PAYMENT_WINDOW_END_ISO = REFERENCE_CLOCK_ISO;

const AUTH_CFG: AuthEnvConfig = {
  jwtSecret: "phase15_benchmark_jwt_secret_32plus_chars",
  csrfSecret: "phase15_benchmark_csrf_secret_32plus_chars",
  jwtIssuer: "intentflow-api",
  jwtAudience: "intentflow-web",
  jwtExpiresInSeconds: 3600,
  sessionTtlSeconds: 3600,
  bcryptRounds: 10,
  cookieSecure: false,
  authRateLimitMax: 500,
  authRateLimitWindowMs: 60_000,
};

function getGitSha(): string {
  return execSync("git rev-parse HEAD", { encoding: "utf8" }).trim();
}

function getSourcePatchSha256(): string {
  const repoRoot = path.resolve(process.cwd(), "..");
  const status = execSync("git status --porcelain --untracked-files=all", {
    cwd: repoRoot,
    encoding: "utf8",
  });
  const sourcePaths = status
    .split(/\r?\n/)
    .filter((line) => line.length >= 4)
    .map((line) => line.slice(3).replace(/\\/g, "/"))
    .filter((relativePath) =>
      /^(?:(?:backend|frontend|packages)\/.+\.(?:cjs|css|html|js|json|mjs|prisma|sql|ts|tsx)|package(?:-lock)?\.json|tsconfig(?:\.[^/]+)?\.json)$/.test(
        relativePath,
      ),
    )
    .sort();
  const digest = createHash("sha256");

  for (const relativePath of sourcePaths) {
    const absolutePath = path.resolve(repoRoot, relativePath);
    if (!absolutePath.startsWith(`${repoRoot}${path.sep}`)) {
      throw new Error(`Refusing to fingerprint source outside the repository: ${relativePath}`);
    }
    digest.update(relativePath);
    digest.update("\0");
    if (!fs.existsSync(absolutePath)) {
      digest.update("DELETED");
    } else if (fs.lstatSync(absolutePath).isSymbolicLink()) {
      digest.update(fs.readlinkSync(absolutePath));
    } else {
      digest.update(fs.readFileSync(absolutePath));
    }
    digest.update("\0");
  }

  return digest.digest("hex");
}

function mimeTypeFor(filePath: string): string {
  if (filePath.endsWith(".html")) return "text/html; charset=utf-8";
  if (filePath.endsWith(".js")) return "application/javascript; charset=utf-8";
  if (filePath.endsWith(".css")) return "text/css; charset=utf-8";
  if (filePath.endsWith(".svg")) return "image/svg+xml";
  if (filePath.endsWith(".png")) return "image/png";
  if (filePath.endsWith(".json")) return "application/json";
  return "application/octet-stream";
}

function startStaticAndProxyServer(apiPort: number, uiPort: number): Promise<http.Server> {
  const server = http.createServer((req, res) => {
    const reqUrl = req.url ?? "/";
    if (reqUrl.startsWith("/api/")) {
      const proxyReq = http.request(
        {
          hostname: "127.0.0.1",
          port: apiPort,
          path: reqUrl,
          method: req.method,
          headers: {
            ...req.headers,
            host: `127.0.0.1:${apiPort}`,
            origin: "http://localhost:5173",
          },
        },
        (proxyRes) => {
          res.writeHead(proxyRes.statusCode ?? 502, proxyRes.headers);
          proxyRes.pipe(res, { end: true });
        },
      );
      proxyReq.on("error", (err) => {
        res.writeHead(502);
        res.end(err.message);
      });
      req.pipe(proxyReq, { end: true });
      return;
    }

    const cleanPath = reqUrl.split("?")[0] ?? "/";
    const candidate = path.join(FRONTEND_DIST, cleanPath === "/" ? "index.html" : cleanPath);
    const targetFile =
      fs.existsSync(candidate) && fs.statSync(candidate).isFile()
        ? candidate
        : path.join(FRONTEND_DIST, "index.html");
    res.writeHead(200, { "Content-Type": mimeTypeFor(targetFile) });
    fs.createReadStream(targetFile).pipe(res);
  });

  return listenHttpServer(server, uiPort);
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid] ?? 0;
  return ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function normalizePaymentRefs(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => asRecord(item)?.paymentRef)
    .filter((paymentRef): paymentRef is string => typeof paymentRef === "string")
    .sort();
}

function normalizePaymentBreakdown(value: unknown): Array<{
  failureCode: string;
  count: number;
  totalAmountPaise: number;
}> {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => {
      const row = asRecord(item);
      if (
        !row ||
        typeof row.failureCode !== "string" ||
        typeof row.count !== "number" ||
        typeof row.totalAmountInr !== "string"
      ) {
        return null;
      }
      return {
        failureCode: row.failureCode,
        count: row.count,
        totalAmountPaise: decimalToPaise(row.totalAmountInr),
      };
    })
    .filter(
      (row): row is { failureCode: string; count: number; totalAmountPaise: number } =>
        row !== null,
    )
    .sort((a, b) => a.failureCode.localeCompare(b.failureCode));
}

function readPaymentAnalysis(payload: unknown): {
  paymentRefs: string[];
  totalCount: number;
  totalPaise: number;
  breakdown: Array<{ failureCode: string; count: number; totalAmountPaise: number }>;
  from: string | null;
  to: string | null;
  amountOperator: string;
  thresholdAmountInr: string;
} | null {
  const root = asRecord(payload);
  const data = asRecord(root?.data) ?? root;
  const summary = asRecord(data?.summary);
  const filters = asRecord(data?.appliedFilters);
  if (
    !summary ||
    !filters ||
    typeof summary.totalFailedPayments !== "number" ||
    typeof summary.totalFailedAmountInr !== "string" ||
    typeof filters.amountOperator !== "string" ||
    typeof filters.thresholdAmountInr !== "string"
  ) {
    return null;
  }
  return {
    paymentRefs: normalizePaymentRefs(data.items),
    totalCount: summary.totalFailedPayments,
    totalPaise: decimalToPaise(summary.totalFailedAmountInr),
    breakdown: normalizePaymentBreakdown(data.failureBreakdown),
    from: typeof filters.from === "string" ? filters.from : null,
    to: typeof filters.to === "string" ? filters.to : null,
    amountOperator: filters.amountOperator,
    thresholdAmountInr: filters.thresholdAmountInr,
  };
}

function normalizeDatabasePaymentBreakdown(
  rows: Array<{ failureCode: string | null; amountInr: { toString(): string } }>,
): Array<{ failureCode: string; count: number; totalAmountPaise: number }> {
  const grouped = new Map<string, { count: number; totalAmountPaise: number }>();
  for (const row of rows) {
    const failureCode = row.failureCode ?? "UNKNOWN";
    const value = grouped.get(failureCode) ?? { count: 0, totalAmountPaise: 0 };
    value.count += 1;
    value.totalAmountPaise += decimalToPaise(row.amountInr);
    grouped.set(failureCode, value);
  }
  return [...grouped.entries()]
    .map(([failureCode, value]) => ({ failureCode, ...value }))
    .sort((a, b) => a.failureCode.localeCompare(b.failureCode));
}

function sameStringSet(left: unknown, right: unknown): boolean {
  if (!Array.isArray(left) || !Array.isArray(right) || left.length === 0) return false;
  const leftValues = left.filter((value): value is string => typeof value === "string");
  const rightValues = right.filter((value): value is string => typeof value === "string");
  return (
    leftValues.length === left.length &&
    rightValues.length === right.length &&
    leftValues.length === rightValues.length &&
    leftValues.every((value) => rightValues.includes(value))
  );
}

function csvPaymentEvidence(
  csvText: string,
  databaseRows: readonly ExpectedPaymentCsvRow[],
): {
  paymentRefs: string[];
  rows: PaymentCsvEvidenceRow[];
  totalPaise: number;
  breakdown: Array<{ failureCode: string; count: number; totalAmountPaise: number }>;
} {
  const rows = validatePaymentCsvRows(csvText, databaseRows);
  const totalPaise = rows.reduce((total, row) => total + row.amountPaise, 0);
  const grouped = new Map<string, { count: number; totalAmountPaise: number }>();
  for (const row of rows) {
    const existing = grouped.get(row.failureCode) ?? { count: 0, totalAmountPaise: 0 };
    existing.count += 1;
    existing.totalAmountPaise += row.amountPaise;
    grouped.set(row.failureCode, existing);
  }
  return {
    paymentRefs: rows.map((row) => row.paymentRef),
    rows,
    totalPaise,
    breakdown: [...grouped.entries()]
      .map(([failureCode, values]) => ({ failureCode, ...values }))
      .sort((a, b) => a.failureCode.localeCompare(b.failureCode)),
  };
}

type InventoryOracleRow = {
  sku: string;
  supplierId: string;
  supplierCode: string;
  active: boolean;
  quantityOnHand: number;
  reservedQuantity: number;
  available: number;
  version: number;
};

async function readInventoryOracleSnapshot(): Promise<InventoryOracleRow[]> {
  const rows = await getPrismaClient().inventory.findMany({
    include: {
      product: {
        select: {
          sku: true,
          isActive: true,
          defaultSupplierId: true,
          defaultSupplier: { select: { code: true } },
        },
      },
    },
    orderBy: { product: { sku: "asc" } },
  });
  return rows.map((row) => ({
    sku: row.product.sku,
    supplierId: row.product.defaultSupplierId,
    supplierCode: row.product.defaultSupplier.code,
    active: row.product.isActive,
    quantityOnHand: row.quantityOnHand,
    reservedQuantity: row.reservedQuantity,
    available: Math.max(0, row.quantityOnHand - row.reservedQuantity),
    version: row.version,
  }));
}

async function verifyPurchaseOrderOracle(params: {
  actorUserId: string;
  objective: string;
  workflowId: string | null;
  trialStartedAt: Date;
  beforeInventory: InventoryOracleRow[];
  approvalConfirmed: boolean;
}): Promise<{ passed: boolean; evidence: Record<string, unknown> }> {
  const prisma = getPrismaClient();
  const expectedItems = params.beforeInventory
    .filter((row) => row.active && row.available < 10 && 50 - row.available > 0)
    .map((row) => ({
      supplierId: row.supplierId,
      supplierCode: row.supplierCode,
      sku: row.sku,
      availableStock: row.available,
      targetStock: 50,
      orderQuantity: 50 - row.available,
    }))
    .sort((a, b) => a.supplierCode.localeCompare(b.supplierCode) || a.sku.localeCompare(b.sku));
  const orders = await prisma.purchaseOrder.findMany({
    where: {
      createdByUserId: params.actorUserId,
      workflowId: params.workflowId,
      createdAt: { gte: params.trialStartedAt },
    },
    include: {
      supplier: { select: { code: true } },
      items: {
        include: { product: { select: { sku: true } } },
        orderBy: { product: { sku: "asc" } },
      },
    },
    orderBy: [{ supplier: { code: "asc" } }, { poNumber: "asc" }],
  });
  const actualItems = orders
    .flatMap((order) =>
      order.items.map((item) => ({
        supplierId: order.supplierId,
        supplierCode: order.supplier.code,
        sku: item.product.sku,
        availableStock: item.currentStockSnapshot,
        targetStock: item.targetStockSnapshot,
        orderQuantity: item.orderQuantity,
      })),
    )
    .sort((a, b) => a.supplierCode.localeCompare(b.supplierCode) || a.sku.localeCompare(b.sku));
  const afterInventory = await readInventoryOracleSnapshot();
  const totalUnits = actualItems.reduce((sum, item) => sum + item.orderQuantity, 0);
  const itemCount = actualItems.length;
  const allDraft = orders.every((order) => order.status === "DRAFT");
  const inventoryUnchanged =
    JSON.stringify(params.beforeInventory) === JSON.stringify(afterInventory);
  const passed =
    params.approvalConfirmed &&
    orders.length === 9 &&
    itemCount === 12 &&
    totalUnits === 556 &&
    allDraft &&
    inventoryUnchanged &&
    JSON.stringify(expectedItems) === JSON.stringify(actualItems);

  return {
    passed,
    evidence: {
      oracle: {
        kind: "PURCHASE_ORDER_REPLENISHMENT",
        objective: params.objective,
        actorUserId: params.actorUserId,
        workflowId: params.workflowId,
        threshold: 10,
        targetStock: 50,
        expectedItems,
        actualItems,
        purchaseOrderIds: orders.map((order) => order.id),
        orderCount: orders.length,
        itemCount,
        totalUnits,
        allDraft,
        approvalConfirmed: params.approvalConfirmed,
        inventoryBefore: params.beforeInventory,
        inventoryAfter: afterInventory,
        inventoryUnchanged,
      },
    },
  };
}

async function buildSalesPeriodOracle(from: string, to: string) {
  const prisma = getPrismaClient();
  const window = resolveDateWindow({ from, to });
  const placedAt = buildPrismaTimestampFilter(window);
  const orders = await prisma.order.findMany({
    where: {
      status: { in: ["CONFIRMED", "FULFILLED"] },
      payments: { some: { status: "SUCCEEDED" } },
      ...(placedAt ? { placedAt } : {}),
    },
    select: {
      id: true,
      totalInr: true,
      items: {
        select: {
          quantity: true,
          lineTotalInr: true,
          product: {
            select: {
              id: true,
              sku: true,
              name: true,
              category: { select: { slug: true, name: true } },
            },
          },
        },
      },
    },
  });
  const revenuePaise = orders.reduce((sum, order) => sum + decimalToPaise(order.totalInr), 0);
  const unitsSold = orders.reduce(
    (sum, order) => sum + order.items.reduce((itemSum, item) => itemSum + item.quantity, 0),
    0,
  );
  const products = new Map<
    string,
    {
      productId: string;
      sku: string;
      name: string;
      categorySlug: string;
      categoryName: string;
      unitsSold: number;
      revenuePaise: number;
      orderIds: Set<string>;
    }
  >();
  for (const order of orders) {
    for (const item of order.items) {
      const current = products.get(item.product.id) ?? {
        productId: item.product.id,
        sku: item.product.sku,
        name: item.product.name,
        categorySlug: item.product.category.slug,
        categoryName: item.product.category.name,
        unitsSold: 0,
        revenuePaise: 0,
        orderIds: new Set<string>(),
      };
      current.unitsSold += item.quantity;
      current.revenuePaise += decimalToPaise(item.lineTotalInr);
      current.orderIds.add(order.id);
      products.set(item.product.id, current);
    }
  }
  const topProducts = [...products.values()]
    .sort(
      (a, b) =>
        b.revenuePaise - a.revenuePaise || b.unitsSold - a.unitsSold || a.sku.localeCompare(b.sku),
    )
    .slice(0, 5)
    .map((item, index) => ({
      rank: index + 1,
      productId: item.productId,
      sku: item.sku,
      name: item.name,
      categorySlug: item.categorySlug,
      categoryName: item.categoryName,
      unitsSold: item.unitsSold,
      orderCount: item.orderIds.size,
      revenueInr: paiseToInrString(item.revenuePaise),
    }));
  return {
    from: window.from?.toISOString() ?? null,
    to: window.to?.toISOString() ?? null,
    qualifyingOrderCount: orders.length,
    unitsSold,
    netRevenueInr: paiseToInrString(revenuePaise),
    averageOrderValueInr: paiseToInrString(
      orders.length > 0 ? Math.round(revenuePaise / orders.length) : 0,
    ),
    revenuePaise,
    topProducts,
  };
}

async function verifySalesComparisonOracle(params: {
  actorUserId: string;
  objective: string;
  workflowId: string | null;
  comparisonPayload: unknown;
  periodLabels: { periodA: string; periodB: string };
}): Promise<{ passed: boolean; evidence: Record<string, unknown> }> {
  const expectedPeriodA = await buildSalesPeriodOracle("2026-10-01", "2026-10-31");
  const expectedPeriodB = await buildSalesPeriodOracle("2026-11-01", "2026-11-30");
  const expectedDelta = {
    absoluteRevenueDifferenceInr: signedPaiseToDeltaString(
      expectedPeriodB.revenuePaise - expectedPeriodA.revenuePaise,
    ),
    percentageChange: computePercentageChange(
      expectedPeriodB.revenuePaise,
      expectedPeriodA.revenuePaise,
    ),
    percentageChangeAvailable: expectedPeriodA.revenuePaise !== 0,
    orderCountDifference:
      expectedPeriodB.qualifyingOrderCount - expectedPeriodA.qualifyingOrderCount,
    unitsSoldDifference: expectedPeriodB.unitsSold - expectedPeriodA.unitsSold,
  };
  const root = asRecord(params.comparisonPayload);
  const data = asRecord(root?.data) ?? root;
  const actualPeriodA = asRecord(data?.periodA);
  const actualPeriodB = asRecord(data?.periodB);
  const actualDelta = asRecord(data?.delta);
  const actualTopProducts = Array.isArray(data?.topProductsInPeriodB)
    ? data.topProductsInPeriodB
    : [];
  const comparePeriod = (
    actual: Record<string, unknown> | null,
    expected: Awaited<ReturnType<typeof buildSalesPeriodOracle>>,
    label: string,
  ) =>
    actual?.label === label &&
    actual.from === expected.from &&
    actual.to === expected.to &&
    actual.qualifyingOrderCount === expected.qualifyingOrderCount &&
    actual.unitsSold === expected.unitsSold &&
    actual.netRevenueInr === expected.netRevenueInr &&
    actual.averageOrderValueInr === expected.averageOrderValueInr;
  const topProductsMatch = benchmarkValuesEqual(actualTopProducts, expectedPeriodB.topProducts);
  const passed =
    data?.rankingMetric === "NET_REVENUE_DESC_UNITS_DESC_SKU_ASC" &&
    comparePeriod(actualPeriodA, expectedPeriodA, params.periodLabels.periodA) &&
    comparePeriod(actualPeriodB, expectedPeriodB, params.periodLabels.periodB) &&
    benchmarkValuesEqual(actualDelta, expectedDelta) &&
    topProductsMatch;

  return {
    passed,
    evidence: {
      oracle: {
        kind: "SALES_PERIOD_COMPARISON",
        objective: params.objective,
        actorUserId: params.actorUserId,
        workflowId: params.workflowId,
        periodA: expectedPeriodA,
        periodB: expectedPeriodB,
        expectedDelta,
        expectedTopProducts: expectedPeriodB.topProducts,
        actualPeriodA,
        actualPeriodB,
        actualDelta,
        actualTopProducts,
        rankingMetric: data?.rankingMetric ?? null,
      },
    },
  };
}

const EXPECTED_PRICE_CHANGES = [
  { sku: "SKU-SKN-001", beforePaise: 149_900, afterPaise: 164_890 },
  { sku: "SKU-SKN-002", beforePaise: 125_000, afterPaise: 137_500 },
  { sku: "SKU-SKN-003", beforePaise: 210_000, afterPaise: 231_000 },
  { sku: "SKU-SKN-004", beforePaise: 240_000, afterPaise: 264_000 },
  { sku: "SKU-SKN-005", beforePaise: 180_000, afterPaise: 198_000 },
  { sku: "SKU-SKN-006", beforePaise: 320_000, afterPaise: 352_000 },
];

type ProductPriceSnapshot = { sku: string; pricePaise: number };

async function readProductPriceSnapshot(): Promise<ProductPriceSnapshot[]> {
  const products = await getPrismaClient().product.findMany({
    select: { sku: true, priceInr: true },
    orderBy: { sku: "asc" },
  });
  return products.map((product) => ({
    sku: product.sku,
    pricePaise: decimalToPaise(product.priceInr),
  }));
}

async function verifyPriceUpdateOracle(params: {
  actorUserId: string;
  objective: string;
  workflowId: string | null;
  beforePrices: ProductPriceSnapshot[];
  approvalConfirmed: boolean;
}): Promise<{ passed: boolean; evidence: Record<string, unknown> }> {
  const prisma = getPrismaClient();
  const afterPrices = await readProductPriceSnapshot();
  const beforeBySku = new Map(params.beforePrices.map((item) => [item.sku, item.pricePaise]));
  const afterBySku = new Map(afterPrices.map((item) => [item.sku, item.pricePaise]));
  const changedSkus = afterPrices
    .filter((item) => beforeBySku.get(item.sku) !== item.pricePaise)
    .map((item) => item.sku)
    .sort();
  const expectedSkus = EXPECTED_PRICE_CHANGES.map((item) => item.sku).sort();
  const expectedTargets = await prisma.product.findMany({
    where: {
      sku: { in: expectedSkus },
      isActive: true,
      isPremium: true,
      category: { slug: "skincare" },
    },
    select: { sku: true },
    orderBy: { sku: "asc" },
  });
  const changesMatch = EXPECTED_PRICE_CHANGES.every(
    (change) =>
      beforeBySku.get(change.sku) === change.beforePaise &&
      afterBySku.get(change.sku) === change.afterPaise,
  );
  const nonTargetsUnchanged = afterPrices.every(
    (item) =>
      expectedSkus.includes(item.sku) || beforeBySku.get(item.sku) === afterBySku.get(item.sku),
  );
  const passed =
    params.approvalConfirmed &&
    JSON.stringify(changedSkus) === JSON.stringify(expectedSkus) &&
    JSON.stringify(expectedTargets.map((item) => item.sku)) === JSON.stringify(expectedSkus) &&
    changesMatch &&
    nonTargetsUnchanged;
  return {
    passed,
    evidence: {
      oracle: {
        kind: "PREMIUM_SKINCARE_PRICE_UPDATE",
        objective: params.objective,
        actorUserId: params.actorUserId,
        workflowId: params.workflowId,
        categorySlug: "skincare",
        premiumOnly: true,
        percentageIncrease: 10,
        expectedChanges: EXPECTED_PRICE_CHANGES,
        actualChanges: EXPECTED_PRICE_CHANGES.map((change) => ({
          sku: change.sku,
          beforePaise: beforeBySku.get(change.sku) ?? null,
          afterPaise: afterBySku.get(change.sku) ?? null,
        })),
        changedSkus,
        unselectedProductsUnchanged: nonTargetsUnchanged,
        approvalConfirmed: params.approvalConfirmed,
      },
    },
  };
}

async function verifyPaymentOracle(params: {
  actorUserId: string;
  objective: string;
  workflowId: string | null;
  report: {
    id: string;
    ownerUserId: string;
    workflowId: string | null;
    reportType: string;
    status: string;
    rowCount: number;
    filtersJson: unknown;
    contentBytes: string | null;
    checksumSha256: string | null;
  } | null;
  analysisPayload: unknown;
  downloadedCsv: string;
}): Promise<{ passed: boolean; evidence: Record<string, unknown> }> {
  const prisma = getPrismaClient();
  const databaseRows = await prisma.payment.findMany({
    where: {
      status: "FAILED",
      amountInr: { gt: "5000.00" },
      transactedAt: {
        gte: new Date(PAYMENT_WINDOW_START_ISO),
        lte: new Date(PAYMENT_WINDOW_END_ISO),
      },
    },
    select: { paymentRef: true, amountInr: true, failureCode: true },
  });
  const databasePaymentRefs = databaseRows.map((row) => row.paymentRef).sort();
  const databasePaymentEvidence = databaseRows
    .map((row) => ({
      paymentRef: row.paymentRef,
      amountPaise: decimalToPaise(row.amountInr),
      failureCode: row.failureCode ?? "",
    }))
    .sort((a, b) => a.paymentRef.localeCompare(b.paymentRef));
  const databaseTotalPaise = databaseRows.reduce(
    (total, row) => total + decimalToPaise(row.amountInr),
    0,
  );
  const databaseBreakdown = normalizeDatabasePaymentBreakdown(databaseRows);
  const analysis = readPaymentAnalysis(params.analysisPayload);
  const csv = csvPaymentEvidence(
    params.downloadedCsv,
    databaseRows.map((row) => ({
      paymentRef: row.paymentRef,
      amountInr: row.amountInr.toString(),
      failureCode: row.failureCode,
    })),
  );
  const report = params.report;
  const persistedCsv = report?.contentBytes ?? "";
  const downloadedSha256 = computeSha256Hex(params.downloadedCsv);
  const persistedSha256 = computeSha256Hex(persistedCsv);
  const reportFilters = asRecord(report?.filtersJson);
  const reportChecksumSha256 = report?.checksumSha256 ?? "";
  const reportWindow = reportFilters
    ? resolveDateWindow({
        ...(typeof reportFilters.from === "string" ? { from: reportFilters.from } : {}),
        ...(typeof reportFilters.to === "string" ? { to: reportFilters.to } : {}),
        ...(typeof reportFilters.lastDays === "number" ? { lastDays: reportFilters.lastDays } : {}),
        ...(typeof reportFilters.referenceDateIso === "string"
          ? { referenceDate: new Date(reportFilters.referenceDateIso) }
          : {}),
      })
    : null;
  const reportWindowMatches =
    reportWindow?.from?.toISOString() === PAYMENT_WINDOW_START_ISO &&
    reportWindow.to?.toISOString() === PAYMENT_WINDOW_END_ISO;

  const passed =
    databasePaymentRefs.length === EXPECTED_FAILED_PAYMENT_REFS.length &&
    JSON.stringify(databasePaymentRefs) === JSON.stringify(EXPECTED_FAILED_PAYMENT_REFS) &&
    benchmarkValuesEqual(databasePaymentEvidence, EXPECTED_FAILED_PAYMENT_ROWS) &&
    databaseTotalPaise === EXPECTED_FAILED_PAYMENT_TOTAL_PAISE &&
    JSON.stringify(databaseBreakdown) === JSON.stringify(EXPECTED_FAILED_PAYMENT_BREAKDOWN) &&
    analysis !== null &&
    JSON.stringify(analysis.paymentRefs) === JSON.stringify(EXPECTED_FAILED_PAYMENT_REFS) &&
    analysis.totalCount === EXPECTED_FAILED_PAYMENT_REFS.length &&
    analysis.totalPaise === EXPECTED_FAILED_PAYMENT_TOTAL_PAISE &&
    JSON.stringify(analysis.breakdown) === JSON.stringify(EXPECTED_FAILED_PAYMENT_BREAKDOWN) &&
    analysis.from === PAYMENT_WINDOW_START_ISO &&
    analysis.to === PAYMENT_WINDOW_END_ISO &&
    analysis.amountOperator === "GT" &&
    Number(analysis.thresholdAmountInr) === 5000 &&
    JSON.stringify(csv.paymentRefs) === JSON.stringify(EXPECTED_FAILED_PAYMENT_REFS) &&
    benchmarkValuesEqual(csv.rows, EXPECTED_FAILED_PAYMENT_ROWS) &&
    csv.totalPaise === EXPECTED_FAILED_PAYMENT_TOTAL_PAISE &&
    JSON.stringify(csv.breakdown) === JSON.stringify(EXPECTED_FAILED_PAYMENT_BREAKDOWN) &&
    report !== null &&
    report !== undefined &&
    report.ownerUserId === params.actorUserId &&
    report.reportType === "FAILED_PAYMENTS" &&
    report.status === "GENERATED" &&
    report.workflowId === params.workflowId &&
    report.rowCount === EXPECTED_FAILED_PAYMENT_REFS.length &&
    reportWindowMatches &&
    reportFilters?.amountOperator === "GT" &&
    Number(reportFilters?.thresholdAmountInr) === 5000 &&
    persistedCsv === params.downloadedCsv &&
    reportChecksumSha256 === downloadedSha256 &&
    persistedSha256 === downloadedSha256;

  return {
    passed,
    evidence: {
      oracle: {
        kind: "FAILED_PAYMENTS",
        objective: params.objective,
        actorUserId: params.actorUserId,
        workflowId: params.workflowId,
        windowStart: PAYMENT_WINDOW_START_ISO,
        windowEnd: PAYMENT_WINDOW_END_ISO,
        analysisWindowStart: analysis?.from ?? null,
        analysisWindowEnd: analysis?.to ?? null,
        reportWindowStart: reportWindow?.from?.toISOString() ?? null,
        reportWindowEnd: reportWindow?.to?.toISOString() ?? null,
        amountOperator: "GT",
        thresholdAmountInr: 5000,
        expectedPaymentRefs: EXPECTED_FAILED_PAYMENT_REFS,
        databasePaymentRefs,
        analysisPaymentRefs: analysis?.paymentRefs ?? [],
        csvPaymentRefs: csv.paymentRefs,
        expectedPaymentRows: EXPECTED_FAILED_PAYMENT_ROWS,
        databasePaymentRows: databasePaymentEvidence,
        csvPaymentRows: csv.rows,
        expectedTotalPaise: EXPECTED_FAILED_PAYMENT_TOTAL_PAISE,
        databaseTotalPaise,
        analysisTotalPaise: analysis?.totalPaise ?? null,
        csvTotalPaise: csv.totalPaise,
        expectedBreakdown: EXPECTED_FAILED_PAYMENT_BREAKDOWN,
        databaseBreakdown,
        analysisBreakdown: analysis?.breakdown ?? [],
        csvBreakdown: csv.breakdown,
        reportId: report?.id ?? null,
        reportOwnerUserId: report?.ownerUserId ?? null,
        reportType: report?.reportType ?? null,
        reportWorkflowId: report?.workflowId ?? null,
        reportRowCount: report?.rowCount ?? null,
        reportFilters: reportFilters ?? null,
        downloadedSha256,
        persistedSha256,
        reportChecksumSha256,
      },
    },
  };
}

class TrialRecorder {
  readonly trace: InteractionTraceEntryDto[] = [];
  navigationCount = 0;

  constructor(private readonly startMs: number) {}

  async performInteraction(params: {
    type: InteractionTraceType;
    label: string;
    control: string;
    perform: () => Promise<void>;
  }): Promise<void> {
    if (params.type === "NAVIGATION") this.navigationCount += 1;
    try {
      await params.perform();
      this.trace.push({
        sequence: this.trace.length + 1,
        type: params.type,
        label: params.label,
        control: params.control,
        elapsedOffsetMs: Math.max(0, performance.now() - this.startMs),
        status: "COMPLETED",
      });
    } catch (err) {
      this.trace.push({
        sequence: this.trace.length + 1,
        type: params.type,
        label: params.label,
        control: params.control,
        elapsedOffsetMs: Math.max(0, performance.now() - this.startMs),
        status: "FAILED",
      });
      throw err;
    }
  }
}

async function resetMutableState() {
  const prisma = getPrismaClient();
  await prisma.auditLog.deleteMany();
  await prisma.workflowStepVerification.deleteMany();
  await prisma.workflowVerification.deleteMany();
  await prisma.workflowRecoveryAttempt.deleteMany();
  await prisma.workflowClarification.deleteMany();
  await prisma.workflowStepAttempt.deleteMany();
  await prisma.workflowExecution.deleteMany();
  await prisma.workflowApproval.deleteMany();
  await prisma.workflowStep.deleteMany();
  await prisma.report.deleteMany();
  await prisma.purchaseOrderItem.deleteMany();
  await prisma.purchaseOrder.deleteMany();
  await prisma.workflow.deleteMany();
  await prisma.operationConfirmation.deleteMany();

  const canonicalPrices: Array<[string, string]> = [
    ["SKU-SKN-001", "1499.00"],
    ["SKU-SKN-002", "1250.00"],
    ["SKU-SKN-003", "2100.00"],
    ["SKU-SKN-004", "2400.00"],
    ["SKU-SKN-005", "1800.00"],
    ["SKU-SKN-006", "3200.00"],
  ];
  for (const [sku, price] of canonicalPrices) {
    await prisma.product.update({ where: { sku }, data: { priceInr: price } });
  }
}

async function main() {
  fs.mkdirSync(BENCHMARK_DIR, { recursive: true });
  const verifiedTarget = assertSafeTestDatabaseUrl({
    testDatabaseUrl: process.env.TEST_DATABASE_URL,
    devDatabaseUrl: process.env.DATABASE_URL,
  });

  initDatabasePool(verifiedTarget.url);
  const prisma = getPrismaClient();
  await assertConnectedTestDatabaseIdentity(prisma, verifiedTarget.databaseName);

  await resetMutableState();
  await prisma.savedObjective.deleteMany();
  await prisma.payment.deleteMany();
  await prisma.orderItem.deleteMany();
  await prisma.order.deleteMany();
  await prisma.customer.deleteMany();
  await prisma.inventory.deleteMany();
  await prisma.product.deleteMany();
  await prisma.supplier.deleteMany();
  await prisma.category.deleteMany();
  await prisma.authSession.deleteMany();
  await prisma.user.deleteMany();

  await seedRbac(prisma);
  const catalog = await seedCatalog(prisma);
  await seedSales(prisma, catalog.products);

  const passwordService = new PasswordService(10);
  const roles = await prisma.role.findMany({ select: { id: true, name: true } });
  const roleIds = new Map(roles.map((r) => [r.name, r.id]));
  const adminPass = "AdminPass123!";
  const adminHash = await passwordService.hash(adminPass);
  const adminUser = await prisma.user.upsert({
    where: { email: "admin@intentflow.demo" },
    update: { passwordHash: adminHash, roleId: roleIds.get("ADMIN")!, isActive: true },
    create: {
      name: "Admin User",
      email: "admin@intentflow.demo",
      passwordHash: adminHash,
      roleId: roleIds.get("ADMIN")!,
      isActive: true,
    },
  });

  const cases = loadEvaluationCases();
  const eval01 = cases.find((c) => c.id === "eval-01")!;
  const eval02 = cases.find((c) => c.id === "eval-02")!;
  const eval03 = cases.find((c) => c.id === "eval-03")!;
  const eval04 = cases.find((c) => c.id === "eval-04")!;

  let activeSample: ProviderIntentOutput = eval01.providerSample;
  const providerInvocations: Array<{
    invocationId: string;
    userObjective: string;
    providerId: string;
    modelId: string;
  }> = [];
  const fakeProvider: IntentProvider = {
    providerId: "fake-benchmark-runner",
    modelId: "fake-gemini-2.5-flash",
    interpret: async (request) => {
      const invocation = {
        invocationId: `benchmark-provider-${providerInvocations.length + 1}`,
        userObjective: request.userObjective,
        providerId: "fake-benchmark-runner",
        modelId: "fake-gemini-2.5-flash",
      };
      providerInvocations.push(invocation);
      return {
        providerId: invocation.providerId,
        modelId: invocation.modelId,
        rawText: JSON.stringify(activeSample),
        parsed: activeSample,
        latencyMs: 5,
      };
    },
  };

  const app = createApp({
    rateLimitMax: 2000,
    auth: { authConfig: AUTH_CFG, authStore: new AuthRepository(prisma) },
    prisma,
    intent: {
      aiConfig: parseAiEnv({
        AI_ENABLED: "true",
        GEMINI_API_KEY: "test_only_key_1234",
        AI_RATE_LIMIT_MAX: "500",
      }),
      intentProvider: fakeProvider,
      referenceClock: new FixedReferenceClock(REFERENCE_CLOCK_ISO),
    },
  });

  const apiPort = 4114;
  const uiPort = 5180;
  let apiServer: http.Server | undefined;
  let uiServer: http.Server | undefined;
  let browser: Browser | undefined;
  const trials: BenchmarkTrialDto[] = [];
  let executionOrder = 0;

  try {
    apiServer = await listenHttpServer(http.createServer(app), apiPort);
    uiServer = await startStaticAndProxyServer(apiPort, uiPort);
    browser = await chromium.launch({ executablePath: EDGE_PATH, headless: true });
    const ctx = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      acceptDownloads: true,
    });
    const page = await ctx.newPage();

    await page.goto(`http://127.0.0.1:${uiPort}/login`, { waitUntil: "networkidle" });
    await page.getByLabel(/email/i).fill("admin@intentflow.demo");
    await page.locator("#login-password").fill(adminPass);
    await page.getByRole("button", { name: /^sign in$/i }).click();
    await page.waitForURL(/\/app/, { waitUntil: "commit", timeout: 15_000 });

    const runIntentTrial = async (
      p: Page,
      scenarioId: string,
      scenarioName: string,
      trialNumber: number,
      sample: ProviderIntentOutput,
      objective: string,
      opts: { requiresApproval: boolean; downloadCsv: boolean },
      verifyOracle: (params: {
        workflowId: string;
        workflowSteps: Array<{ actionId: string; outputJson: unknown }>;
        downloadedCsv: string;
        trialStartedAt: Date;
      }) => Promise<{ passed: boolean; evidence: Record<string, unknown> }>,
    ): Promise<BenchmarkTrialDto> => {
      executionOrder += 1;
      activeSample = sample;
      const providerInvocationOffset = providerInvocations.length;
      await p.goto(`http://127.0.0.1:${uiPort}/app/overview`, { waitUntil: "networkidle" });

      const t0 = performance.now();
      const trialStartedAt = new Date();
      const rec = new TrialRecorder(t0);
      let oraclePassed = false;
      let internalVerified = false;
      let evidence: Record<string, unknown> = {};
      let failureReason: string | null = null;
      let downloadedCsv = "";
      let measuredElapsedMs: number | null = null;

      try {
        await rec.performInteraction({
          type: "NAVIGATION",
          label: "Open Intent Workspace",
          control: "/app/intent",
          perform: async () => {
            await p.goto(`http://127.0.0.1:${uiPort}/app/intent`, { waitUntil: "networkidle" });
          },
        });
        await rec.performInteraction({
          type: "INPUT",
          label: "Enter natural-language objective",
          control: "#intent-objective",
          perform: async () => {
            await p.getByLabel(/natural-language objective/i).fill(objective);
          },
        });
        await rec.performInteraction({
          type: "SUBMISSION",
          label: "Submit intent",
          control: "button:Submit intent",
          perform: async () => {
            await p.getByRole("button", { name: /submit intent/i }).click();
            await p
              .getByRole("button", { name: /execute workflow/i })
              .waitFor({ state: "visible" });
          },
        });
        await rec.performInteraction({
          type: "EXECUTION",
          label: "Execute workflow",
          control: "button:Execute workflow",
          perform: async () => {
            await p.getByRole("button", { name: /execute workflow/i }).click();
          },
        });
        if (opts.requiresApproval) {
          await rec.performInteraction({
            type: "APPROVAL",
            label: "Approve exact preview",
            control: "button:Approve exact preview",
            perform: async () => {
              await p.getByTestId("approval-panel").waitFor({ state: "visible" });
              await p.getByRole("button", { name: /approve exact preview/i }).click();
            },
          });
        }
        await p.getByTestId("verification-panel").waitFor({ state: "visible" });
        await p.getByText("PASSED").first().waitFor({ state: "visible" });

        if (opts.downloadCsv) {
          await rec.performInteraction({
            type: "DOWNLOAD",
            label: "Download verified CSV report",
            control: "button:Download CSV",
            perform: async () => {
              const dlPromise = p.waitForEvent("download");
              await p.getByRole("button", { name: /download csv/i }).click();
              const dl = await dlPromise;
              const dlPath = await dl.path();
              if (!dlPath) {
                throw new Error("Intent failed-payments CSV download did not produce a file.");
              }
              downloadedCsv = fs.readFileSync(dlPath, "utf8");
            },
          });
        }

        measuredElapsedMs = performance.now() - t0;
        const workflowCandidates = await prisma.workflow.findMany({
          where: {
            ownerUserId: adminUser.id,
            rawObjective: objective,
            createdAt: { gte: trialStartedAt },
          },
          include: { steps: true, verifications: true },
        });
        if (workflowCandidates.length !== 1) {
          throw new Error(
            `Expected one workflow for actor/objective trial; found ${workflowCandidates.length}.`,
          );
        }
        const trialProviderInvocations = providerInvocations.slice(providerInvocationOffset);
        if (
          trialProviderInvocations.length !== 1 ||
          trialProviderInvocations[0]?.userObjective !== objective
        ) {
          throw new Error(
            `Expected one provider invocation bound to the exact objective; found ${trialProviderInvocations.length}.`,
          );
        }
        const providerInvocation = trialProviderInvocations[0]!;
        const workflow = workflowCandidates[0]!;
        const verification = workflow.verifications.sort(
          (a, b) => b.createdAt.getTime() - a.createdAt.getTime(),
        )[0];
        const goalCoverageVerified =
          verification !== undefined &&
          verification.allMandatoryGoalsSatisfied &&
          sameStringSet(verification.requiredGoalsJson, verification.verifiedGoalsJson);
        internalVerified =
          workflow.status === "COMPLETED" &&
          workflow.verificationStatus === "PASSED" &&
          verification?.status === "PASSED" &&
          goalCoverageVerified;
        const oracle = await verifyOracle({
          workflowId: workflow.id,
          workflowSteps: workflow.steps.map((step) => ({
            actionId: step.actionId,
            outputJson: step.outputJson,
          })),
          downloadedCsv,
          trialStartedAt,
        });
        oraclePassed = oracle.passed && internalVerified;
        if (!oraclePassed) {
          failureReason = "Workflow verification or scenario correctness oracle failed.";
        }
        evidence = {
          ...oracle.evidence,
          workflowId: workflow.id,
          workflowStatus: workflow.status,
          verificationStatus: workflow.verificationStatus,
          verificationRunStatus: verification?.status ?? null,
          allMandatoryGoalsSatisfied: verification?.allMandatoryGoalsSatisfied ?? false,
          requiredGoals: verification?.requiredGoalsJson ?? [],
          verifiedGoals: verification?.verifiedGoalsJson ?? [],
          providerInvocationId: providerInvocation.invocationId,
          providerObjective: providerInvocation.userObjective,
          providerId: providerInvocation.providerId,
          modelId: providerInvocation.modelId,
        };
      } catch (err) {
        failureReason = err instanceof Error ? err.message : String(err);
      }

      const elapsedMs = measuredElapsedMs ?? performance.now() - t0;
      return {
        trialId: `${scenarioId}:INTENT:${trialNumber}`,
        scenarioId,
        scenarioName,
        method: "INTENT",
        trialNumber,
        executionOrder,
        coldStart: trialNumber === 1,
        elapsedMs,
        interactionCount: rec.trace.length,
        navigationCount: rec.navigationCount,
        interactionTrace: rec.trace,
        appBenchmarkOraclePassed: oraclePassed,
        appInternalVerified: internalVerified,
        passed: oraclePassed,
        verified: oraclePassed && internalVerified,
        correctnessEvidence: evidence,
        ...(failureReason ? { failureReason } : {}),
        recordedAt: new Date().toISOString(),
      };
    };

    const runManualScenario01 = async (
      p: Page,
      trialNumber: number,
    ): Promise<BenchmarkTrialDto> => {
      executionOrder += 1;
      await p.goto(`http://127.0.0.1:${uiPort}/app/overview`, { waitUntil: "networkidle" });
      const t0 = performance.now();
      const trialStartedAt = new Date();
      const rec = new TrialRecorder(t0);
      let oraclePassed = false;
      let evidence: Record<string, unknown> = {};
      let failureReason: string | null = null;
      let analysisPayload: unknown = null;
      let downloadedCsv = "";
      let measuredElapsedMs: number | null = null;

      try {
        await rec.performInteraction({
          type: "NAVIGATION",
          label: "Open Payments page",
          control: "/app/payments",
          perform: async () => {
            await p.goto(`http://127.0.0.1:${uiPort}/app/payments`, { waitUntil: "networkidle" });
          },
        });
        await rec.performInteraction({
          type: "INPUT",
          label: "Set exact seven-day IST start",
          control: "#fail-from",
          perform: async () => {
            await p.locator("#fail-from").fill("2026-11-25T17:30");
          },
        });
        await rec.performInteraction({
          type: "INPUT",
          label: "Set exact seven-day IST end",
          control: "#fail-to",
          perform: async () => {
            await p.locator("#fail-to").fill("2026-12-02T17:30");
          },
        });
        await rec.performInteraction({
          type: "INPUT",
          label: "Set strict payment amount threshold",
          control: "#fail-threshold",
          perform: async () => {
            await p.locator("#fail-threshold").fill("5000");
          },
        });
        await rec.performInteraction({
          type: "SUBMISSION",
          label: "Run payment failure analysis",
          control: "button:Analyze",
          perform: async () => {
            const responsePromise = p.waitForResponse(
              (response) =>
                response.url().includes("/payments/analyze-failures") &&
                response.request().method() === "POST" &&
                response.request().postData()?.includes(PAYMENT_WINDOW_START_ISO),
            );
            await p
              .getByRole("button", { name: /analyze/i })
              .first()
              .click();
            const response = await responsePromise;
            if (response.status() !== 200) {
              throw new Error(`Payment analysis returned HTTP ${response.status()}.`);
            }
            analysisPayload = await response.json();
          },
        });
        await rec.performInteraction({
          type: "DOWNLOAD",
          label: "Export matching failed payments",
          control: "button:Export Matching CSV",
          perform: async () => {
            const dlPromise = p.waitForEvent("download");
            await p.getByRole("button", { name: /export matching csv/i }).click();
            const dl = await dlPromise;
            const dlPath = await dl.path();
            if (!dlPath) {
              throw new Error("Manual failed-payments CSV download did not produce a file.");
            }
            downloadedCsv = fs.readFileSync(dlPath, "utf8");
          },
        });

        measuredElapsedMs = performance.now() - t0;
        const reports = await prisma.report.findMany({
          where: {
            ownerUserId: adminUser.id,
            reportType: "FAILED_PAYMENTS",
            createdAt: { gte: trialStartedAt },
          },
        });
        const result =
          reports.length === 1
            ? await verifyPaymentOracle({
                actorUserId: adminUser.id,
                objective: eval01.objective,
                workflowId: null,
                report: reports[0]!,
                analysisPayload,
                downloadedCsv,
              })
            : { passed: false, evidence: { reportCount: reports.length } };
        oraclePassed = result.passed;
        evidence = result.evidence;
        if (!oraclePassed) {
          throw new Error("Manual payment analysis did not match the exact benchmark oracle.");
        }
      } catch (err) {
        failureReason = err instanceof Error ? err.message : String(err);
      }

      const elapsedMs = measuredElapsedMs ?? performance.now() - t0;
      return {
        trialId: `scenario-01:MANUAL:${trialNumber}`,
        scenarioId: "scenario-01",
        scenarioName: "Failed Payments Analysis & CSV",
        method: "MANUAL",
        trialNumber,
        executionOrder,
        coldStart: trialNumber === 1,
        elapsedMs,
        interactionCount: rec.trace.length,
        navigationCount: rec.navigationCount,
        interactionTrace: rec.trace,
        appBenchmarkOraclePassed: oraclePassed,
        appInternalVerified: false,
        passed: oraclePassed,
        verified: oraclePassed,
        correctnessEvidence: evidence,
        ...(failureReason ? { failureReason } : {}),
        recordedAt: new Date().toISOString(),
      };
    };

    const runManualScenario02 = async (
      p: Page,
      trialNumber: number,
    ): Promise<BenchmarkTrialDto> => {
      executionOrder += 1;
      await p.goto(`http://127.0.0.1:${uiPort}/app/overview`, { waitUntil: "networkidle" });
      const beforeInventory = await readInventoryOracleSnapshot();
      const t0 = performance.now();
      const trialStartedAt = new Date();
      const rec = new TrialRecorder(t0);
      let oraclePassed = false;
      let evidence: Record<string, unknown> = {};
      let failureReason: string | null = null;
      let measuredElapsedMs: number | null = null;

      try {
        await rec.performInteraction({
          type: "NAVIGATION",
          label: "Open Purchase Orders page",
          control: "/app/purchase-orders",
          perform: async () => {
            await p.goto(`http://127.0.0.1:${uiPort}/app/purchase-orders`, {
              waitUntil: "networkidle",
            });
          },
        });
        await rec.performInteraction({
          type: "SUBMISSION",
          label: "Open Create Draft POs dialog",
          control: "button:Create Draft POs",
          perform: async () => {
            await p
              .getByRole("button", { name: /create draft pos/i })
              .first()
              .click();
          },
        });
        await rec.performInteraction({
          type: "INPUT",
          label: "Set low-stock threshold to 10",
          control: "#po-threshold",
          perform: async () => {
            await p.locator("#po-threshold").fill("10");
          },
        });
        await rec.performInteraction({
          type: "INPUT",
          label: "Set target stock to 50",
          control: "#po-target",
          perform: async () => {
            await p.locator("#po-target").fill("50");
          },
        });
        await rec.performInteraction({
          type: "SUBMISSION",
          label: "Generate supplier replenishment preview",
          control: "button:Generate Supplier Preview",
          perform: async () => {
            await p.getByRole("button", { name: /generate supplier preview/i }).click();
            await p
              .getByRole("button", { name: /Confirm & Create/i })
              .waitFor({ state: "visible" });
          },
        });
        await rec.performInteraction({
          type: "APPROVAL",
          label: "Confirm and create draft POs",
          control: "button:Confirm & Create",
          perform: async () => {
            await p.getByRole("button", { name: /Confirm & Create/i }).click();
            await p
              .getByText(/Draft Purchase Orders Created & Verified/i)
              .waitFor({ state: "visible" });
          },
        });

        measuredElapsedMs = performance.now() - t0;
        const approvalConfirmed = rec.trace.some(
          (entry) => entry.type === "APPROVAL" && entry.status === "COMPLETED",
        );
        const result = await verifyPurchaseOrderOracle({
          actorUserId: adminUser.id,
          objective: eval02.objective,
          workflowId: null,
          trialStartedAt,
          beforeInventory,
          approvalConfirmed,
        });
        oraclePassed = result.passed;
        evidence = result.evidence;
        if (!oraclePassed) {
          throw new Error("Manual purchase orders did not match the supplier/item oracle.");
        }
      } catch (err) {
        failureReason = err instanceof Error ? err.message : String(err);
      }

      const elapsedMs = measuredElapsedMs ?? performance.now() - t0;
      return {
        trialId: `scenario-02:MANUAL:${trialNumber}`,
        scenarioId: "scenario-02",
        scenarioName: "Low-Stock Restock Draft POs",
        method: "MANUAL",
        trialNumber,
        executionOrder,
        coldStart: trialNumber === 1,
        elapsedMs,
        interactionCount: rec.trace.length,
        navigationCount: rec.navigationCount,
        interactionTrace: rec.trace,
        appBenchmarkOraclePassed: oraclePassed,
        appInternalVerified: false,
        passed: oraclePassed,
        verified: oraclePassed,
        correctnessEvidence: evidence,
        ...(failureReason ? { failureReason } : {}),
        recordedAt: new Date().toISOString(),
      };
    };

    const runManualScenario03 = async (
      p: Page,
      trialNumber: number,
    ): Promise<BenchmarkTrialDto> => {
      executionOrder += 1;
      await p.goto(`http://127.0.0.1:${uiPort}/app/overview`, { waitUntil: "networkidle" });
      const beforePrices = await readProductPriceSnapshot();
      const t0 = performance.now();
      const rec = new TrialRecorder(t0);
      let oraclePassed = false;
      let evidence: Record<string, unknown> = {};
      let failureReason: string | null = null;
      let measuredElapsedMs: number | null = null;

      try {
        await rec.performInteraction({
          type: "NAVIGATION",
          label: "Open Products page",
          control: "/app/products",
          perform: async () => {
            await p.goto(`http://127.0.0.1:${uiPort}/app/products`, { waitUntil: "networkidle" });
          },
        });
        await rec.performInteraction({
          type: "SUBMISSION",
          label: "Open Update Prices dialog",
          control: "button:Update Prices",
          perform: async () => {
            await p.getByRole("button", { name: /update prices/i }).click();
            await p.locator("#price-category").waitFor({ state: "visible" });
          },
        });
        await rec.performInteraction({
          type: "FILTER_SELECTION",
          label: "Select skincare category",
          control: "#price-category",
          perform: async () => {
            await p.locator("#price-category").selectOption("skincare");
          },
        });
        await rec.performInteraction({
          type: "FILTER_SELECTION",
          label: "Select Premium SKUs only",
          control: "#price-tier",
          perform: async () => {
            await p.locator("#price-tier").selectOption("true");
          },
        });
        await rec.performInteraction({
          type: "INPUT",
          label: "Enter 10% increase",
          control: "input[type=number]",
          perform: async () => {
            await p.locator('input[type="number"]').first().fill("10");
          },
        });
        await rec.performInteraction({
          type: "SUBMISSION",
          label: "Generate before/after price preview",
          control: "button:Generate Before/After Preview",
          perform: async () => {
            await p.getByRole("button", { name: /generate before\/after preview/i }).click();
            await p
              .getByRole("button", { name: /Confirm & Apply Price Update/i })
              .waitFor({ state: "visible" });
          },
        });
        await rec.performInteraction({
          type: "APPROVAL",
          label: "Confirm and apply price update",
          control: "button:Confirm & Apply Price Update",
          perform: async () => {
            await p.getByRole("button", { name: /Confirm & Apply Price Update/i }).click();
            await p.getByRole("button", { name: /^Done$/i }).waitFor({ state: "visible" });
          },
        });

        measuredElapsedMs = performance.now() - t0;
        const approvalConfirmed = rec.trace.some(
          (entry) => entry.type === "APPROVAL" && entry.status === "COMPLETED",
        );
        const result = await verifyPriceUpdateOracle({
          actorUserId: adminUser.id,
          objective: eval03.objective,
          workflowId: null,
          beforePrices,
          approvalConfirmed,
        });
        oraclePassed = result.passed;
        evidence = result.evidence;
        if (!oraclePassed) {
          throw new Error("Manual price updates did not match the exact premium SKU oracle.");
        }
      } catch (err) {
        failureReason = err instanceof Error ? err.message : String(err);
      }

      const elapsedMs = measuredElapsedMs ?? performance.now() - t0;
      return {
        trialId: `scenario-03:MANUAL:${trialNumber}`,
        scenarioId: "scenario-03",
        scenarioName: "Premium Skincare +10% Price Update",
        method: "MANUAL",
        trialNumber,
        executionOrder,
        coldStart: trialNumber === 1,
        elapsedMs,
        interactionCount: rec.trace.length,
        navigationCount: rec.navigationCount,
        interactionTrace: rec.trace,
        appBenchmarkOraclePassed: oraclePassed,
        appInternalVerified: false,
        passed: oraclePassed,
        verified: oraclePassed,
        correctnessEvidence: evidence,
        ...(failureReason ? { failureReason } : {}),
        recordedAt: new Date().toISOString(),
      };
    };

    const runManualScenario04 = async (
      p: Page,
      trialNumber: number,
    ): Promise<BenchmarkTrialDto> => {
      executionOrder += 1;
      await p.goto(`http://127.0.0.1:${uiPort}/app/overview`, { waitUntil: "networkidle" });
      const t0 = performance.now();
      const rec = new TrialRecorder(t0);
      let oraclePassed = false;
      let evidence: Record<string, unknown> = {};
      let failureReason: string | null = null;
      let comparisonPayload: unknown = null;
      let measuredElapsedMs: number | null = null;

      try {
        await rec.performInteraction({
          type: "NAVIGATION",
          label: "Open Sales Analytics page",
          control: "/app/sales",
          perform: async () => {
            await p.goto(`http://127.0.0.1:${uiPort}/app/sales`, { waitUntil: "networkidle" });
          },
        });
        await rec.performInteraction({
          type: "SUBMISSION",
          label: "Run Nov vs Oct 2026 comparison",
          control: "button:Compare",
          perform: async () => {
            const responsePromise = p.waitForResponse(
              (response) =>
                response.url().includes("/sales/compare") &&
                response.request().method() === "POST" &&
                response.request().postData()?.includes('"Nov 2026"'),
            );
            await p.getByRole("button", { name: /^compare$/i }).click();
            await p.getByText("Luxury Eau de Parfum").first().waitFor({ state: "visible" });
            const response = await responsePromise;
            if (response.status() !== 200) {
              throw new Error(`Sales comparison returned HTTP ${response.status()}.`);
            }
            comparisonPayload = await response.json();
          },
        });

        measuredElapsedMs = performance.now() - t0;
        const oracle = await verifySalesComparisonOracle({
          actorUserId: adminUser.id,
          objective: eval04.objective,
          workflowId: null,
          comparisonPayload,
          periodLabels: { periodA: "Oct 2026", periodB: "Nov 2026" },
        });
        oraclePassed = oracle.passed;
        evidence = oracle.evidence;
        if (!oraclePassed) {
          throw new Error("Manual sales comparison did not match the PostgreSQL sales oracle.");
        }
      } catch (err) {
        failureReason = err instanceof Error ? err.message : String(err);
      }

      const elapsedMs = measuredElapsedMs ?? performance.now() - t0;
      return {
        trialId: `scenario-04:MANUAL:${trialNumber}`,
        scenarioId: "scenario-04",
        scenarioName: "Nov vs Oct 2026 Sales Comparison",
        method: "MANUAL",
        trialNumber,
        executionOrder,
        coldStart: trialNumber === 1,
        elapsedMs,
        interactionCount: rec.trace.length,
        navigationCount: rec.navigationCount,
        interactionTrace: rec.trace,
        appBenchmarkOraclePassed: oraclePassed,
        appInternalVerified: false,
        passed: oraclePassed,
        verified: oraclePassed,
        correctnessEvidence: evidence,
        ...(failureReason ? { failureReason } : {}),
        recordedAt: new Date().toISOString(),
      };
    };

    for (let t = 1; t <= TRIALS_PER_METHOD; t++) {
      await resetMutableState();
      trials.push(await runManualScenario01(page, t));
      await resetMutableState();
      trials.push(
        await runIntentTrial(
          page,
          "scenario-01",
          "Failed Payments Analysis & CSV",
          t,
          eval01.providerSample,
          eval01.objective,
          { requiresApproval: false, downloadCsv: true },
          async ({ workflowId, workflowSteps, downloadedCsv }) => {
            const report = await prisma.report.findFirst({
              where: {
                ownerUserId: adminUser.id,
                workflowId,
                reportType: "FAILED_PAYMENTS",
              },
            });
            const paymentAnalysisStep = workflowSteps.find(
              (step) => step.actionId === "payments.analyze_failures",
            );
            return verifyPaymentOracle({
              actorUserId: adminUser.id,
              objective: eval01.objective,
              workflowId,
              report,
              analysisPayload: paymentAnalysisStep?.outputJson,
              downloadedCsv,
            });
          },
        ),
      );

      await resetMutableState();
      trials.push(await runManualScenario02(page, t));
      await resetMutableState();
      const intentInventoryBefore = await readInventoryOracleSnapshot();
      trials.push(
        await runIntentTrial(
          page,
          "scenario-02",
          "Low-Stock Restock Draft POs",
          t,
          eval02.providerSample,
          eval02.objective,
          { requiresApproval: true, downloadCsv: false },
          async ({ workflowId, trialStartedAt }) => {
            const approvals = await prisma.workflowApproval.findMany({
              where: {
                workflowId,
                status: "CONSUMED",
                decidedByUserId: adminUser.id,
                actionId: "purchase_orders.create_draft",
              },
            });
            return verifyPurchaseOrderOracle({
              actorUserId: adminUser.id,
              objective: eval02.objective,
              workflowId,
              trialStartedAt,
              beforeInventory: intentInventoryBefore,
              approvalConfirmed: approvals.length > 0,
            });
          },
        ),
      );

      await resetMutableState();
      trials.push(await runManualScenario03(page, t));
      await resetMutableState();
      const intentPricesBefore = await readProductPriceSnapshot();
      trials.push(
        await runIntentTrial(
          page,
          "scenario-03",
          "Premium Skincare +10% Price Update",
          t,
          eval03.providerSample,
          eval03.objective,
          { requiresApproval: true, downloadCsv: false },
          async ({ workflowId }) => {
            const approvals = await prisma.workflowApproval.findMany({
              where: {
                workflowId,
                status: "CONSUMED",
                decidedByUserId: adminUser.id,
                actionId: "products.update_price",
              },
            });
            return verifyPriceUpdateOracle({
              actorUserId: adminUser.id,
              objective: eval03.objective,
              workflowId,
              beforePrices: intentPricesBefore,
              approvalConfirmed: approvals.length > 0,
            });
          },
        ),
      );

      await resetMutableState();
      trials.push(await runManualScenario04(page, t));
      await resetMutableState();
      trials.push(
        await runIntentTrial(
          page,
          "scenario-04",
          "Nov vs Oct 2026 Sales Comparison",
          t,
          eval04.providerSample,
          eval04.objective,
          { requiresApproval: false, downloadCsv: false },
          async ({ workflowId, workflowSteps }) => {
            const comparisonStep = workflowSteps.find((step) => step.actionId === "sales.compare");
            return verifySalesComparisonOracle({
              actorUserId: adminUser.id,
              objective: eval04.objective,
              workflowId,
              comparisonPayload: comparisonStep?.outputJson,
              periodLabels: { periodA: "Period A", periodB: "Period B" },
            });
          },
        ),
      );
    }

    await ctx.close();
  } finally {
    await browser?.close();
    await closeHttpServer(uiServer);
    await closeHttpServer(apiServer);
    await resetMutableState();
    await closeDatabase();
  }

  const scenarioIds = ["scenario-01", "scenario-02", "scenario-03", "scenario-04"];
  const scenarios: BenchmarkScenarioSummaryDto[] = scenarioIds.map((sid) => {
    const manualAll = trials.filter((t) => t.scenarioId === sid && t.method === "MANUAL");
    const intentAll = trials.filter((t) => t.scenarioId === sid && t.method === "INTENT");
    const manualOk = manualAll.filter((t) => t.passed);
    const intentOk = intentAll.filter((t) => t.passed);
    const comparable =
      manualOk.length === TRIALS_PER_METHOD && intentOk.length === TRIALS_PER_METHOD;
    const mTimes = comparable ? manualOk.map((t) => t.elapsedMs) : [];
    const iTimes = comparable ? intentOk.map((t) => t.elapsedMs) : [];
    const manualMedianMs = median(mTimes);
    const intentMedianMs = median(iTimes);
    const manualMedianInteractions = comparable
      ? median(manualOk.map((t) => t.interactionCount))
      : 0;
    const intentMedianInteractions = comparable
      ? median(intentOk.map((t) => t.interactionCount))
      : 0;
    return {
      scenarioId: sid,
      scenarioName: manualAll[0]?.scenarioName ?? sid,
      comparable,
      trialsPerMethod: TRIALS_PER_METHOD,
      manualTrialsAttempted: manualAll.length,
      intentTrialsAttempted: intentAll.length,
      manualSuccessCount: manualOk.length,
      intentSuccessCount: intentOk.length,
      manualMedianMs,
      manualMinMs: mTimes.length > 0 ? Math.min(...mTimes) : 0,
      manualMaxMs: mTimes.length > 0 ? Math.max(...mTimes) : 0,
      intentMedianMs,
      intentMinMs: iTimes.length > 0 ? Math.min(...iTimes) : 0,
      intentMaxMs: iTimes.length > 0 ? Math.max(...iTimes) : 0,
      speedupFactor: intentMedianMs > 0 ? manualMedianMs / intentMedianMs : 0,
      timeReductionPct:
        manualMedianMs > 0 ? ((manualMedianMs - intentMedianMs) / manualMedianMs) * 100 : 0,
      manualMedianInteractions,
      intentMedianInteractions,
      interactionReductionPct:
        manualMedianInteractions > 0
          ? ((manualMedianInteractions - intentMedianInteractions) / manualMedianInteractions) * 100
          : 0,
      manualPassRate: manualOk.length / manualAll.length,
      intentPassRate: intentOk.length / intentAll.length,
    };
  });

  const rawReport: BenchmarkReportDto = {
    generatedAt: new Date().toISOString(),
    applicationVersion: "0.1.0",
    sourceCommit: getGitSha(),
    sourcePatchSha256: getSourcePatchSha256(),
    fixtureIdentity: BENCHMARK_FIXTURE_IDENTITY,
    referenceClockIso: REFERENCE_CLOCK_ISO,
    supersededNotice:
      "Regenerated under IF-092..IF-096 with actual interaction traces, equivalent tasks, and independent correctness oracles; earlier provisional figures are superseded.",
    environment: {
      browser: "Microsoft Edge (Playwright headless)",
      database: "PostgreSQL 16 (intentflow_test)",
      providerMode: "Deterministic Replay Provider (5ms fixed latency)",
      trialsPerMethod: TRIALS_PER_METHOD,
      harnessOverrides: {
        rateLimitMax: 2000,
        aiRateLimitMax: 500,
        note: "Isolated benchmark harness raises rate-limit ceilings; production defaults remain unchanged.",
      },
    },
    scenarios,
    trials,
  };

  const csvHeader = [
    { header: "trialId", kind: "string", value: (t) => t.trialId },
    { header: "scenarioId", kind: "string", value: (t) => t.scenarioId },
    { header: "scenarioName", kind: "string", value: (t) => t.scenarioName },
    { header: "method", kind: "string", value: (t) => t.method },
    { header: "trialNumber", kind: "number", value: (t) => t.trialNumber },
    { header: "elapsedMs", kind: "number", value: (t) => t.elapsedMs.toFixed(2) },
    { header: "interactionCount", kind: "number", value: (t) => t.interactionCount },
    { header: "navigationCount", kind: "number", value: (t) => t.navigationCount },
    { header: "passed", kind: "string", value: (t) => String(t.passed) },
    { header: "verified", kind: "string", value: (t) => String(t.verified) },
    { header: "recordedAt", kind: "string", value: (t) => t.recordedAt },
  ] satisfies ReadonlyArray<CsvColumnDef<BenchmarkTrialDto>>;
  const csvText = serializeToCsv(csvHeader, rawReport.trials);

  const validation = validateBenchmarkReportSemantic(rawReport, csvText);
  if (!validation.valid) {
    throw new Error(
      `Generated benchmark failed semantic validation: ${validation.errors.join("; ")}`,
    );
  }

  fs.writeFileSync(
    path.join(BENCHMARK_DIR, "benchmark-results.json"),
    JSON.stringify(rawReport, null, 2),
  );
  fs.writeFileSync(path.join(BENCHMARK_DIR, "benchmark-results.csv"), csvText);

  console.log(JSON.stringify({ ok: true, scenarios: rawReport.scenarios }, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
