import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SystemStatusPage } from "../src/features/system/SystemStatusPage";

function renderWithQueryClient() {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  });
  return render(
    <QueryClientProvider client={client}>
      <SystemStatusPage />
    </QueryClientProvider>,
  );
}

describe("SystemStatusPage", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renders initial loading state and then healthy backend + connected database", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "/health") {
        return new Response(
          JSON.stringify({
            ok: true,
            correlationId: "corr-health-1",
            data: {
              service: "intentflow-api",
              status: "ok",
              version: "0.1.0",
              timestamp: "2026-12-02T13:00:00.000Z",
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(
        JSON.stringify({
          ok: true,
          correlationId: "corr-ready-1",
          data: {
            status: "ready",
            checks: { database: "connected" },
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    renderWithQueryClient();
    expect(screen.getByText("IntentFlow")).toBeInTheDocument();
    expect(screen.getAllByText("Checking...").length).toBeGreaterThanOrEqual(1);

    await waitFor(() => {
      expect(screen.getByText("Healthy")).toBeInTheDocument();
      expect(screen.getByText("Connected")).toBeInTheDocument();
    });

    expect(screen.getByText("v0.1.0")).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("displays database unavailable alert when /ready returns 503 while /health is 200", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "/health") {
        return new Response(
          JSON.stringify({
            ok: true,
            correlationId: "corr-h",
            data: {
              service: "intentflow-api",
              status: "ok",
              version: "0.1.0",
              timestamp: "2026-12-02T13:00:00.000Z",
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(
        JSON.stringify({
          ok: false,
          correlationId: "corr-r",
          data: {
            status: "not_ready",
            checks: { database: "unavailable" },
          },
          error: {
            code: "DATABASE_UNAVAILABLE",
            message: "PostgreSQL database dependency is currently unavailable.",
          },
        }),
        { status: 503, headers: { "Content-Type": "application/json" } },
      );
    });

    renderWithQueryClient();

    await waitFor(() => {
      expect(screen.getByText("Healthy")).toBeInTheDocument();
      expect(screen.getByText("Unavailable")).toBeInTheDocument();
      expect(screen.getByText("PostgreSQL Database Unavailable")).toBeInTheDocument();
    });
  });

  it("displays backend unreachable error and supports manual refresh", async () => {
    let callPhase = 0;
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (callPhase === 0) {
        throw new TypeError("Failed to fetch");
      }
      if (url === "/health") {
        return new Response(
          JSON.stringify({
            ok: true,
            correlationId: "corr-recover-h",
            data: {
              service: "intentflow-api",
              status: "ok",
              version: "0.1.0",
              timestamp: "2026-12-02T13:05:00.000Z",
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(
        JSON.stringify({
          ok: true,
          correlationId: "corr-recover-r",
          data: {
            status: "ready",
            checks: { database: "connected" },
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    renderWithQueryClient();

    await waitFor(() => {
      expect(screen.getByText("Backend API Unreachable")).toBeInTheDocument();
    });

    callPhase = 1;
    fireEvent.click(screen.getByRole("button", { name: /refresh status/i }));

    await waitFor(() => {
      expect(screen.getByText("Healthy")).toBeInTheDocument();
      expect(screen.getByText("Connected")).toBeInTheDocument();
    });
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it("handles malformed schema responses safely without displaying false success", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
      return new Response(JSON.stringify({ unexpected: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });

    renderWithQueryClient();

    await waitFor(() => {
      expect(screen.getByText("Backend API Unreachable")).toBeInTheDocument();
      expect(screen.getAllByText("Unavailable").length).toBeGreaterThanOrEqual(1);
    });
    expect(screen.queryByText("Healthy")).not.toBeInTheDocument();
    expect(screen.queryByText("Connected")).not.toBeInTheDocument();
  });
});
