import type { PrismaClient } from "../generated/prisma/client.js";

export interface TestDbGuardOptions {
  testDatabaseUrl?: string;
  devDatabaseUrl?: string;
  expectedHost?: string;
  expectedPort?: string;
  expectedDatabase?: string;
}

export interface VerifiedTestDbTarget {
  url: string;
  protocol: string;
  host: string;
  port: string;
  databaseName: string;
}

const DEFAULT_APPROVED_LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);
const DEFAULT_EXPECTED_PORT = "5433";
const DEFAULT_EXPECTED_DATABASE = "intentflow_test";

function normalizeHost(hostname: string): string {
  return hostname.replace(/^\[|\]$/g, "").toLowerCase();
}

export function assertSafeTestDatabaseUrl(options: TestDbGuardOptions = {}): VerifiedTestDbTarget {
  const testUrl = options.testDatabaseUrl?.trim();
  if (!testUrl) {
    throw new Error(
      "TEST_DATABASE_URL is required for destructive database tests; silent fallback to DATABASE_URL is prohibited.",
    );
  }

  let parsedTest: URL;
  try {
    parsedTest = new URL(testUrl);
  } catch {
    throw new Error("TEST_DATABASE_URL is not a valid PostgreSQL connection URL.");
  }

  if (parsedTest.protocol !== "postgres:" && parsedTest.protocol !== "postgresql:") {
    throw new Error(
      `Refusing test database with unsupported protocol '${parsedTest.protocol}'. Expected postgres: or postgresql:.`,
    );
  }

  const host = normalizeHost(parsedTest.hostname);
  const approvedHosts = new Set(DEFAULT_APPROVED_LOCAL_HOSTS);
  const customHost = options.expectedHost?.trim() || process.env.TEST_DB_ALLOWED_HOST?.trim();
  if (customHost) {
    approvedHosts.add(normalizeHost(customHost));
  }
  if (!approvedHosts.has(host)) {
    throw new Error(
      `Refusing destructive test execution against unapproved host '${parsedTest.hostname}'.`,
    );
  }

  const expectedPort =
    options.expectedPort?.trim() || process.env.TEST_DB_PORT?.trim() || DEFAULT_EXPECTED_PORT;
  const port = parsedTest.port || "5432";
  if (port !== expectedPort) {
    throw new Error(
      `Refusing test database on port '${port}'; expected isolated test port '${expectedPort}'.`,
    );
  }

  const databaseName = parsedTest.pathname.replace(/^\/+/, "");
  const expectedDatabase =
    options.expectedDatabase?.trim() ||
    process.env.TEST_DB_NAME?.trim() ||
    DEFAULT_EXPECTED_DATABASE;
  if (databaseName !== expectedDatabase) {
    throw new Error(
      `Refusing destructive test execution against database '${databaseName}'; expected project-owned test database '${expectedDatabase}'.`,
    );
  }

  const devUrl = options.devDatabaseUrl?.trim();
  if (devUrl) {
    try {
      const parsedDev = new URL(devUrl);
      const devHost = normalizeHost(parsedDev.hostname);
      const devPort = parsedDev.port || "5432";
      const devDb = parsedDev.pathname.replace(/^\/+/, "");
      if (devHost === host && devPort === port && devDb === databaseName) {
        throw new Error(
          "TEST_DATABASE_URL points to the same database target as DATABASE_URL; refusing destructive test execution.",
        );
      }
    } catch (err) {
      if (err instanceof Error && err.message.includes("same database target")) {
        throw err;
      }
    }
  }

  return {
    url: testUrl,
    protocol: parsedTest.protocol,
    host,
    port,
    databaseName,
  };
}

export async function assertConnectedTestDatabaseIdentity(
  prisma: PrismaClient,
  expectedDatabase = process.env.TEST_DB_NAME?.trim() || DEFAULT_EXPECTED_DATABASE,
): Promise<{ currentDatabase: string }> {
  const rows = await prisma.$queryRaw<
    Array<{ current_database: string }>
  >`SELECT current_database() AS current_database`;

  const row = rows[0];
  if (!row || row.current_database !== expectedDatabase) {
    throw new Error(
      `Connected PostgreSQL database '${row?.current_database ?? "unknown"}' does not match authorized test database '${expectedDatabase}'.`,
    );
  }

  return {
    currentDatabase: row.current_database,
  };
}
