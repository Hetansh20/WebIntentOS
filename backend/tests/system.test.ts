import {
  apiErrorResponseSchema,
  healthResponseSchema,
  readinessResponseSchema,
} from "@intentflow/shared";
import { Writable } from "node:stream";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import { parseEnv } from "../src/config/env.js";
import { checkDatabaseReadiness, initDatabasePool } from "../src/database/client.js";
import { createLogger } from "../src/utils/logger.js";

describe("IntentFlow Backend Foundation", () => {
  it("GET /health returns 200 matching shared schema with X-Correlation-Id", async () => {
    const app = createApp({
      nodeEnv: "test",
      checkDatabaseReady: async () => true,
    });

    const res = await request(app).get("/health");
    expect(res.status).toBe(200);
    expect(res.headers["x-correlation-id"]).toBeTruthy();

    const parsed = healthResponseSchema.safeParse(res.body);
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.data.service).toBe("intentflow-api");
      expect(parsed.data.data.status).toBe("ok");
      expect(parsed.data.correlationId).toBe(res.headers["x-correlation-id"]);
    }
  });

  it("GET /ready returns 200 when database probe succeeds", async () => {
    const app = createApp({
      nodeEnv: "test",
      checkDatabaseReady: async () => true,
    });

    const res = await request(app).get("/ready");
    expect(res.status).toBe(200);

    const parsed = readinessResponseSchema.safeParse(res.body);
    expect(parsed.success).toBe(true);
    if (parsed.success && parsed.data.ok) {
      expect(parsed.data.data.checks.database).toBe("connected");
    }
  });

  it("GET /ready returns 503 when database probe fails while /health stays 200", async () => {
    const app = createApp({
      nodeEnv: "test",
      checkDatabaseReady: async () => false,
    });

    const readyRes = await request(app).get("/ready");
    expect(readyRes.status).toBe(503);
    const parsedReady = readinessResponseSchema.safeParse(readyRes.body);
    expect(parsedReady.success).toBe(true);
    if (parsedReady.success && !parsedReady.data.ok) {
      expect(parsedReady.data.data.checks.database).toBe("unavailable");
      expect(parsedReady.data.error.code).toBe("DATABASE_UNAVAILABLE");
    }

    const healthRes = await request(app).get("/health");
    expect(healthRes.status).toBe(200);
  });

  it("returns 404 standard error envelope for unknown routes", async () => {
    const app = createApp({
      nodeEnv: "test",
      checkDatabaseReady: async () => true,
    });

    const res = await request(app)
      .get("/api/v1/does-not-exist")
      .set("X-Correlation-Id", "custom-corr-id-1");

    expect(res.status).toBe(404);
    expect(res.headers["x-correlation-id"]).toBe("custom-corr-id-1");
    const parsed = apiErrorResponseSchema.safeParse(res.body);
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.error.code).toBe("NOT_FOUND");
      expect(parsed.data.correlationId).toBe("custom-corr-id-1");
    }
  });

  it("returns 400 INVALID_JSON on malformed JSON payload", async () => {
    const app = createApp({
      nodeEnv: "test",
      checkDatabaseReady: async () => true,
    });

    const res = await request(app)
      .post("/health")
      .set("Content-Type", "application/json")
      .send("{invalid-json");

    expect(res.status).toBe(400);
    const parsed = apiErrorResponseSchema.safeParse(res.body);
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.error.code).toBe("INVALID_JSON");
    }
  });

  it("enforces explicit CORS origin allowlist and rejects unapproved origins", async () => {
    const app = createApp({
      nodeEnv: "test",
      appOrigin: "http://localhost:5173",
      checkDatabaseReady: async () => true,
    });

    const allowedRes = await request(app).get("/health").set("Origin", "http://localhost:5173");
    expect(allowedRes.status).toBe(200);
    expect(allowedRes.headers["access-control-allow-origin"]).toBe("http://localhost:5173");

    const blockedRes = await request(app)
      .get("/health")
      .set("Origin", "https://untrusted.example.com");
    expect(blockedRes.status).toBe(403);
    const parsed = apiErrorResponseSchema.safeParse(blockedRes.body);
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.error.code).toBe("CORS_FORBIDDEN");
    }
  });

  it("does not expose stack traces or internal database error messages in production", async () => {
    const app = createApp({
      nodeEnv: "production",
      appOrigin: "http://localhost:5173",
      checkDatabaseReady: async () => {
        throw new Error("FATAL: password authentication failed for postgresql://secret");
      },
    });

    const res = await request(app).get("/ready");
    expect(res.status).toBe(500);
    expect(JSON.stringify(res.body)).not.toContain("password");
    expect(JSON.stringify(res.body)).not.toContain("postgresql://");
    expect(JSON.stringify(res.body)).not.toContain("stack");
    expect(res.body.error.code).toBe("INTERNAL_ERROR");
  });

  it("validates environment variables without leaking connection credentials", () => {
    expect(() =>
      parseEnv({
        NODE_ENV: "development",
        PORT: "4000",
        DATABASE_URL: "mysql://bad-secret-value@localhost/db",
        APP_ORIGIN: "http://localhost:5173",
        LOG_LEVEL: "info",
      }),
    ).toThrow(/DATABASE_URL/);

    let thrownMessage = "";
    try {
      parseEnv({
        NODE_ENV: "development",
        PORT: "4000",
        DATABASE_URL: "mysql://supersecretpassword123@localhost/db",
      });
    } catch (err) {
      thrownMessage = err instanceof Error ? err.message : "";
    }
    expect(thrownMessage).not.toContain("supersecretpassword123");
  });

  it("returns 413 PAYLOAD_TOO_LARGE when request body exceeds 100kb limit", async () => {
    const app = createApp({
      nodeEnv: "test",
      checkDatabaseReady: async () => true,
    });

    const largePayload = { data: "x".repeat(120 * 1024) };
    const res = await request(app)
      .post("/health")
      .set("Content-Type", "application/json")
      .send(JSON.stringify(largePayload));

    expect(res.status).toBe(413);
    const parsed = apiErrorResponseSchema.safeParse(res.body);
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.error.code).toBe("PAYLOAD_TOO_LARGE");
      expect(parsed.data.correlationId).toBeTruthy();
    }
  });

  it("exposes /api/v1/health and /api/v1/ready aliases consistently", async () => {
    const readyApp = createApp({
      nodeEnv: "test",
      checkDatabaseReady: async () => true,
    });
    const hRes = await request(readyApp).get("/api/v1/health");
    expect(hRes.status).toBe(200);
    expect(healthResponseSchema.safeParse(hRes.body).success).toBe(true);

    const rRes = await request(readyApp).get("/api/v1/ready");
    expect(rRes.status).toBe(200);
    expect(readinessResponseSchema.safeParse(rRes.body).success).toBe(true);

    const downApp = createApp({
      nodeEnv: "test",
      checkDatabaseReady: async () => false,
    });
    const downRes = await request(downApp).get("/api/v1/ready");
    expect(downRes.status).toBe(503);
    expect(readinessResponseSchema.safeParse(downRes.body).success).toBe(true);
  });

  it("enforces rate limiting with 429 RATE_LIMIT_EXCEEDED envelope", async () => {
    const app = createApp({
      nodeEnv: "test",
      rateLimitMax: 2,
      checkDatabaseReady: async () => true,
    });

    expect((await request(app).get("/health")).status).toBe(200);
    expect((await request(app).get("/health")).status).toBe(200);

    const limitedRes = await request(app).get("/health");
    expect(limitedRes.status).toBe(429);
    const parsed = apiErrorResponseSchema.safeParse(limitedRes.body);
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.error.code).toBe("RATE_LIMIT_EXCEEDED");
    }
  });

  it("bounds database readiness checks with timeout when query hangs", async () => {
    const pool = initDatabasePool("postgresql://intentflow_app:test@localhost:5433/intentflow");
    const spy = vi
      .spyOn(pool, "query")
      .mockImplementation(() => new Promise(() => undefined) as never);

    const start = Date.now();
    const ready = await checkDatabaseReadiness(30);
    const elapsedMs = Date.now() - start;

    spy.mockRestore();
    expect(ready).toBe(false);
    expect(elapsedMs).toBeLessThan(500);
  });

  it("redacts sensitive headers, passwords, tokens, and database URLs in logs", () => {
    const chunks: string[] = [];
    const stream = new Writable({
      write(chunk, _enc, cb) {
        chunks.push(chunk.toString());
        cb();
      },
    });

    const logger = createLogger("info", stream);
    logger.info(
      {
        req: {
          headers: {
            authorization: "Bearer top-secret-jwt",
            cookie: "intentflow_token=secret-cookie",
          },
        },
        payload: {
          password: "my-secret-password",
          token: "tok-123",
          databaseUrl: "postgresql://user:pass@localhost:5433/db",
        },
      },
      "audit test",
    );

    const logged = chunks.join("");
    expect(logged).toContain("[REDACTED]");
    expect(logged).not.toContain("top-secret-jwt");
    expect(logged).not.toContain("secret-cookie");
    expect(logged).not.toContain("my-secret-password");
    expect(logged).not.toContain("postgresql://user:pass");
  });
});
