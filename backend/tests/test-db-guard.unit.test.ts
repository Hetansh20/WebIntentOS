import { describe, expect, it } from "vitest";
import {
  assertConnectedTestDatabaseIdentity,
  assertSafeTestDatabaseUrl,
} from "../src/database/test-db-guard.js";
import type { PrismaClient } from "../src/generated/prisma/client.js";

describe("IF-012 Test Database Safety Guard", () => {
  it("accepts the isolated project-owned local intentflow_test database on port 5433", () => {
    const result = assertSafeTestDatabaseUrl({
      testDatabaseUrl: "postgresql://intentflow:pass@127.0.0.1:5433/intentflow_test",
      devDatabaseUrl: "postgresql://intentflow:pass@127.0.0.1:5433/intentflow",
    });

    expect(result.databaseName).toBe("intentflow_test");
    expect(result.port).toBe("5433");
    expect(result.host).toBe("127.0.0.1");
  });

  it("rejects missing TEST_DATABASE_URL without falling back to DATABASE_URL", () => {
    expect(() =>
      assertSafeTestDatabaseUrl({
        testDatabaseUrl: undefined,
        devDatabaseUrl: "postgresql://intentflow:pass@127.0.0.1:5433/intentflow",
      }),
    ).toThrow(/TEST_DATABASE_URL is required/i);
  });

  it("rejects the normal intentflow development database", () => {
    expect(() =>
      assertSafeTestDatabaseUrl({
        testDatabaseUrl: "postgresql://intentflow:pass@127.0.0.1:5433/intentflow",
      }),
    ).toThrow(/intentflow_test/);
  });

  it("rejects arbitrary unrelated *_test databases", () => {
    expect(() =>
      assertSafeTestDatabaseUrl({
        testDatabaseUrl: "postgresql://postgres:pass@127.0.0.1:5433/unrelated_app_test",
      }),
    ).toThrow(/intentflow_test/);
  });

  it("rejects unexpected hosts (remote or unapproved)", () => {
    expect(() =>
      assertSafeTestDatabaseUrl({
        testDatabaseUrl: "postgresql://postgres:pass@prod-db.internal:5433/intentflow_test",
      }),
    ).toThrow(/unapproved host/i);
  });

  it("rejects unexpected ports including default 5432", () => {
    expect(() =>
      assertSafeTestDatabaseUrl({
        testDatabaseUrl: "postgresql://postgres:pass@127.0.0.1:5432/intentflow_test",
      }),
    ).toThrow(/5433/);
  });

  it("rejects when TEST_DATABASE_URL and DATABASE_URL point to the same database", () => {
    expect(() =>
      assertSafeTestDatabaseUrl({
        testDatabaseUrl: "postgresql://intentflow:pass@127.0.0.1:5433/intentflow_test",
        devDatabaseUrl: "postgresql://intentflow:pass@127.0.0.1:5433/intentflow_test",
      }),
    ).toThrow(/same database target/i);
  });

  it("verifies connected database identity and rejects mismatch before destructive cleanup", async () => {
    const fakePrisma = {
      $queryRaw: async () => [{ current_database: "intentflow" }],
    } as unknown as PrismaClient;

    await expect(
      assertConnectedTestDatabaseIdentity(fakePrisma, "intentflow_test"),
    ).rejects.toThrow(/does not match authorized test database/i);
  });
});
