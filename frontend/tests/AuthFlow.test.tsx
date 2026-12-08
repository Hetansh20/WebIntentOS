import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppShell } from "../src/components/layout/AppShell";
import { AuthProvider } from "../src/features/auth/AuthProvider";
import { LoginPage } from "../src/features/auth/LoginPage";
import { PermissionGate } from "../src/features/auth/PermissionGate";
import { ProtectedRoute } from "../src/features/auth/ProtectedRoute";
import { sanitizeRedirectTarget } from "../src/features/auth/redirect.utils";
import { WorkspaceHomePage } from "../src/features/workspace/WorkspaceHomePage";
import { clearCachedCsrfToken } from "../src/services/api-client";

function renderAppWithRouter(initialEntries: string[] = ["/app"]) {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  });

  return {
    client,
    ...render(
      <QueryClientProvider client={client}>
        <AuthProvider>
          <MemoryRouter initialEntries={initialEntries}>
            <Routes>
              <Route path="/login" element={<LoginPage />} />
              <Route
                path="/app"
                element={
                  <ProtectedRoute>
                    <AppShell>
                      <WorkspaceHomePage />
                    </AppShell>
                  </ProtectedRoute>
                }
              />
              <Route
                path="/app/admin-only"
                element={
                  <ProtectedRoute>
                    <AppShell>
                      <ProtectedRoute requiredPermission="products:update_price">
                        <div>Admin Pricing Panel</div>
                      </ProtectedRoute>
                    </AppShell>
                  </ProtectedRoute>
                }
              />
            </Routes>
          </MemoryRouter>
        </AuthProvider>
      </QueryClientProvider>,
    ),
  };
}

