import "dotenv/config";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { chromium, type Page } from "playwright";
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
import { closeHttpServer, listenHttpServer } from "./test-server-lifecycle.js";

const EDGE_PATH = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const EVIDENCE_DIR = path.resolve(process.cwd(), "..", "docs", "evidence", "phase15f");
const FRONTEND_DIST = path.resolve(process.cwd(), "..", "frontend", "dist");

const AUTH_CFG: AuthEnvConfig = {
  jwtSecret: "phase15f_a11y_visual_jwt_secret_32plus_chars",
  csrfSecret: "phase15f_a11y_visual_csrf_secret_32plus_chars",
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
  return "application/octet-stream";
}

function startProxy(apiPort: number, uiPort: number): Promise<http.Server> {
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

interface AxeFindingSummary {
  route: string;
  critical: number;
  serious: number;
  moderate: number;
  minor: number;
  violations: Array<{
    id: string;
    impact: string;
    nodes: number;
    help: string;
    targets?: string[];
  }>;
}

async function runAxeScan(page: Page, routeLabel: string): Promise<AxeFindingSummary> {
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  let critical = 0;
  let serious = 0;
  let moderate = 0;
  let minor = 0;
  const violations = results.violations.map((v) => {
    const impact = v.impact ?? "minor";
    if (impact === "critical") critical++;
    else if (impact === "serious") serious++;
    else if (impact === "moderate") moderate++;
    else minor++;
    return {
      id: v.id,
      impact,
      nodes: v.nodes.length,
      help: v.help,
      targets: v.nodes.slice(0, 3).map((n) => n.target.join(" ")),
    };
  });
  return { route: routeLabel, critical, serious, moderate, minor, violations };
}

async function main() {
  fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
  const dbUrl = assertSafeTestDatabaseUrl({
    testDatabaseUrl: process.env.TEST_DATABASE_URL,
    devDatabaseUrl: process.env.DATABASE_URL,
  }).url;
  initDatabasePool(dbUrl);
  const prisma = getPrismaClient();
  await assertConnectedTestDatabaseIdentity(prisma);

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
  await seedRbac(prisma);
  const catalog = await seedCatalog(prisma);
  await seedSales(prisma, catalog.products);

  const pw = new PasswordService(10);
  const creds = {
    admin: { email: "admin@intentflow.demo", pass: "Phase15fAdminPass!123" },
    manager: { email: "manager@intentflow.demo", pass: "Phase15fMgrPass!123" },
    viewer: { email: "viewer@intentflow.demo", pass: "Phase15fViewerPass!123" },
  };
  for (const c of Object.values(creds)) {
    const u = await prisma.user.findUnique({ where: { email: c.email } });
    if (u) {
      await prisma.user.update({
        where: { id: u.id },
        data: { passwordHash: await pw.hash(c.pass) },
      });
    }
  }

  const cases = loadEvaluationCases();
  const eval02 = cases.find((c) => c.id === "eval-02")!;
  const eval03 = cases.find((c) => c.id === "eval-03")!;
  const eval04 = cases.find((c) => c.id === "eval-04")!;
  let activeSample: ProviderIntentOutput = eval04.providerSample;
  let intentCallCount = 0;

  const fakeProvider: IntentProvider = {
    providerId: "fake-phase15f-a11y",
    modelId: "fake-gemini-2.5-flash",
    interpret: async () => {
      intentCallCount++;
      return {
        providerId: "fake-phase15f-a11y",
        modelId: "fake-gemini-2.5-flash",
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
        GEMINI_API_KEY: "test_key_1234",
        AI_RATE_LIMIT_MAX: "500",
      }),
      intentProvider: fakeProvider,
      referenceClock: new FixedReferenceClock("2026-12-02T12:00:00.000Z"),
    },
  });

  const apiPort = 4124;
  const uiPort = 5189;
  const apiServer = http.createServer(app);
  await listenHttpServer(apiServer, apiPort);
  const uiServer = await startProxy(apiPort, uiPort);
  const browser = await chromium.launch({ executablePath: EDGE_PATH, headless: true });

  const axeResults: AxeFindingSummary[] = [];
  const overflowIssues: Array<{ label: string; scrollWidth: number; innerWidth: number }> = [];
  const globalComposerTests: Record<string, string> = {};

  const checkOverflow = async (page: Page, label: string) => {
    const res = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    if (res.scrollWidth > res.innerWidth) {
      overflowIssues.push({ label, ...res });
    }
  };

  const signIn = async (page: Page, email: string, pass: string) => {
    await page.goto(`http://127.0.0.1:${uiPort}/login`, { waitUntil: "domcontentloaded" });
    await page.getByLabel(/email/i).waitFor({ timeout: 10_000 });
    await page.getByLabel(/email/i).fill(email);
    await page.locator("#login-password").fill(pass);
    await page.getByRole("button", { name: /^sign in$/i }).click();
    await page.waitForURL(/\/app/, { timeout: 10_000 });
  };

  try {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();

    // 01-login-light
    await page.goto(`http://127.0.0.1:${uiPort}/login`, { waitUntil: "domcontentloaded" });
    await page.getByLabel(/email/i).waitFor();
    axeResults.push(await runAxeScan(page, "login-light"));
    await checkOverflow(page, "login-1440");
    await page.screenshot({ path: path.join(EVIDENCE_DIR, "01-login-light.png"), fullPage: true });

    // 02-dashboard-light & 04-dashboard-composer
    await signIn(page, creds.admin.email, creds.admin.pass);
    await page.waitForTimeout(500);
    axeResults.push(await runAxeScan(page, "dashboard-light"));
    await checkOverflow(page, "dashboard-light-1440");
    await page.screenshot({
      path: path.join(EVIDENCE_DIR, "02-dashboard-light.png"),
      fullPage: true,
    });
    await page.getByTestId("dashboard-intent-composer").screenshot({
      path: path.join(EVIDENCE_DIR, "04-dashboard-composer.png"),
    });

    // 13-business-table & Global Composer via Ctrl+J + Escape focus restoration
    await page.goto(`http://127.0.0.1:${uiPort}/app/products`, { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(500);
    axeResults.push(await runAxeScan(page, "products-table-light"));
    await page.screenshot({
      path: path.join(EVIDENCE_DIR, "13-business-table.png"),
      fullPage: true,
    });

    // Focus trigger, press Ctrl+J, Escape restores focus
    const trigger = page.getByTestId("global-intent-trigger");
    await trigger.focus();
    await page.keyboard.press("Control+j");
    await page.getByTestId("global-intent-composer").waitFor({ state: "visible" });
    axeResults.push(await runAxeScan(page, "global-composer-light"));
    await page.screenshot({ path: path.join(EVIDENCE_DIR, "03-global-composer-light.png") });
    await page.keyboard.press("Escape");
    await page.getByTestId("global-intent-composer").waitFor({ state: "hidden" });
    globalComposerTests.escapeAndKeyboardOpen = "PASS";

    // Submit read-only S04 through Global Composer from /app/products
    intentCallCount = 0;
    activeSample = eval04.providerSample;
    await trigger.click();
    await page.getByLabel(/global business objective/i).fill(eval04.objective);
    await page
      .getByTestId("global-intent-composer")
      .getByRole("button", { name: /run intent/i })
      .click();
    await page.waitForURL("**/app/intent", { timeout: 10_000 });
    await page.getByTestId("verification-panel").waitFor({ state: "visible", timeout: 15_000 });
    await page.getByText("PASSED").first().waitFor({ state: "visible" });
    if (intentCallCount !== 1) {
      throw new Error(`Expected 1 provider call from global composer, got ${intentCallCount}`);
    }
    globalComposerTests.readOnlySubmitSingleCall = "PASS";

    await page.screenshot({
      path: path.join(EVIDENCE_DIR, "06-verified-sales-results.png"),
      fullPage: true,
    });
    await page.getByTestId("verification-panel").screenshot({
      path: path.join(EVIDENCE_DIR, "11-verification-panel.png"),
    });
    axeResults.push(await runAxeScan(page, "intent-verified-light"));

    // 05-intent-workspace-light (initial composer)
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByLabel(/natural-language objective/i).waitFor();
    await page.screenshot({
      path: path.join(EVIDENCE_DIR, "05-intent-workspace-light.png"),
      fullPage: true,
    });

    // 07-price-approval & 10-workflow-graph + explicit rejection via Global Composer
    activeSample = eval03.providerSample;
    await page.getByTestId("global-intent-trigger").click();
    await page.getByLabel(/global business objective/i).fill(eval03.objective);
    await page
      .getByTestId("global-intent-composer")
      .getByRole("button", { name: /run intent/i })
      .click();
    await page.getByTestId("approval-panel").waitFor({ state: "visible", timeout: 15_000 });
    await page.waitForTimeout(300);
    axeResults.push(await runAxeScan(page, "price-approval-light"));
    await page.screenshot({
      path: path.join(EVIDENCE_DIR, "07-price-approval.png"),
      fullPage: true,
    });
    await page.screenshot({ path: path.join(EVIDENCE_DIR, "10-workflow-graph.png") });
    await page.getByRole("button", { name: /reject operation/i }).click();
    await page.getByText("CANCELLED").first().waitFor({ state: "visible", timeout: 10_000 });
    globalComposerTests.consequentialApprovalAndRejection = "PASS";

    // 08-purchase-order-approval
    activeSample = eval02.providerSample;
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByLabel(/natural-language objective/i).fill(eval02.objective);
    await page.getByRole("button", { name: /submit intent/i }).click();
    await page.getByTestId("approval-panel").waitFor({ state: "visible", timeout: 15_000 });
    await page.screenshot({
      path: path.join(EVIDENCE_DIR, "08-purchase-order-approval.png"),
      fullPage: true,
    });

    // 09-clarification
    const eval06 = cases.find((c) => c.id === "eval-06")!;
    activeSample = eval06.providerSample;
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByLabel(/natural-language objective/i).fill(eval06.objective);
    await page.getByRole("button", { name: /submit intent/i }).click();
    await page.getByTestId("clarification-panel").waitFor({ state: "visible", timeout: 15_000 });
    await page.screenshot({
      path: path.join(EVIDENCE_DIR, "09-clarification.png"),
      fullPage: true,
    });

    // 12-workflow-history & 14-benchmark-lab
    await page.goto(`http://127.0.0.1:${uiPort}/app/workflows`, { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(400);
    axeResults.push(await runAxeScan(page, "workflow-history-light"));
    await page.screenshot({
      path: path.join(EVIDENCE_DIR, "12-workflow-history.png"),
      fullPage: true,
    });

    await page.goto(`http://127.0.0.1:${uiPort}/app/benchmarks`, { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(500);
    axeResults.push(await runAxeScan(page, "benchmark-lab-light"));
    await page.screenshot({
      path: path.join(EVIDENCE_DIR, "14-benchmark-lab.png"),
      fullPage: true,
    });

    // Dark theme: 15-dashboard-dark, 16-global-composer-dark, 17-intent-workspace-dark
    await page.getByTestId("user-menu-trigger").click();
    await page.getByTestId("theme-toggle").click();
    await page.keyboard.press("Escape");
    await page.goto(`http://127.0.0.1:${uiPort}/app/overview`, { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(500);
    axeResults.push(await runAxeScan(page, "dashboard-dark"));
    await page.screenshot({
      path: path.join(EVIDENCE_DIR, "15-dashboard-dark.png"),
      fullPage: true,
    });

    await page.getByTestId("global-intent-trigger").click();
    await page.getByTestId("global-intent-composer").waitFor({ state: "visible" });
    await page.screenshot({ path: path.join(EVIDENCE_DIR, "16-global-composer-dark.png") });
    await page.keyboard.press("Escape");

    await page.goto(`http://127.0.0.1:${uiPort}/app/intent`, { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(400);
    axeResults.push(await runAxeScan(page, "intent-workspace-dark"));
    await page.screenshot({
      path: path.join(EVIDENCE_DIR, "17-intent-workspace-dark.png"),
      fullPage: true,
    });

    // Responsive checks: 1366x768, 1280x800, 768x1024, 390x844, 360x800
    for (const vp of [
      { width: 1366, height: 768 },
      { width: 1280, height: 800 },
      { width: 768, height: 1024 },
      { width: 390, height: 844 },
      { width: 360, height: 800 },
    ]) {
      await page.setViewportSize(vp);
      await page.waitForTimeout(150);
      await checkOverflow(page, `intent-${vp.width}x${vp.height}`);
    }

    // Mobile screenshots (390x844): 18-mobile-dashboard, 19-mobile-composer, 20-mobile-approval
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByTestId("user-menu-trigger").click();
    await page.getByTestId("theme-toggle").click(); // back to system/light
    await page.getByTestId("theme-toggle").click(); // light
    await page.keyboard.press("Escape");
    await page.goto(`http://127.0.0.1:${uiPort}/app/overview`, { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(400);
    await checkOverflow(page, "mobile-dashboard-390");
    await page.screenshot({ path: path.join(EVIDENCE_DIR, "18-mobile-dashboard.png") });

    await page.getByTestId("global-intent-trigger").click();
    await page.getByTestId("global-intent-composer").waitFor({ state: "visible" });
    await page.screenshot({ path: path.join(EVIDENCE_DIR, "19-mobile-composer.png") });
    await page.keyboard.press("Escape");

    activeSample = eval03.providerSample;
    await page.goto(`http://127.0.0.1:${uiPort}/app/intent`, { waitUntil: "domcontentloaded" });
    await page.getByLabel(/natural-language objective/i).fill(eval03.objective);
    await page.getByRole("button", { name: /submit intent/i }).click();
    await page.getByTestId("approval-panel").waitFor({ state: "visible", timeout: 15_000 });
    await checkOverflow(page, "mobile-approval-390");
    await page.getByTestId("approval-panel").screenshot({
      path: path.join(EVIDENCE_DIR, "20-mobile-approval.png"),
    });

    await ctx.close();

    // Viewer RBAC check: Viewer submits prohibited price mutation via Global Composer and backend blocks it
    const viewerCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const viewerPage = await viewerCtx.newPage();
    await signIn(viewerPage, creds.viewer.email, creds.viewer.pass);
    activeSample = eval03.providerSample;
    await viewerPage.getByTestId("global-intent-trigger").click();
    await viewerPage.getByLabel(/global business objective/i).fill(eval03.objective);
    await viewerPage
      .getByTestId("global-intent-composer")
      .getByRole("button", { name: /run intent/i })
      .click();
    await viewerPage.waitForURL("**/app/intent", { timeout: 10_000 });
    await viewerPage.getByText("BLOCKED").first().waitFor({ state: "visible", timeout: 15_000 });
    if ((await viewerPage.getByTestId("approval-panel").count()) !== 0) {
      throw new Error("Viewer should not receive an approval panel for unauthorized mutation");
    }
    globalComposerTests.viewerDenied = "PASS";
    await viewerCtx.close();

    const totalCritical = axeResults.reduce((a, b) => a + b.critical, 0);
    const totalSerious = axeResults.reduce((a, b) => a + b.serious, 0);
    console.log(
      JSON.stringify(
        {
          ok: overflowIssues.length === 0,
          totalCritical,
          totalSerious,
          axeResults,
          overflowIssues,
          globalComposerTests,
          screenshotsCaptured: fs.readdirSync(EVIDENCE_DIR).filter((f) => f.endsWith(".png"))
            .length,
        },
        null,
        2,
      ),
    );
  } finally {
    await browser.close();
    await closeHttpServer(uiServer);
    await closeHttpServer(apiServer);
    await closeDatabase();
  }
}

void main();
