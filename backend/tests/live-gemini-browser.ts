import "dotenv/config";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { chromium } from "playwright";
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
import { createIntentProviderFromEnv } from "../src/engines/intent/providers/provider.factory.js";
import { FixedReferenceClock } from "../src/engines/intent/reference-clock.js";
import { AuthRepository } from "../src/modules/auth/auth.repository.js";
import { PasswordService } from "../src/security/password.service.js";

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
  return new Promise((resolve) => server.listen(uiPort, "127.0.0.1", () => resolve(server)));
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
  const liveProvider = createIntentProviderFromEnv(aiConfig);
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
  const apiServer = app.listen(apiPort, "127.0.0.1");
  const uiServer = await startStaticAndProxyServer(apiPort, uiPort);
  const browser = await chromium.launch({ executablePath: EDGE_PATH, headless: true });

  try {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    await page.goto(`http://127.0.0.1:${uiPort}/login`, { waitUntil: "networkidle" });
    await page.getByLabel(/email/i).fill("admin@intentflow.demo");
    await page.locator("#login-password").fill(adminPass);
    await page.getByRole("button", { name: /^sign in$/i }).click();
    await page.waitForURL(/\/app/, { waitUntil: "commit", timeout: 15_000 });

    await page.goto(`http://127.0.0.1:${uiPort}/app/intent`, { waitUntil: "networkidle" });
    await page
      .getByLabel(/natural-language objective/i)
      .fill("Compare November 2026 sales with October 2026 and show the top five products.");
    await page.getByRole("button", { name: /submit intent/i }).click();

    await page
      .getByRole("button", { name: /execute workflow/i })
      .waitFor({ state: "visible", timeout: 25_000 });
    await page.getByRole("button", { name: /execute workflow/i }).click();
    await page.getByTestId("verification-panel").waitFor({ state: "visible", timeout: 15_000 });
    await page.getByText("PASSED").first().waitFor({ state: "visible", timeout: 10_000 });
    await page.screenshot({ path: path.join(EVIDENCE_DIR, "live-gemini-scenario04.png") });

    const wf = await prisma.workflow.findFirstOrThrow({ orderBy: { createdAt: "desc" } });
    const auditCount = await prisma.auditLog.count({ where: { workflowId: wf.id } });
    console.log(
      JSON.stringify(
        {
          ok: true,
          model: aiConfig.geminiModel,
          workflowId: wf.id,
          status: wf.status,
          verificationStatus: wf.verificationStatus,
          auditCount,
        },
        null,
        2,
      ),
    );
    await ctx.close();
  } finally {
    await browser.close();
    uiServer.closeAllConnections();
    uiServer.close();
    apiServer.closeAllConnections();
    apiServer.close();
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