describe("Phase 03 Frontend Auth, Shell & PermissionGate Suite", () => {
  afterEach(() => {
    clearCachedCsrfToken();
    vi.restoreAllMocks();
  });

  it("sanitizes redirect targets to block open redirects", () => {
    expect(sanitizeRedirectTarget("/app/system")).toBe("/app/system");
    expect(sanitizeRedirectTarget("//evil.example")).toBe("/app");
    expect(sanitizeRedirectTarget("https://evil.example")).toBe("/app");
    expect(sanitizeRedirectTarget("/\\evil")).toBe("/app");
    expect(sanitizeRedirectTarget("/login")).toBe("/app");
  });

  it("redirects unauthenticated user to /login, validates fields, toggles password visibility, and fills email only from quick-fill", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
      return new Response(
        JSON.stringify({
          ok: false,
          correlationId: "corr-401",
          error: { code: "UNAUTHENTICATED", message: "Authentication is required." },
        }),
        { status: 401, headers: { "Content-Type": "application/json" } },
      );
    });

    renderAppWithRouter(["/app"]);

    await waitFor(() => {
      expect(screen.getByText("Sign in to IntentFlow")).toBeInTheDocument();
    });

    // Quick-fill selects email only without putting any secret into password
    fireEvent.click(screen.getByRole("button", { name: /Admin \(ADMIN\)/i }));
    const emailInput = screen.getByLabelText("Email address") as HTMLInputElement;
    const passwordInput = screen.getByLabelText("Password") as HTMLInputElement;
    expect(emailInput.value).toBe("admin@intentflow.demo");
    expect(passwordInput.value).toBe("");

    // Password toggle
    expect(passwordInput.type).toBe("password");
    fireEvent.click(screen.getByRole("button", { name: "Show password" }));
    expect(passwordInput.type).toBe("text");

    // Empty password triggers client-side validation alert
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() => {
      expect(screen.getByText("Password is required")).toBeInTheDocument();
    });
  });

  it("displays explicit error alert on invalid credentials and 429 rate limits", async () => {
    let attemptCount = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.endsWith("/auth/me")) {
        return new Response(
          JSON.stringify({
            ok: false,
            correlationId: "corr-unauth",
            error: { code: "UNAUTHENTICATED", message: "Authentication is required." },
          }),
          { status: 401, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.endsWith("/auth/csrf")) {
        return new Response(
          JSON.stringify({
            ok: true,
            correlationId: "corr-csrf",
            data: { csrfToken: "v1.nonce.preauth.9999999999999.sig" },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      attemptCount += 1;
      if (attemptCount === 1) {
        return new Response(
          JSON.stringify({
            ok: false,
            correlationId: "corr-bad",
            error: { code: "INVALID_CREDENTIALS", message: "Invalid email or password." },
          }),
          { status: 401, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(
        JSON.stringify({
          ok: false,
          correlationId: "corr-429",
          error: {
            code: "RATE_LIMIT_EXCEEDED",
            message: "Too many authentication attempts. Please try again later.",
          },
        }),
        {
          status: 429,
          headers: { "Content-Type": "application/json", "Retry-After": "45" },
        },
      );
    });

    renderAppWithRouter(["/login"]);
    await waitFor(() => {
      expect(screen.getByLabelText("Email address")).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText("Email address"), {
      target: { value: "admin@intentflow.demo" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "WrongPassword123!" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));

    await waitFor(() => {
      expect(screen.getByText("Authentication Failed")).toBeInTheDocument();
      expect(screen.getByText("Invalid email or password.")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() => {
      expect(screen.getByText("Too Many Sign-In Attempts")).toBeInTheDocument();
      expect(screen.getByText(/Retry in approximately 45s/i)).toBeInTheDocument();
    });
  });

  it("renders authenticated workspace, PermissionGate, ForbiddenPage, and clears cache on sign out", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.endsWith("/auth/me")) {
        return new Response(
          JSON.stringify({
            ok: true,
            correlationId: "corr-me",
            data: {
              user: {
                id: "33333333-3333-4333-8333-333333333333",
                name: "Rohan Kulkarni (Demo Viewer)",
                email: "viewer@intentflow.demo",
                role: "VIEWER",
                permissions: ["products:read", "inventory:read", "workflows:create"],
              },
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.endsWith("/auth/csrf")) {
        return new Response(
          JSON.stringify({
            ok: true,
            correlationId: "corr-csrf-2",
            data: { csrfToken: "v1.nonce.sid1.9999999999999.sig" },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(
        JSON.stringify({
          ok: true,
          correlationId: "corr-logout",
          data: { loggedOut: true },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    const { client } = renderAppWithRouter(["/app/admin-only"]);

    // Viewer lacks products:update_price -> ForbiddenPage renders
    await waitFor(() => {
      expect(screen.getByText("Access Denied")).toBeInTheDocument();
    });
    expect(screen.getByText(/products:update_price/i)).toBeInTheDocument();

    // Sign out via account menu
    fireEvent.click(screen.getByTestId("user-menu-trigger"));
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));

    await waitFor(() => {
      expect(screen.getByText("Sign in to IntentFlow")).toBeInTheDocument();
    });

    expect(client.getQueryData(["auth", "me"])).toBeNull();
    expect(
      fetchMock.mock.calls.some(([callUrl]) => callUrl.toString().endsWith("/auth/logout")),
    ).toBe(true);
  });

  it("renders PermissionGate allowed children and fallback accurately", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          ok: true,
          correlationId: "corr-gate",
          data: {
            user: {
              id: "22222222-2222-4222-8222-222222222222",
              name: "Priya Nair",
              email: "manager@intentflow.demo",
              role: "MANAGER",
              permissions: ["purchase_orders:create", "inventory:read"],
            },
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <AuthProvider>
          <PermissionGate permission="purchase_orders:create" fallback={<span>No PO</span>}>
            <span>PO Allowed</span>
          </PermissionGate>
          <PermissionGate permission="products:update_price" fallback={<span>Price Locked</span>}>
            <span>Price Allowed</span>
          </PermissionGate>
        </AuthProvider>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText("PO Allowed")).toBeInTheDocument();
      expect(screen.getByText("Price Locked")).toBeInTheDocument();
    });
  });
});
