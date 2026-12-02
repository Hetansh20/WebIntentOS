import pino, { type DestinationStream } from "pino";

export const LOG_REDACT_PATHS = [
  "req.headers.authorization",
  "req.headers.cookie",
  "res.headers['set-cookie']",
  "*.password",
  "*.token",
  "*.apiKey",
  "*.databaseUrl",
  "*.connectionString",
  "*.DATABASE_URL",
];

export function createLogger(
  level: string = process.env.LOG_LEVEL ?? "info",
  destination?: DestinationStream,
) {
  return pino(
    {
      level,
      redact: {
        paths: LOG_REDACT_PATHS,
        censor: "[REDACTED]",
      },
      base: {
        service: "intentflow-api",
      },
      timestamp: pino.stdTimeFunctions.isoTime,
    },
    destination,
  );
}

export type AppLogger = ReturnType<typeof createLogger>;
