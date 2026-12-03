import "dotenv/config";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const backendDir = path.resolve(__dirname, "..");

const testDbUrl = process.env.TEST_DATABASE_URL;
if (!testDbUrl) {
  console.error("TEST_DATABASE_URL is required to run database integration tests.");
  process.exit(1);
}

let parsed: URL;
try {
  parsed = new URL(testDbUrl);
} catch {
  console.error("TEST_DATABASE_URL is not a valid URL.");
  process.exit(1);
}

const dbName = parsed.pathname.replace(/^\//, "");
if (!dbName.endsWith("_test")) {
  console.error(
    `Refusing to run integration tests against non-test database '${dbName}'. Database name must end with '_test'.`,
  );
  process.exit(1);
}

const envWithTestDb: NodeJS.ProcessEnv = {
  ...process.env,
  DATABASE_URL: testDbUrl,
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
    "tests/database.integration.test.ts",
    "tests/auth.integration.test.ts",
    "tests/business.integration.test.ts",
    "tests/business.security.test.ts",
    "tests/action-registry.integration.test.ts",
  ],
  {
    cwd: backendDir,
    env: envWithTestDb,
    stdio: "inherit",
    shell: process.platform === "win32",
  },
);

process.exit(vitest.status ?? 1);
