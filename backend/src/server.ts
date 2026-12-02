import type { Server } from "node:http";
import { createApp } from "./app.js";
import { parseFullEnv } from "./config/env.js";
import { closeDatabase, getPrismaClient, initDatabasePool } from "./database/client.js";
import { AuthRepository } from "./modules/auth/auth.repository.js";
import { createLogger } from "./utils/logger.js";

async function startServer(): Promise<void> {
  const env = parseFullEnv(process.env);
  const logger = createLogger(env.LOG_LEVEL);

  initDatabasePool(env.DATABASE_URL, logger);
  const prisma = getPrismaClient();
  const authStore = new AuthRepository(prisma);

  const app = createApp({
    nodeEnv: env.NODE_ENV,
    appOrigin: env.APP_ORIGIN,
    logger,
    prisma,
    auth: {
      authConfig: env,
      authStore,
    },
  });

  const server: Server = app.listen(env.PORT, () => {
    logger.info({ port: env.PORT, nodeEnv: env.NODE_ENV }, "IntentFlow API server listening");
  });

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, "Graceful shutdown initiated");

    server.close(async (closeErr) => {
      if (closeErr) {
        logger.error({ err: closeErr.message }, "Error closing HTTP server");
      }
      try {
        await closeDatabase();
        logger.info("Database pool closed cleanly");
        process.exit(closeErr ? 1 : 0);
      } catch (dbErr) {
        logger.error(
          { err: dbErr instanceof Error ? dbErr.message : "unknown" },
          "Error closing database pool",
        );
        process.exit(1);
      }
    });

    setTimeout(() => {
      logger.error("Forced shutdown after grace period timeout");
      process.exit(1);
    }, 10_000).unref();
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

startServer().catch((err) => {
  const message = err instanceof Error ? err.message : "Unknown startup error";
  console.error(JSON.stringify({ level: "fatal", msg: "Server startup failed", error: message }));
  process.exit(1);
});
