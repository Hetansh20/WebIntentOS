import { PrismaPg } from "@prisma/adapter-pg";
import { Pool } from "pg";
import { PrismaClient } from "../generated/prisma/client.js";
import type { AppLogger } from "../utils/logger.js";

let pool: Pool | null = null;
let prisma: PrismaClient | null = null;

export function initDatabasePool(connectionString: string, logger?: AppLogger): Pool {
  if (!pool) {
    pool = new Pool({
      connectionString,
      max: 10,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 2_000,
      query_timeout: 2_000,
    });

    // Prevent unhandled 'error' events on idle clients from crashing the server
    // when PostgreSQL restarts or terminates idle connections.
    pool.on("error", (err) => {
      if (logger) {
        logger.warn(
          { errName: err.name, errMessage: err.message },
          "Idle PostgreSQL pool client error handled",
        );
      }
    });

    const adapter = new PrismaPg(pool);
    prisma = new PrismaClient({ adapter });
  }
  return pool;
}

export function getDatabasePool(): Pool | null {
  return pool;
}

export function getPrismaClient(): PrismaClient {
  if (!prisma) {
    throw new Error("Database client has not been initialized. Call initDatabasePool first.");
  }
  return prisma;
}

export async function checkDatabaseReadiness(timeoutMs = 2_000): Promise<boolean> {
  if (!prisma) {
    return false;
  }

  let timer: NodeJS.Timeout | undefined;
  try {
    const queryPromise = prisma.$queryRaw`SELECT 1`;
    const timeoutPromise = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        reject(new Error("Database readiness check timed out"));
      }, timeoutMs);
    });
    await Promise.race([queryPromise, timeoutPromise]);
    return true;
  } catch {
    return false;
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
  }
}

export async function closeDatabase(): Promise<void> {
  const currentPrisma = prisma;
  const currentPool = pool;
  prisma = null;
  pool = null;

  if (currentPrisma) {
    await currentPrisma.$disconnect();
  }
  if (currentPool) {
    await currentPool.end();
  }
}
