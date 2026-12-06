import "dotenv/config";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { assertSafeTestDatabaseUrl } from "../src/database/test-db-guard.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const backendDir = path.resolve(__dirname, "..");

const verifiedTarget = assertSafeTestDatabaseUrl({
  testDatabaseUrl: process.env.TEST_DATABASE_URL,
  devDatabaseUrl: process.env.DATABASE_URL,
});
const testDbUrl = verifiedTarget.url;
const dbName = verifiedTarget.databaseName;

const envWithTestDb: NodeJS.ProcessEnv = {
  ...process.env,
  DATABASE_URL: testDbUrl,
  INTENTFLOW_TEST_GUARD_VERIFIED: "1",
};

console.log(`Applying Prisma migrations to isolated test database '${dbName}'...`);
const migrate = spawnSync("npx", ["prisma", "migrate", "deploy"], {
  cwd: backendDir,
  env: envWithTestDb,
  stdio: "inherit",
  shell: process.platform === "win32",
});

if (migrate.status !== 0) {
  console.error("Failed to apply Prisma migrations to isolated test database.");
  process.exit(migrate.status ?? 1);
}

console.log("Running real PostgreSQL integration test suite...");
const vitest = spawnSync(
  "npx",
  [
    "vitest",
    "run",
    "--no-file-parallelism",
    "--hookTimeout=60000",
    "--testTimeout=20000",
    "tests/database.integration.test.ts",
    "tests/auth.integration.test.ts",
    "tests/business.integration.test.ts",
    "tests/business.security.test.ts",
    "tests/action-registry.integration.test.ts",
    "tests/report-idempotency.integration.test.ts",
    "tests/intent.integration.test.ts",
    "tests/planner.integration.test.ts",
    "tests/execution.integration.test.ts",
    "tests/approval-clarification.integration.test.ts",
    "tests/recovery-verification.integration.test.ts",
    "tests/history-sse-security.integration.test.ts",
    "tests/phase14.integration.test.ts",
    "tests/phase15-security.integration.test.ts",
  ],
  {
    cwd: backendDir,
    env: envWithTestDb,
    stdio: "inherit",
    shell: process.platform === "win32",
  },
);

process.exit(vitest.status ?? 1);
