import { Pool } from "pg";
import type { AppLogger } from "../utils/logger.js";

let pool: Pool | null = null;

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
    // when PostgreSQL restarts or closes idle connections.
    pool.on("error", (err) => {
      if (logger) {
        logger.warn(
          { errName: err.name, errMessage: err.message },
          "Idle PostgreSQL pool client error handled",
        );
      }
    });
  }
  return pool;
}

export function getDatabasePool(): Pool | null {
  return pool;
}

export async function checkDatabaseReadiness(timeoutMs = 2_000): Promise<boolean> {
  if (!pool) {
    return false;
  }

  let timer: NodeJS.Timeout | undefined;
  try {
    const queryPromise = pool.query("SELECT 1");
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
  if (pool) {
    const current = pool;
    pool = null;
    await current.end();
  }
}
