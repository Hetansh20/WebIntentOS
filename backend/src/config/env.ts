import dotenv from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load backend/.env if present without printing or overwriting existing OS env vars
dotenv.config({ path: path.resolve(__dirname, "../../.env"), quiet: true });

const PLACEHOLDER_RE = /replace_with|changeme|example|secret_placeholder/i;

const baseEnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  DATABASE_URL: z
    .string()
    .min(1, "DATABASE_URL is required")
    .refine(
      (val) => val.startsWith("postgresql://") || val.startsWith("postgres://"),
      "DATABASE_URL must be a valid PostgreSQL connection URI",
    ),
  APP_ORIGIN: z.string().min(1, "APP_ORIGIN is required").default("http://localhost:5173"),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
});

const authEnvSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    JWT_SECRET: z
      .string()
      .min(32, "JWT_SECRET must be at least 32 characters")
      .refine((v) => !PLACEHOLDER_RE.test(v), "JWT_SECRET cannot use a placeholder value"),
    CSRF_SECRET: z
      .string()
      .min(32, "CSRF_SECRET must be at least 32 characters")
      .refine((v) => !PLACEHOLDER_RE.test(v), "CSRF_SECRET cannot use a placeholder value"),
    JWT_ISSUER: z.string().min(1).default("intentflow-api"),
    JWT_AUDIENCE: z.string().min(1).default("intentflow-web"),
    JWT_EXPIRES_IN_SECONDS: z.coerce.number().int().min(60).max(86_400).default(7_200),
    SESSION_TTL_SECONDS: z.coerce.number().int().min(60).max(86_400).default(7_200),
    BCRYPT_ROUNDS: z.coerce.number().int().min(10).max(14).default(12),
    COOKIE_SECURE: z.enum(["true", "false", "auto"]).default("auto"),
    AUTH_RATE_LIMIT_MAX: z.coerce.number().int().min(3).max(1000).default(10),
    AUTH_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().min(1000).max(3_600_000).default(900_000),
  })
  .superRefine((data, ctx) => {
    if (data.JWT_SECRET === data.CSRF_SECRET) {
      ctx.addIssue({
        code: "custom",
        path: ["CSRF_SECRET"],
        message: "CSRF_SECRET must differ from JWT_SECRET",
      });
    }
    if (data.NODE_ENV === "production" && data.COOKIE_SECURE === "false") {
      ctx.addIssue({
        code: "custom",
        path: ["COOKIE_SECURE"],
        message: "COOKIE_SECURE cannot be false in production",
      });
    }
  });

export type BaseEnv = z.infer<typeof baseEnvSchema>;
export type AuthEnvConfig = {
  jwtSecret: string;
  csrfSecret: string;
  jwtIssuer: string;
  jwtAudience: string;
  jwtExpiresInSeconds: number;
  sessionTtlSeconds: number;
  bcryptRounds: number;
  cookieSecure: boolean;
  authRateLimitMax: number;
  authRateLimitWindowMs: number;
};
export type AppEnv = BaseEnv & AuthEnvConfig;

export function parseEnv(rawEnv: NodeJS.ProcessEnv = process.env): BaseEnv {
  const result = baseEnvSchema.safeParse(rawEnv);
  if (!result.success) {
    const issueKeys = result.error.issues
      .map((issue) => `${issue.path.join(".") || "env"}: ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid backend environment configuration (${issueKeys})`);
  }
  return result.data;
}

export function parseAuthEnv(rawEnv: NodeJS.ProcessEnv = process.env): AuthEnvConfig {
  const result = authEnvSchema.safeParse(rawEnv);
  if (!result.success) {
    const issueKeys = result.error.issues
      .map((issue) => `${issue.path.join(".") || "env"}: ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid backend auth environment configuration (${issueKeys})`);
  }
  const d = result.data;
  const cookieSecure =
    d.COOKIE_SECURE === "auto" ? d.NODE_ENV === "production" : d.COOKIE_SECURE === "true";

  return {
    jwtSecret: d.JWT_SECRET,
    csrfSecret: d.CSRF_SECRET,
    jwtIssuer: d.JWT_ISSUER,
    jwtAudience: d.JWT_AUDIENCE,
    jwtExpiresInSeconds: d.JWT_EXPIRES_IN_SECONDS,
    sessionTtlSeconds: d.SESSION_TTL_SECONDS,
    bcryptRounds: d.BCRYPT_ROUNDS,
    cookieSecure,
    authRateLimitMax: d.AUTH_RATE_LIMIT_MAX,
    authRateLimitWindowMs: d.AUTH_RATE_LIMIT_WINDOW_MS,
  };
}

export function parseFullEnv(rawEnv: NodeJS.ProcessEnv = process.env): AppEnv {
  return {
    ...parseEnv(rawEnv),
    ...parseAuthEnv(rawEnv),
  };
}

export function parseAllowedOrigins(appOrigin: string): string[] {
  return appOrigin
    .split(",")
    .map((origin) => origin.trim())
    .filter((origin) => origin.length > 0 && origin !== "*");
}
