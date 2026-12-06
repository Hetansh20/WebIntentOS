import "dotenv/config";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { chromium } from "playwright";
import type { ProviderIntentOutput } from "@intentflow/shared";
import { seedCatalog } from "../prisma/seed/catalog.seed.js";
import { seedRbac } from "../prisma/seed/rbac.seed.js";
import { seedSales } from "../prisma/seed/sales.seed.js";
import { createApp } from "../src/app.js";
import { parseAiEnv, type AuthEnvConfig } from "../src/config/env.js";
import { closeDatabase, getPrismaClient, initDatabasePool } from "../src/database/client.js";
import {
  assertConnectedTestDatabaseIdentity,
  assertSafeTestDatabaseUrl,
} from "../src/database/test-db-guard.js";
import { loadEvaluationCases } from "../src/engines/intent/evaluation.js";
import type { IntentProvider } from "../src/engines/intent/providers/intent-provider.js";
import { FixedReferenceClock } from "../src/engines/intent/reference-clock.js";
import { AuthRepository } from "../src/modules/auth/auth.repository.js";
import { PasswordService } from "../src/security/password.service.js";

const EDGE_PATH = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const EVIDENCE_DIR = path.resolve(process.cwd(), "..", "docs", "evidence", "phase13");
const FRONTEND_DIST = path.resolve(process.cwd(), "..", "frontend", "dist");

const AUTH_CFG: AuthEnvConfig = {
  jwtSecret: "phase13_browser_acceptance_jwt_secret_32plus_chars",
  csrfSecret: "phase13_browser_acceptance_csrf_secret_32plus_chars",
  jwtIssuer: "intentflow-api",
  jwtAudience: "intentflow-web",
  jwtExpiresInSeconds: 3600,
  sessionTtlSeconds: 3600,
  bcryptRounds: 10,
  cookieSecure: false,
  authRateLimitMax: 200,
  authRateLimitWindowMs: 60_000,
};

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

  return new Promise((resolve) => {
    server.listen(uiPort, "127.0.0.1", () => resolve(server));
  });
}

async function cleanWorkflowState() {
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
}

