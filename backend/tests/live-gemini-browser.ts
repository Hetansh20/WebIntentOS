import "dotenv/config";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { chromium, type Browser } from "playwright";
import { seedCatalog } from "../prisma/seed/catalog.seed.js";
import { seedRbac } from "../prisma/seed/rbac.seed.js";
import { seedSales } from "../prisma/seed/sales.seed.js";
import { createApp } from "../src/app.js";
import { parseAiEnv, type AuthEnvConfig } from "../src/config/env.js";
import { closeDatabase, getPrismaClient, initDatabasePool } from "../src/database/client.js";
import { benchmarkValuesEqual } from "../src/modules/benchmarks/benchmark-equality.js";
import {
  assertConnectedTestDatabaseIdentity,
  assertSafeTestDatabaseUrl,
} from "../src/database/test-db-guard.js";
import { createIntentProviderFromEnv } from "../src/engines/intent/providers/provider.factory.js";
import type { IntentProvider } from "../src/engines/intent/providers/intent-provider.js";
import { FixedReferenceClock } from "../src/engines/intent/reference-clock.js";
import { buildPrismaTimestampFilter, resolveDateWindow } from "../src/business/date-range.js";
import {
  computePercentageChange,
  decimalToPaise,
  paiseToInrString,
  signedPaiseToDeltaString,
} from "../src/business/money.js";
import { AuthRepository } from "../src/modules/auth/auth.repository.js";
import { PasswordService } from "../src/security/password.service.js";
import { closeHttpServer, listenHttpServer } from "./test-server-lifecycle.js";

const EDGE_PATH = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const FRONTEND_DIST = path.resolve(process.cwd(), "..", "frontend", "dist");
const EVIDENCE_DIR = path.resolve(process.cwd(), "..", "docs", "evidence", "phase15");

const AUTH_CFG: AuthEnvConfig = {
  jwtSecret: "phase15_live_gemini_jwt_secret_32plus_chars",
  csrfSecret: "phase15_live_gemini_csrf_secret_32plus_chars",
  jwtIssuer: "intentflow-api",
  jwtAudience: "intentflow-web",
  jwtExpiresInSeconds: 3600,
  sessionTtlSeconds: 3600,
  bcryptRounds: 10,
  cookieSecure: false,
  authRateLimitMax: 50,
  authRateLimitWindowMs: 60_000,
};

function mimeTypeFor(filePath: string): string {
  if (filePath.endsWith(".html")) return "text/html; charset=utf-8";
  if (filePath.endsWith(".js")) return "application/javascript; charset=utf-8";
  if (filePath.endsWith(".css")) return "text/css; charset=utf-8";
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

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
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
    (sum, order) => sum + order.items.reduce((units, item) => units + item.quantity, 0),
    0,
  );
  const productTotals = new Map<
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
      const current = productTotals.get(item.product.id) ?? {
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
      productTotals.set(item.product.id, current);
    }
  }
  const topProducts = [...productTotals.values()]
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

