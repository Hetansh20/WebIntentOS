import http from "node:http";
import { describe, expect, it } from "vitest";
import { closeHttpServer, listenHttpServer } from "./test-server-lifecycle.js";

describe("test server lifecycle", () => {
  it("awaits the listening state and closes all local connections", async () => {
    const server = http.createServer((_request, response) => response.end("ok"));

    await listenHttpServer(server, 0);
    expect(server.listening).toBe(true);

    await closeHttpServer(server);
    expect(server.listening).toBe(false);
  });

  it("rejects a port collision without leaving the contender listening", async () => {
    const occupied = http.createServer();
    const contender = http.createServer();
    try {
      await listenHttpServer(occupied, 0);
      const address = occupied.address();
      if (!address || typeof address === "string") {
        throw new Error("Expected an ephemeral TCP listener.");
      }

      await expect(listenHttpServer(contender, address.port)).rejects.toMatchObject({
        code: "EADDRINUSE",
      });
      expect(contender.listening).toBe(false);
    } finally {
      await closeHttpServer(contender);
      await closeHttpServer(occupied);
    }
  });
});