async function main() {
  fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
  const verifiedTarget = assertSafeTestDatabaseUrl({
    testDatabaseUrl: process.env.TEST_DATABASE_URL,
    devDatabaseUrl: process.env.DATABASE_URL,
  });

  initDatabasePool(verifiedTarget.url);
  const prisma = getPrismaClient();
  await assertConnectedTestDatabaseIdentity(prisma, verifiedTarget.databaseName);

  await cleanWorkflowState();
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

  const creds = {
    admin: { email: "admin@intentflow.demo", pass: "AdminPass123!" },
    manager: { email: "manager@intentflow.demo", pass: "ManagerPass123!" },
    viewer: { email: "viewer@intentflow.demo", pass: "ViewerPass123!" },
  };

  for (const u of [
    {
      name: "Admin User",
      email: creds.admin.email,
      pass: creds.admin.pass,
      roleId: roleIds.get("ADMIN")!,
    },
    {
      name: "Manager User",
      email: creds.manager.email,
      pass: creds.manager.pass,
      roleId: roleIds.get("MANAGER")!,
    },
    {
      name: "Viewer User",
      email: creds.viewer.email,
      pass: creds.viewer.pass,
      roleId: roleIds.get("VIEWER")!,
    },
  ]) {
    const hash = await passwordService.hash(u.pass);
    await prisma.user.upsert({
      where: { email: u.email },
      update: { passwordHash: hash, roleId: u.roleId, isActive: true },
      create: {
        name: u.name,
        email: u.email,
        passwordHash: hash,
        roleId: u.roleId,
        isActive: true,
      },
    });
  }

  const cases = loadEvaluationCases();
  const eval01 = cases.find((c) => c.id === "eval-01")!;
  const eval02 = cases.find((c) => c.id === "eval-02")!;
  const eval03 = cases.find((c) => c.id === "eval-03")!;
  const eval04 = cases.find((c) => c.id === "eval-04")!;
  const eval06 = cases.find((c) => c.id === "eval-06")!;

  let activeSample: ProviderIntentOutput = eval01.providerSample;
  const aiConfig = parseAiEnv({
    AI_ENABLED: "true",
    GEMINI_API_KEY: "test_only_key_1234",
    AI_RATE_LIMIT_MAX: "500",
  });
  const fakeProvider: IntentProvider = {
    providerId: "fake-browser-acceptance",
    modelId: "fake-gemini-2.5-flash",
    interpret: async () => ({
      providerId: "fake-browser-acceptance",
      modelId: "fake-gemini-2.5-flash",
      rawText: JSON.stringify(activeSample),
      parsed: activeSample,
      latencyMs: 5,
    }),
  };

  const app = createApp({
    rateLimitMax: 2000,
    auth: {
      authConfig: AUTH_CFG,
      authStore: new AuthRepository(prisma),
    },
    prisma,
    intent: {
      aiConfig,
      intentProvider: fakeProvider,
      referenceClock: new FixedReferenceClock("2026-12-02T12:00:00.000Z"),
    },
  });

  const apiPort = 4113;
  const uiPort = 5179;
  const apiServer = app.listen(apiPort, "127.0.0.1");
  const uiServer = await startStaticAndProxyServer(apiPort, uiPort);

  const browser = await chromium.launch({
    executablePath: EDGE_PATH,
    headless: true,
  });

  const pageErrors: string[] = [];
  const server5xx: string[] = [];
  const consoleErrors: string[] = [];
  const overflowIssues: string[] = [];

  const attachListeners = (page: import("playwright").Page) => {
    page.on("pageerror", (err) => pageErrors.push(err.message));
    page.on("console", (msg) => {
      if (msg.type() === "error") {
        const text = msg.text();
        if (!text.includes("403") && !text.includes("401")) {
          consoleErrors.push(text);
        }
      }
    });
    page.on("response", (res) => {
      if (res.status() >= 500) server5xx.push(`${res.status()} ${res.url()}`);
    });
  };

  const signIn = async (page: import("playwright").Page, email: string, pass: string) => {
    await page.goto(`http://127.0.0.1:${uiPort}/login`, { waitUntil: "networkidle" });
    await page.getByLabel(/email/i).fill(email);
    await page.locator("#login-password").fill(pass);
    await page.getByRole("button", { name: /^sign in$/i }).click();
    await page.waitForURL(/\/app/, { waitUntil: "commit", timeout: 15_000 });
  };

  const results: Record<string, string> = {};
  let activePage: import("playwright").Page | null = null;

  try {
    // --- Admin Scenarios 01, 03, 04, 06, 07, Rejection, History, Audit, Responsive ---
    const adminCtx = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      acceptDownloads: true,
    });
    const page = await adminCtx.newPage();
    activePage = page;
    attachListeners(page);
    await signIn(page, creds.admin.email, creds.admin.pass);

    // Scenario 01: Failed Payments + CSV Download
    await page.goto(`http://127.0.0.1:${uiPort}/app/intent`, { waitUntil: "networkidle" });
    await page.screenshot({ path: path.join(EVIDENCE_DIR, "01-workspace-initial.png") });
    activeSample = eval01.providerSample;
    await page.getByLabel(/natural-language objective/i).fill(eval01.objective);
    await page.getByRole("button", { name: /submit intent/i }).click();
    await page
      .getByRole("button", { name: /execute workflow/i })
      .waitFor({ state: "visible", timeout: 10_000 });
    await page.screenshot({ path: path.join(EVIDENCE_DIR, "02-scenario01-plan-graph.png") });
    await page.getByRole("button", { name: /execute workflow/i }).click();
    await page.getByTestId("verification-panel").waitFor({ state: "visible" });
    await page.getByText("PASSED").first().waitFor({ state: "visible" });
    await page.getByText("73,794.00").waitFor({ state: "visible" });

    const downloadPromise = page.waitForEvent("download");
    await page.getByRole("button", { name: /download csv/i }).click();
    const download = await downloadPromise;
    const dlPath = await download.path();
    const csvText = dlPath ? fs.readFileSync(dlPath, "utf8") : "";
    if (!csvText.includes("PAY-2026-")) throw new Error("Downloaded CSV missing payment rows");
    const csvLines = csvText.trim().split(/\r?\n/);
    if (csvLines.length !== 9) {
      throw new Error(
        `Expected 9 CSV lines (1 header + 8 failed payments), got ${csvLines.length}`,
      );
    }
    const reportCountAfter01 = await prisma.report.count();
    if (reportCountAfter01 !== 1) {
      throw new Error(`Expected exactly 1 report after Scenario 01, got ${reportCountAfter01}`);
    }
    await page.screenshot({ path: path.join(EVIDENCE_DIR, "03-scenario01-verified-results.png") });
    results.scenario01 = "PASS";

    // Scenario 04: Sales Comparison
    activeSample = eval04.providerSample;
    await page.getByLabel(/natural-language objective/i).fill(eval04.objective);
    await page.getByRole("button", { name: /submit intent/i }).click();
    await page
      .getByRole("button", { name: /execute workflow/i })
      .waitFor({ state: "visible", timeout: 10_000 });
    await page.getByRole("button", { name: /execute workflow/i }).click();
    await page.getByTestId("verification-panel").waitFor({ state: "visible" });
    await page.getByRole("cell", { name: "Luxury Eau de Parfum" }).waitFor({ state: "visible" });
    await page.screenshot({ path: path.join(EVIDENCE_DIR, "04-scenario04-sales.png") });
    results.scenario04 = "PASS";

    // Scenario 06: Controlled Recovery (simulate transient failure on executed workflow & recover via UI)
    const latestWf = await prisma.workflow.findFirstOrThrow({ orderBy: { createdAt: "desc" } });
    const latestAttempt = await prisma.workflowStepAttempt.findFirstOrThrow({
      where: { execution: { workflowId: latestWf.id } },
      orderBy: { attemptNumber: "desc" },
    });
    await prisma.workflowStepAttempt.update({
      where: { id: latestAttempt.id },
      data: {
        status: "FAILED",
        outcome: "FAILED_CONFIRMED_NO_EFFECT",
        errorCode: "TRANSIENT_DB_ERROR",
      },
    });
    await prisma.workflow.update({
      where: { id: latestWf.id },
      data: { status: "FAILED" },
    });
    await page.getByRole("button", { name: "Refresh" }).click();
    await page
      .getByRole("button", { name: /run safe recovery check/i })
      .waitFor({ state: "visible" });
    await page.getByRole("button", { name: /run safe recovery check/i }).click();
    await page.getByTestId("recovery-panel").getByText("RETRY_SAFE").waitFor({ state: "visible" });
    await page.screenshot({ path: path.join(EVIDENCE_DIR, "04b-scenario06-recovery.png") });
    results.scenario06 = "PASS";

    // Scenario 03: Price Update + Approval
    const beforeFrg = await prisma.product.findUniqueOrThrow({ where: { sku: "SKU-FRG-001" } });
    const beforeSkn = await prisma.product.findMany({
      where: {
        sku: {
          in: [
            "SKU-SKN-001",
            "SKU-SKN-002",
            "SKU-SKN-003",
            "SKU-SKN-004",
            "SKU-SKN-005",
            "SKU-SKN-006",
          ],
        },
      },
      orderBy: { sku: "asc" },
    });
    activeSample = eval03.providerSample;
    await page.getByLabel(/natural-language objective/i).fill(eval03.objective);
    await page.getByRole("button", { name: /submit intent/i }).click();
    await page
      .getByRole("button", { name: /execute workflow/i })
      .waitFor({ state: "visible", timeout: 10_000 });
    await page.getByRole("button", { name: /execute workflow/i }).click();
    await page.getByTestId("approval-panel").waitFor({ state: "visible" });
    await page.screenshot({ path: path.join(EVIDENCE_DIR, "05-scenario03-approval.png") });
    await page.getByRole("button", { name: /approve exact preview/i }).click();
    await page.getByTestId("verification-panel").waitFor({ state: "visible" });
    const afterSkn = await prisma.product.findMany({
      where: {
        sku: {
          in: [
            "SKU-SKN-001",
            "SKU-SKN-002",
            "SKU-SKN-003",
            "SKU-SKN-004",
            "SKU-SKN-005",
            "SKU-SKN-006",
          ],
        },
      },
      orderBy: { sku: "asc" },
    });
    for (let i = 0; i < beforeSkn.length; i++) {
      const expected = Number((Number(beforeSkn[i]!.priceInr) * 1.1).toFixed(2));
      const actual = Number(Number(afterSkn[i]!.priceInr).toFixed(2));
      if (actual !== expected) {
        throw new Error(
          `Scenario 03 price mismatch for ${beforeSkn[i]!.sku}: ${actual} !== ${expected}`,
        );
      }
    }
    const afterFrg = await prisma.product.findUniqueOrThrow({ where: { sku: "SKU-FRG-001" } });
    if (Number(afterFrg.priceInr) !== Number(beforeFrg.priceInr)) {
      throw new Error("Scenario 03 mutated unrelated SKU-FRG-001!");
    }
    results.scenario03 = "PASS";

    // Explicit Rejection Test
    const beforeRejectPrice = Number(
      (await prisma.product.findUniqueOrThrow({ where: { sku: "SKU-SKN-001" } })).priceInr,
    );
    await page.getByLabel(/natural-language objective/i).fill(eval03.objective);
    await page.getByRole("button", { name: /submit intent/i }).click();
    await page
      .getByRole("button", { name: /execute workflow/i })
      .waitFor({ state: "visible", timeout: 10_000 });
    await page.getByRole("button", { name: /execute workflow/i }).click();
    await page.getByTestId("approval-panel").waitFor({ state: "visible" });
    await page.getByLabel(/optional rejection reason/i).fill("Not authorized for this batch");
    await page.getByRole("button", { name: /reject operation/i }).click();
    await page.getByText("REJECTED").first().waitFor({ state: "visible" });
    const afterRejectPrice = Number(
      (await prisma.product.findUniqueOrThrow({ where: { sku: "SKU-SKN-001" } })).priceInr,
    );
    if (afterRejectPrice !== beforeRejectPrice) {
      throw new Error("Rejected approval mutated SKU-SKN-001 price!");
    }
    results.rejection = "PASS";

    // Scenario 07: Ambiguous Serum + Partial Clarification
    const beforeClarifyTarget = Number(
      (await prisma.product.findUniqueOrThrow({ where: { sku: "SKU-SKN-003" } })).priceInr,
    );
    const beforeClarifyOther = Number(
      (await prisma.product.findUniqueOrThrow({ where: { sku: "SKU-SKN-001" } })).priceInr,
    );
    activeSample = eval06.providerSample;
    await page.getByLabel(/natural-language objective/i).fill(eval06.objective);
    await page.getByRole("button", { name: /submit intent/i }).click();
    await page.getByTestId("clarification-panel").waitFor({ state: "visible" });
    await page.screenshot({ path: path.join(EVIDENCE_DIR, "06-scenario07-clarification.png") });
    const nightSerumRadio = page.getByRole("radio", { name: /Night Repair Serum/i });
    await nightSerumRadio.check();
    await page.getByRole("button", { name: /submit clarification answers/i }).click();
    await page.getByLabel(/percentage adjustment/i).waitFor({ state: "visible" });
    await page.getByLabel(/percentage adjustment/i).fill("10");
    await page.getByRole("button", { name: /submit clarification answers/i }).click();
    await page
      .getByRole("button", { name: /execute workflow/i })
      .waitFor({ state: "visible", timeout: 10_000 });
    await page.getByRole("button", { name: /execute workflow/i }).click();
    await page.getByTestId("approval-panel").waitFor({ state: "visible" });
    await page.getByRole("button", { name: /approve exact preview/i }).click();
    await page.getByTestId("verification-panel").waitFor({ state: "visible" });
    const afterClarifyTarget = Number(
      (await prisma.product.findUniqueOrThrow({ where: { sku: "SKU-SKN-003" } })).priceInr,
    );
    const afterClarifyOther = Number(
      (await prisma.product.findUniqueOrThrow({ where: { sku: "SKU-SKN-001" } })).priceInr,
    );
    if (afterClarifyTarget !== Number((beforeClarifyTarget * 1.1).toFixed(2))) {
      throw new Error(
        `Scenario 07 target SKU-SKN-003 mismatch: ${afterClarifyTarget} vs ${beforeClarifyTarget}`,
      );
    }
    if (afterClarifyOther !== beforeClarifyOther) {
      throw new Error("Scenario 07 mutated non-selected SKU-SKN-001!");
    }
    results.scenario07 = "PASS";

    // Workflow History & Audit Logs
    await page.goto(`http://127.0.0.1:${uiPort}/app/workflows`, { waitUntil: "networkidle" });
    await page.screenshot({ path: path.join(EVIDENCE_DIR, "07-workflow-history.png") });
    await page.goto(`http://127.0.0.1:${uiPort}/app/audit`, { waitUntil: "networkidle" });
    await page.screenshot({ path: path.join(EVIDENCE_DIR, "08-audit-logs.png") });
    await page.goto(`http://127.0.0.1:${uiPort}/app/benchmarks`, { waitUntil: "networkidle" });
    await page.getByText(/Scenario Breakdown/i).waitFor({ state: "visible" });
    await page.screenshot({ path: path.join(EVIDENCE_DIR, "08b-benchmark-lab.png") });

    // Responsive check across 5 viewports
    for (const vp of [
      { width: 1920, height: 1080 },
      { width: 1440, height: 900 },
      { width: 1280, height: 800 },
      { width: 768, height: 1024 },
      { width: 390, height: 844 },
    ]) {
      await page.setViewportSize(vp);
      await page.goto(`http://127.0.0.1:${uiPort}/app/intent`, { waitUntil: "networkidle" });
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth,
      );
      if (overflow) overflowIssues.push(`intent ${vp.width}x${vp.height}`);
      if (vp.width === 390) {
        await page.screenshot({ path: path.join(EVIDENCE_DIR, "09-mobile-390.png") });
      }
    }
    await adminCtx.close();

    // --- Manager Scenario 02: Purchase Order Creation ---
    const mgrCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const mgrPage = await mgrCtx.newPage();
    attachListeners(mgrPage);
    await signIn(mgrPage, creds.manager.email, creds.manager.pass);
    activeSample = eval02.providerSample;
    await mgrPage.goto(`http://127.0.0.1:${uiPort}/app/intent`, { waitUntil: "networkidle" });
    await mgrPage.getByLabel(/natural-language objective/i).fill(eval02.objective);
    await mgrPage.getByRole("button", { name: /submit intent/i }).click();
    await mgrPage.getByRole("button", { name: /execute workflow/i }).waitFor({ state: "visible" });
    await mgrPage.getByRole("button", { name: /execute workflow/i }).click();
    await mgrPage.getByTestId("approval-panel").waitFor({ state: "visible" });
    if ((await prisma.purchaseOrder.count()) !== 0) {
      throw new Error("PO created before approval!");
    }
    await mgrPage.screenshot({ path: path.join(EVIDENCE_DIR, "10-scenario02-po-approval.png") });
    await mgrPage.getByRole("button", { name: /approve exact preview/i }).click();
    await mgrPage.getByTestId("verification-panel").waitFor({ state: "visible" });
    if ((await prisma.purchaseOrder.count()) !== 9) {
      throw new Error("Expected 9 draft POs after Manager approval");
    }
    const poItemsCount = await prisma.purchaseOrderItem.count();
    const poUnitsAgg = await prisma.purchaseOrderItem.aggregate({ _sum: { orderQuantity: true } });
    const nonDraftCount = await prisma.purchaseOrder.count({ where: { status: { not: "DRAFT" } } });
    if (poItemsCount !== 12 || poUnitsAgg._sum.orderQuantity !== 556 || nonDraftCount !== 0) {
      throw new Error(
        `Scenario 02 PO assertion failed: items=${poItemsCount}, units=${poUnitsAgg._sum.orderQuantity}, nonDraft=${nonDraftCount}`,
      );
    }
    results.scenario02 = "PASS";
    await mgrCtx.close();

    // --- Viewer Scenario 05: Unauthorized Viewer ---
    const viewerCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const vPage = await viewerCtx.newPage();
    attachListeners(vPage);
    await signIn(vPage, creds.viewer.email, creds.viewer.pass);
    activeSample = eval03.providerSample;
    await vPage.goto(`http://127.0.0.1:${uiPort}/app/intent`, { waitUntil: "networkidle" });
    await vPage.getByLabel(/natural-language objective/i).fill(eval03.objective);
    await vPage.getByRole("button", { name: /submit intent/i }).click();
    await vPage.getByText("BLOCKED").first().waitFor({ state: "visible" });
    await vPage.screenshot({ path: path.join(EVIDENCE_DIR, "11-scenario05-viewer-blocked.png") });
    await vPage.goto(`http://127.0.0.1:${uiPort}/app/audit`, { waitUntil: "networkidle" });
    await vPage.getByRole("heading", { name: "Access Denied" }).waitFor({ state: "visible" });
    results.scenario05 = "PASS";
    await viewerCtx.close();

    console.log(
      JSON.stringify(
        {
          ok: true,
          results,
          pageErrors,
          consoleErrors,
          server5xx,
          overflowIssues,
        },
        null,
        2,
      ),
    );
    if (
      pageErrors.length > 0 ||
      consoleErrors.length > 0 ||
      server5xx.length > 0 ||
      overflowIssues.length > 0
    ) {
      process.exitCode = 1;
    }
  } catch (err) {
    console.error("BROWSER_ACCEPTANCE_DIAG:", {
      pageErrors,
      consoleErrors,
      server5xx,
      url: activePage?.url?.(),
      bodyText: await activePage
        ?.locator("body")
        .innerText()
        .catch(() => ""),
    });
    throw err;
  } finally {
    await browser.close();
    uiServer.closeAllConnections();
    uiServer.close();
    apiServer.closeAllConnections();
    apiServer.close();
    await cleanWorkflowState();
    await closeDatabase();
  }
  process.exit(process.exitCode ?? 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