async function verifySalesComparison(payload: unknown): Promise<boolean> {
  const expectedA = await buildSalesPeriodOracle("2026-10-01", "2026-10-31");
  const expectedB = await buildSalesPeriodOracle("2026-11-01", "2026-11-30");
  const root = asRecord(payload);
  const data = asRecord(root?.data) ?? root;
  const periodA = asRecord(data?.periodA);
  const periodB = asRecord(data?.periodB);
  const delta = asRecord(data?.delta);
  const expectedDelta = {
    absoluteRevenueDifferenceInr: signedPaiseToDeltaString(
      expectedB.revenuePaise - expectedA.revenuePaise,
    ),
    percentageChange: computePercentageChange(expectedB.revenuePaise, expectedA.revenuePaise),
    percentageChangeAvailable: expectedA.revenuePaise !== 0,
    orderCountDifference: expectedB.qualifyingOrderCount - expectedA.qualifyingOrderCount,
    unitsSoldDifference: expectedB.unitsSold - expectedA.unitsSold,
  };
  const periodMatches = (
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
  return (
    data?.rankingMetric === "NET_REVENUE_DESC_UNITS_DESC_SKU_ASC" &&
    periodMatches(periodA, expectedA, "Period A") &&
    periodMatches(periodB, expectedB, "Period B") &&
    benchmarkValuesEqual(delta, expectedDelta) &&
    benchmarkValuesEqual(data?.topProductsInPeriodB, expectedB.topProducts)
  );
}

async function main() {
  fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
  const aiConfig = parseAiEnv(process.env);
  if (!aiConfig.aiEnabled || !aiConfig.geminiApiKey) {
    console.log(
      JSON.stringify({
        ok: false,
        status: "BLOCKED",
        reason: "AI_ENABLED or GEMINI_API_KEY missing",
      }),
    );
    process.exit(1);
  }
  const provider = createIntentProviderFromEnv(aiConfig);
  const providerInvocations: Array<{
    invocationId: string;
    userObjective: string;
    providerId: string;
    modelId: string;
  }> = [];
  const liveProvider: IntentProvider = {
    providerId: provider.providerId,
    modelId: provider.modelId,
    interpret: async (request, options) => {
      const invocation = {
        invocationId: `live-gemini-${providerInvocations.length + 1}`,
        userObjective: request.userObjective,
        providerId: provider.providerId,
        modelId: provider.modelId,
      };
      providerInvocations.push(invocation);
      return provider.interpret(request, options);
    },
  };
  const verifiedTarget = assertSafeTestDatabaseUrl({
    testDatabaseUrl: process.env.TEST_DATABASE_URL,
    devDatabaseUrl: process.env.DATABASE_URL,
  });
  initDatabasePool(verifiedTarget.url);
  const prisma = getPrismaClient();
  await assertConnectedTestDatabaseIdentity(prisma, verifiedTarget.databaseName);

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

  const app = createApp({
    auth: { authConfig: AUTH_CFG, authStore: new AuthRepository(prisma) },
    prisma,
    intent: {
      aiConfig,
      intentProvider: liveProvider,
      referenceClock: new FixedReferenceClock("2026-12-02T12:00:00.000Z"),
    },
  });

  const apiPort = 4116;
  const uiPort = 5181;
  let apiServer: http.Server | undefined;
  let uiServer: http.Server | undefined;
  let browser: Browser | undefined;

  try {
    apiServer = await listenHttpServer(http.createServer(app), apiPort);
    uiServer = await startStaticAndProxyServer(apiPort, uiPort);
    browser = await chromium.launch({ executablePath: EDGE_PATH, headless: true });
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    await page.goto(`http://127.0.0.1:${uiPort}/login`, { waitUntil: "networkidle" });
    await page.getByLabel(/email/i).fill("admin@intentflow.demo");
    await page.locator("#login-password").fill(adminPass);
    await page.getByRole("button", { name: /^sign in$/i }).click();
    await page.waitForURL(/\/app/, { waitUntil: "commit", timeout: 15_000 });

    await page.goto(`http://127.0.0.1:${uiPort}/app/intent`, { waitUntil: "networkidle" });
    const objective =
      "Compare November 2026 sales with October 2026 and show the five best-selling products.";
    const trialStartedAt = new Date();
    await page.getByLabel(/natural-language objective/i).fill(objective);
    await page.getByRole("button", { name: /submit intent/i }).click();

    await page
      .getByRole("button", { name: /execute workflow/i })
      .waitFor({ state: "visible", timeout: 25_000 });
    await page.getByRole("button", { name: /execute workflow/i }).click();
    await page.getByTestId("verification-panel").waitFor({ state: "visible", timeout: 15_000 });
    await page.getByText("PASSED").first().waitFor({ state: "visible", timeout: 10_000 });

    const workflows = await prisma.workflow.findMany({
      where: {
        ownerUserId: adminUser.id,
        rawObjective: objective,
        createdAt: { gte: trialStartedAt },
      },
      include: { steps: true, verifications: true, approvals: true, clarifications: true },
    });
    if (workflows.length !== 1) {
      throw new Error(`Expected one actor/objective-bound workflow, found ${workflows.length}.`);
    }
    const wf = workflows[0]!;
    const verification = wf.verifications.sort(
      (a, b) => b.createdAt.getTime() - a.createdAt.getTime(),
    )[0];
    const requiredGoals =
      verification && Array.isArray(verification.requiredGoalsJson)
        ? verification.requiredGoalsJson.filter((goal): goal is string => typeof goal === "string")
        : [];
    const verifiedGoals =
      verification && Array.isArray(verification.verifiedGoalsJson)
        ? verification.verifiedGoalsJson.filter((goal): goal is string => typeof goal === "string")
        : [];
    const coverageVerified =
      verification !== undefined &&
      verification.allMandatoryGoalsSatisfied &&
      requiredGoals.length > 0 &&
      benchmarkValuesEqual([...requiredGoals].sort(), [...verifiedGoals].sort());
    const providerInvocation = providerInvocations.length === 1 ? providerInvocations[0] : null;
    if (
      !providerInvocation ||
      providerInvocation.userObjective !== objective ||
      wf.ownerUserId !== adminUser.id ||
      wf.rawObjective !== objective ||
      wf.status !== "COMPLETED" ||
      wf.verificationStatus !== "PASSED" ||
      verification?.status !== "PASSED" ||
      !coverageVerified ||
      wf.approvals.some((approval) => approval.status === "PENDING") ||
      wf.clarifications.some((clarification) => clarification.status === "OPEN")
    ) {
      throw new Error(
        "Live Gemini workflow did not satisfy actor, completion, and goal coverage checks.",
      );
    }
    const salesComparisonStep = wf.steps.find((step) => step.actionId === "sales.compare");
    const salesOraclePassed = await verifySalesComparison(salesComparisonStep?.outputJson);
    if (!salesOraclePassed) {
      throw new Error("Live Gemini sales comparison did not match the PostgreSQL oracle.");
    }
    const expectedProducts = asRecord(salesComparisonStep?.outputJson);
    const salesData = asRecord(expectedProducts?.data) ?? expectedProducts;
    const expectedTopProducts = Array.isArray(salesData?.topProductsInPeriodB)
      ? salesData.topProductsInPeriodB.map(asRecord)
      : [];
    const renderedRows = await page
      .getByRole("table")
      .filter({ hasText: "Rank" })
      .locator("tbody tr")
      .allTextContents();
    if (
      expectedTopProducts.length !== 5 ||
      renderedRows.length !== expectedTopProducts.length ||
      expectedTopProducts.some(
        (product, index) =>
          !product ||
          !renderedRows[index]?.includes(
            String(product.name ?? product.productName ?? product.sku),
          ) ||
          !renderedRows[index]?.includes(String(product.unitsSold)),
      )
    ) {
      throw new Error("Rendered sales products did not match the verified workflow result.");
    }
    await page.screenshot({ path: path.join(EVIDENCE_DIR, "live-gemini-scenario04.png") });

    const auditCount = await prisma.auditLog.count({ where: { workflowId: wf.id } });
    if (auditCount === 0) {
      throw new Error("Live Gemini workflow has no persisted audit events.");
    }
    console.log(
      JSON.stringify(
        {
          ok: true,
          model: providerInvocation.modelId,
          providerId: providerInvocation.providerId,
          providerInvocationId: providerInvocation.invocationId,
          providerObjective: providerInvocation.userObjective,
          actorUserId: adminUser.id,
          objective,
          workflowId: wf.id,
          status: wf.status,
          verificationStatus: wf.verificationStatus,
          verificationRunStatus: verification.status,
          allMandatoryGoalsSatisfied: verification.allMandatoryGoalsSatisfied,
          requiredGoals,
          verifiedGoals,
          salesOraclePassed,
          auditCount,
        },
        null,
        2,
      ),
    );
    await ctx.close();
  } finally {
    await browser?.close();
    await closeHttpServer(uiServer);
    await closeHttpServer(apiServer);
    await prisma.auditLog.deleteMany();
    await prisma.workflowStepVerification.deleteMany();
    await prisma.workflowVerification.deleteMany();
    await prisma.workflowRecoveryAttempt.deleteMany();
    await prisma.workflowClarification.deleteMany();
    await prisma.workflowStepAttempt.deleteMany();
    await prisma.workflowExecution.deleteMany();
    await prisma.workflowApproval.deleteMany();
    await prisma.workflowStep.deleteMany();
    await prisma.workflow.deleteMany();
    await closeDatabase();
  }
}

main().catch((err) => {
  console.error("LIVE_GEMINI_BROWSER_ERROR:", err instanceof Error ? err.message : String(err));
  process.exit(1);
});
