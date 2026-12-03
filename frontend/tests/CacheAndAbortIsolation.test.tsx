import { PERMISSION_CODES } from "@intentflow/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "../src/components/ui/toast";
import { AuthProvider } from "../src/features/auth/AuthProvider";
import { useAuth } from "../src/features/auth/useAuth";
import { PaymentsPage } from "../src/features/payments/PaymentsPage";
import { fetchPayments } from "../src/features/payments/payments.api";
import { clearCachedCsrfToken } from "../src/services/api-client";

const USER_ADMIN_ID = "11111111-1111-4111-8111-111111111111";
const USER_VIEWER_ID = "22222222-2222-4222-8222-222222222222";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function SessionSwitchControls() {
  const { user, logout, login } = useAuth();
  return (
    <div>
      <span data-testid="active-user">{user?.email ?? "none"}</span>
      <button type="button" onClick={() => void logout()}>
        Switch Logout
      </button>
      <button
        type="button"
        onClick={() =>
          void login({
            email: "viewer@intentflow.local",
            password: "ViewerTestPassword!123",
          })
        }
      >
        Switch Login Viewer
      </button>
    </div>
  );
}

describe("IF-008 Frontend AbortSignal & Delayed-Request Cache Isolation", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    clearCachedCsrfToken();
  });

  it("rejects already-aborted AbortSignal immediately without invoking fetch", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const controller = new AbortController();
    controller.abort();

    await expect(
      fetchPayments({ page: 1, limit: 20 }, { signal: controller.signal }),
    ).rejects.toThrow(/cancelled/i);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("cancels and discards delayed Admin restricted-data response after Logout -> Viewer Login", async () => {
    let resolveDelayedPayments!: (res: Response) => void;
    let paymentsSignalAborted = false;
    let currentRole: "ADMIN" | "NONE" | "VIEWER" = "ADMIN";

    const delayedPaymentsPromise = new Promise<Response>((resolve) => {
      resolveDelayedPayments = resolve;
    });

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();

      if (url.endsWith("/auth/me")) {
        return jsonResponse({
          ok: true,
          correlationId: "corr-me",
          data: {
            user: {
              id: USER_ADMIN_ID,
              name: "Admin User",
              email: "admin@intentflow.local",
              role: "ADMIN",
              permissions: [...PERMISSION_CODES],
            },
          },
        });
      }

      if (url.endsWith("/auth/csrf")) {
        return jsonResponse({
          ok: true,
          correlationId: "corr-csrf",
          data: { csrfToken: "csrf-tok" },
        });
      }

      if (url.endsWith("/auth/logout")) {
        currentRole = "NONE";
        return jsonResponse({
          ok: true,
          correlationId: "corr-logout",
          data: { loggedOut: true },
        });
      }

      if (url.endsWith("/auth/login")) {
        currentRole = "VIEWER";
        return jsonResponse({
          ok: true,
          correlationId: "corr-login",
          data: {
            user: {
              id: USER_VIEWER_ID,
              name: "Viewer User",
              email: "viewer@intentflow.local",
              role: "VIEWER",
              permissions: ["products:read", "inventory:read", "orders:read", "sales:read"],
            },
          },
        });
      }

      if (url.includes("/api/v1/payments")) {
        if (currentRole === "ADMIN") {
          init?.signal?.addEventListener("abort", () => {
            paymentsSignalAborted = true;
          });
          return delayedPaymentsPromise;
        }
        return jsonResponse(
          {
            ok: false,
            correlationId: "corr-403",
            error: { code: "PERMISSION_DENIED", message: "Forbidden" },
          },
          403,
        );
      }

      return jsonResponse({ ok: true, correlationId: "corr-other", data: {} });
    });

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    render(
      <QueryClientProvider client={queryClient}>
        <ToastProvider>
          <AuthProvider>
            <MemoryRouter initialEntries={["/app/payments"]}>
              <SessionSwitchControls />
              <Routes>
                <Route path="/app/payments" element={<PaymentsPage />} />
              </Routes>
            </MemoryRouter>
          </AuthProvider>
        </ToastProvider>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("active-user").textContent).toBe("admin@intentflow.local");
    });

    // Logout Admin while /api/v1/payments is still pending
    fireEvent.click(screen.getByText("Switch Logout"));
    await waitFor(() => {
      expect(screen.getByTestId("active-user").textContent).toBe("none");
    });
    expect(paymentsSignalAborted).toBe(true);

    // Login as Viewer
    fireEvent.click(screen.getByText("Switch Login Viewer"));
    await waitFor(() => {
      expect(screen.getByTestId("active-user").textContent).toBe("viewer@intentflow.local");
    });

    // Now resolve the stale delayed Admin payment response
    resolveDelayedPayments(
      jsonResponse({
        ok: true,
        correlationId: "corr-pay",
        data: {
          items: [
            {
              id: "12345678-1234-4123-8123-123456789012",
              orderId: "12345678-1234-4123-8123-123456789013",
              orderNumber: "ORD-SECRET-ADMIN",
              orderStatus: "CONFIRMED",
              paymentRef: "PAY-SECRET-99999",
              amountInr: "99999.00",
              currency: "INR",
              method: "CARD",
              status: "FAILED",
              failureCode: "BANK_DECLINED",
              failureReason: "Secret failure",
              transactedAt: "2026-12-01T10:00:00.000Z",
            },
          ],
          pagination: { page: 1, limit: 20, totalItems: 1, totalPages: 1 },
        },
      }),
    );

    await new Promise((r) => setTimeout(r, 30));

    // Viewer must NEVER see or cache Admin's delayed restricted payment data
    expect(screen.queryByText("PAY-SECRET-99999")).toBeNull();
    const cachedPayQueries = queryClient
      .getQueryCache()
      .getAll()
      .filter((q) => q.queryKey[0] !== "auth" && q.state.data !== undefined);
    expect(cachedPayQueries).toHaveLength(0);
  });
});
