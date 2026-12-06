import "dotenv/config";
import { execSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { chromium, type Page } from "playwright";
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
import { validateBenchmarkReportSemantic } from "../src/modules/benchmarks/benchmark-validator.js";
import { PasswordService } from "../src/security/password.service.js";

const EDGE_PATH = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const FRONTEND_DIST = path.resolve(process.cwd(), "..", "frontend", "dist");
const BENCHMARK_DIR = path.resolve(process.cwd(), "..", "docs", "benchmarks");
const TRIALS_PER_METHOD = 3;
const REFERENCE_CLOCK_ISO = "2026-12-02T12:00:00.000Z";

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
  try {
    return execSync("git rev-parse HEAD", { encoding: "utf8" }).trim();
  } catch {
    return "unknown";
  }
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

  return new Promise((resolve) => {
    server.listen(uiPort, "127.0.0.1", () => resolve(server));
  });
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid] ?? 0;
  return ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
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
  await prisma.user.upsert({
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
  const fakeProvider: IntentProvider = {
    providerId: "fake-benchmark-runner",
    modelId: "fake-gemini-2.5-flash",
    interpret: async () => ({
      providerId: "fake-benchmark-runner",
      modelId: "fake-gemini-2.5-flash",
      rawText: JSON.stringify(activeSample),
      parsed: activeSample,
      latencyMs: 5,
    }),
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
  const apiServer = app.listen(apiPort, "127.0.0.1");
  const uiServer = await startStaticAndProxyServer(apiPort, uiPort);
  const browser = await chromium.launch({ executablePath: EDGE_PATH, headless: true });

  const trials: BenchmarkTrialDto[] = [];
  let executionOrder = 0;

  try {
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
      verifyOracle: () => Promise<{ passed: boolean; evidence: Record<string, unknown> }>,
    ): Promise<BenchmarkTrialDto> => {
      executionOrder += 1;
      activeSample = sample;
      await p.goto(`http://127.0.0.1:${uiPort}/app/overview`, { waitUntil: "networkidle" });

      const t0 = performance.now();
      const rec = new TrialRecorder(t0);
      let oraclePassed = false;
      let internalVerified = false;
      let evidence: Record<string, unknown> = {};
      let failureReason: string | null = null;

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
              const csvText = dlPath ? fs.readFileSync(dlPath, "utf8") : "";
              const lines = csvText.trim().split(/\r?\n/);
              if (lines.length !== 9 || !csvText.includes("PAY-2026-")) {
                throw new Error(`Invalid intent CSV download: lines=${lines.length}`);
              }
            },
          });
        }

        const latestWf = await prisma.workflow.findFirstOrThrow({ orderBy: { createdAt: "desc" } });
        internalVerified =
          latestWf.status === "COMPLETED" && latestWf.verificationStatus === "PASSED";
        const oracle = await verifyOracle();
        oraclePassed = oracle.passed && internalVerified;
        evidence = {
          ...oracle.evidence,
          workflowId: latestWf.id,
          workflowStatus: latestWf.status,
          verificationStatus: latestWf.verificationStatus,
        };
      } catch (err) {
        failureReason = err instanceof Error ? err.message : String(err);
      }

      const elapsedMs = performance.now() - t0;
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
      const rec = new TrialRecorder(t0);
      let oraclePassed = false;
      let evidence: Record<string, unknown> = {};
      let failureReason: string | null = null;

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
          type: "SUBMISSION",
          label: "Run payment failure analysis",
          control: "button:Analyze",
          perform: async () => {
            await p
              .getByRole("button", { name: /analyze/i })
              .first()
              .click();
          },
        });
        await rec.performInteraction({
          type: "NAVIGATION",
          label: "Open Reports page",
          control: "/app/reports",
          perform: async () => {
            await p.goto(`http://127.0.0.1:${uiPort}/app/reports`, { waitUntil: "networkidle" });
          },
        });
        await rec.performInteraction({
          type: "SUBMISSION",
          label: "Open Generate Report dialog",
          control: "button:Generate Report",
          perform: async () => {
            await p
              .getByRole("button", { name: /generate report/i })
              .first()
              .click();
          },
        });
        await rec.performInteraction({
          type: "DOWNLOAD",
          label: "Generate and download CSV report",
          control: "button:Generate & Download CSV",
          perform: async () => {
            const dlPromise = p.waitForEvent("download");
            await p.getByRole("button", { name: /generate & download csv/i }).click();
            const dl = await dlPromise;
            const dlPath = await dl.path();
            const csvText = dlPath ? fs.readFileSync(dlPath, "utf8") : "";
            const lines = csvText.trim().split(/\r?\n/);
            if (lines.length < 2 || !csvText.includes("PAY-2026-")) {
              throw new Error(`Invalid manual CSV download: lines=${lines.length}`);
            }
          },
        });

        const reportCount = await prisma.report.count();
        oraclePassed = reportCount === 1;
        evidence = { reportCount };
      } catch (err) {
        failureReason = err instanceof Error ? err.message : String(err);
      }

      const elapsedMs = performance.now() - t0;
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
      const t0 = performance.now();
      const rec = new TrialRecorder(t0);
      let oraclePassed = false;
      let evidence: Record<string, unknown> = {};
      let failureReason: string | null = null;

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

        const poCount = await prisma.purchaseOrder.count();
        const poItemsCount = await prisma.purchaseOrderItem.count();
        const unitsAgg = await prisma.purchaseOrderItem.aggregate({
          _sum: { orderQuantity: true },
        });
        const nonDraft = await prisma.purchaseOrder.count({ where: { status: { not: "DRAFT" } } });
        oraclePassed =
          poCount === 9 &&
          poItemsCount === 12 &&
          unitsAgg._sum.orderQuantity === 556 &&
          nonDraft === 0;
        evidence = {
          poCount,
          poItemsCount,
          totalUnits: unitsAgg._sum.orderQuantity ?? 0,
          nonDraft,
        };
      } catch (err) {
        failureReason = err instanceof Error ? err.message : String(err);
      }

      const elapsedMs = performance.now() - t0;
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
      const beforeFrg = await prisma.product.findUniqueOrThrow({ where: { sku: "SKU-FRG-001" } });
      const t0 = performance.now();
      const rec = new TrialRecorder(t0);
      let oraclePassed = false;
      let evidence: Record<string, unknown> = {};
      let failureReason: string | null = null;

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

        const afterSkn1 = await prisma.product.findUniqueOrThrow({ where: { sku: "SKU-SKN-001" } });
        const afterSkn6 = await prisma.product.findUniqueOrThrow({ where: { sku: "SKU-SKN-006" } });
        const afterFrg = await prisma.product.findUniqueOrThrow({ where: { sku: "SKU-FRG-001" } });
        oraclePassed =
          Number(afterSkn1.priceInr) === 1648.9 &&
          Number(afterSkn6.priceInr) === 3520 &&
          Number(afterFrg.priceInr) === Number(beforeFrg.priceInr);
        evidence = {
          skn1After: Number(afterSkn1.priceInr),
          skn6After: Number(afterSkn6.priceInr),
          frgUnchanged: Number(afterFrg.priceInr) === Number(beforeFrg.priceInr),
        };
      } catch (err) {
        failureReason = err instanceof Error ? err.message : String(err);
      }

      const elapsedMs = performance.now() - t0;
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
            await p.getByRole("button", { name: /^compare$/i }).click();
            await p.getByText("Luxury Eau de Parfum").first().waitFor({ state: "visible" });
          },
        });

        const bodyText = await p.locator("body").innerText();
        oraclePassed =
          bodyText.includes("Luxury Eau de Parfum") &&
          (bodyText.includes("12,39,869") || bodyText.includes("1,239,869"));
        evidence = {
          topProductVisible: bodyText.includes("Luxury Eau de Parfum"),
          novRevenueVisible: bodyText.includes("12,39,869") || bodyText.includes("1,239,869"),
        };
      } catch (err) {
        failureReason = err instanceof Error ? err.message : String(err);
      }

      const elapsedMs = performance.now() - t0;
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
          async () => {
            const reportCount = await prisma.report.count();
            return { passed: reportCount === 1, evidence: { reportCount } };
          },
        ),
      );

      await resetMutableState();
      trials.push(await runManualScenario02(page, t));
      await resetMutableState();
      trials.push(
        await runIntentTrial(
          page,
          "scenario-02",
          "Low-Stock Restock Draft POs",
          t,
          eval02.providerSample,
          eval02.objective,
          { requiresApproval: true, downloadCsv: false },
          async () => {
            const poCount = await prisma.purchaseOrder.count();
            const poItemsCount = await prisma.purchaseOrderItem.count();
            const unitsAgg = await prisma.purchaseOrderItem.aggregate({
              _sum: { orderQuantity: true },
            });
            const nonDraft = await prisma.purchaseOrder.count({
              where: { status: { not: "DRAFT" } },
            });
            return {
              passed:
                poCount === 9 &&
                poItemsCount === 12 &&
                unitsAgg._sum.orderQuantity === 556 &&
                nonDraft === 0,
              evidence: {
                poCount,
                poItemsCount,
                totalUnits: unitsAgg._sum.orderQuantity ?? 0,
                nonDraft,
              },
            };
          },
        ),
      );

      await resetMutableState();
      trials.push(await runManualScenario03(page, t));
      await resetMutableState();
      trials.push(
        await runIntentTrial(
          page,
          "scenario-03",
          "Premium Skincare +10% Price Update",
          t,
          eval03.providerSample,
          eval03.objective,
          { requiresApproval: true, downloadCsv: false },
          async () => {
            const p1 = await prisma.product.findUniqueOrThrow({ where: { sku: "SKU-SKN-001" } });
            const p6 = await prisma.product.findUniqueOrThrow({ where: { sku: "SKU-SKN-006" } });
            const frg = await prisma.product.findUniqueOrThrow({ where: { sku: "SKU-FRG-001" } });
            return {
              passed:
                Number(p1.priceInr) === 1648.9 &&
                Number(p6.priceInr) === 3520 &&
                Number(frg.priceInr) === 3500,
              evidence: {
                skn1After: Number(p1.priceInr),
                skn6After: Number(p6.priceInr),
                frgAfter: Number(frg.priceInr),
              },
            };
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
          async () => {
            const bodyText = await page.locator("body").innerText();
            const topProductVisible = bodyText.includes("Luxury Eau de Parfum");
            const novRevenueVisible =
              bodyText.includes("12,39,869") || bodyText.includes("1,239,869");
            return {
              passed: topProductVisible && novRevenueVisible,
              evidence: { topProductVisible, novRevenueVisible },
            };
          },
        ),
      );
    }

    await ctx.close();
  } finally {
    await browser.close();
    uiServer.closeAllConnections();
    uiServer.close();
    apiServer.closeAllConnections();
    apiServer.close();
    await resetMutableState();
    await closeDatabase();
  }

  const scenarioIds = ["scenario-01", "scenario-02", "scenario-03", "scenario-04"];
  const scenarios: BenchmarkScenarioSummaryDto[] = scenarioIds.map((sid) => {
    const manualAll = trials.filter((t) => t.scenarioId === sid && t.method === "MANUAL");
    const intentAll = trials.filter((t) => t.scenarioId === sid && t.method === "INTENT");
    const manualOk = manualAll.filter((t) => t.passed);
    const intentOk = intentAll.filter((t) => t.passed);
    const mTimes = manualOk.map((t) => t.elapsedMs);
    const iTimes = intentOk.map((t) => t.elapsedMs);
    const manualMedianMs = median(mTimes);
    const intentMedianMs = median(iTimes);
    const manualMedianInteractions = median(manualOk.map((t) => t.interactionCount));
    const intentMedianInteractions = median(intentOk.map((t) => t.interactionCount));
    return {
      scenarioId: sid,
      scenarioName: manualAll[0]?.scenarioName ?? sid,
      comparable: manualOk.length > 0 && intentOk.length > 0,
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
    fixtureIdentity: "intentflow-canonical-v1",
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
    "trialId",
    "scenarioId",
    "scenarioName",
    "method",
    "trialNumber",
    "elapsedMs",
    "interactionCount",
    "navigationCount",
    "passed",
    "verified",
    "recordedAt",
  ].join(",");
  const csvRows = rawReport.trials.map((t) =>
    [
      t.trialId,
      t.scenarioId,
      `"${t.scenarioName}"`,
      t.method,
      t.trialNumber,
      t.elapsedMs.toFixed(2),
      t.interactionCount,
      t.navigationCount,
      t.passed,
      t.verified,
      t.recordedAt,
    ].join(","),
  );
  const csvText = [csvHeader, ...csvRows].join("\n");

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
