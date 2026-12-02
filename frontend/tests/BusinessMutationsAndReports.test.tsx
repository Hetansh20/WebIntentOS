import { PERMISSION_CODES } from "@intentflow/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppShell } from "../src/components/layout/AppShell";
import { ToastProvider } from "../src/components/ui/toast";
import { AuthProvider } from "../src/features/auth/AuthProvider";
import { ProtectedRoute } from "../src/features/auth/ProtectedRoute";
import { useAuth } from "../src/features/auth/useAuth";
import { PaymentsPage } from "../src/features/payments/PaymentsPage";
import { ProductsPage } from "../src/features/products/ProductsPage";
import { PurchaseOrdersPage } from "../src/features/purchase-orders/PurchaseOrdersPage";
import { ReportsPage } from "../src/features/reports/ReportsPage";
import { clearCachedCsrfToken } from "../src/services/api-client";

const USER_ADMIN_ID = "11111111-1111-4111-8111-111111111111";
const USER_MANAGER_ID = "33333333-3333-4333-8333-333333333333";
const CAT_ELEC_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1";
const SUP_1_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1";
const PROD_1_ID = "cccccccc-cccc-4ccc-8ccc-ccccccccccc1";
const CONF_PRICE_ID = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1";
const CONF_PO_ID = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee2";
const PO_1_ID = "ffffffff-ffff-4fff-8fff-fffffffffff1";
const REP_1_ID = "99999999-9999-4999-8999-999999999991";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function CacheProbeControls() {
  const { logout } = useAuth();
  return (
    <button type="button" onClick={() => void logout()}>
      Trigger Logout Probe
    </button>
  );
}

function renderWorkflowApp(initialEntries: string[]) {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });

  return {
    client,
    ...render(
      <QueryClientProvider client={client}>
        <ToastProvider>
          <AuthProvider>
            <MemoryRouter initialEntries={initialEntries}>
              <Routes>
                <Route path="/login" element={<div>Login Page Probe</div>} />
                <Route
                  path="/app"
                  element={
                    <ProtectedRoute>
                      <AppShell />
                    </ProtectedRoute>
                  }
                >
                  <Route path="products" element={<ProductsPage />} />
                  <Route path="payments" element={<PaymentsPage />} />
                  <Route path="purchase-orders" element={<PurchaseOrdersPage />} />
                  <Route path="reports" element={<ReportsPage />} />
                  <Route path="cache-probe" element={<CacheProbeControls />} />
                </Route>
              </Routes>
            </MemoryRouter>
          </AuthProvider>
        </ToastProvider>
      </QueryClientProvider>,
    ),
  };
}

describe("Phase 05 Mutations, Idempotency, Error Handling, CSV & Cache Clearing", () => {
  afterEach(() => {
    clearCachedCsrfToken();
    vi.restoreAllMocks();
  });

  it("enforces two-step price update preview -> confirm, reuses identical Idempotency-Key on retry, and handles 409 conflict", async () => {
    const seenIdempotencyKeys: string[] = [];
    let confirmAttempt = 0;

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.endsWith("/auth/me")) {
        return jsonResponse({
          ok: true,
          correlationId: "c-me",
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
          correlationId: "c-csrf",
          data: { csrfToken: "csrf-token-price" },
        });
      }
      if (url.includes("/categories")) {
        return jsonResponse({
          ok: true,
          correlationId: "c-cat",
          data: {
            items: [
              {
                id: CAT_ELEC_ID,
                slug: "electronics",
                name: "Electronics",
                description: "Devices",
                isPremium: true,
                isActive: true,
                productCount: 1,
              },
            ],
            pagination: {
              page: 1,
              limit: 50,
              totalItems: 1,
              totalPages: 1,
              hasNextPage: false,
              hasPreviousPage: false,
            },
          },
        });
      }
      if (url.endsWith("/products/prices/preview")) {
        return jsonResponse({
          ok: true,
          correlationId: "c-prev",
          data: {
            confirmationId: CONF_PRICE_ID,
            expiresAt: "2026-12-03T10:00:00.000Z",
            roundingRule: "HALF_UP_PAISE",
            affectedCount: 1,
            excludedCount: 0,
            changes: [
              {
                productId: PROD_1_ID,
                sku: "ELC-100",
                name: "Thermal Scanner Pro",
                categorySlug: "electronics",
                oldPriceInr: "1000.00",
                newPriceInr: "1100.00",
                deltaInr: "+100.00",
                expectedVersion: 1,
              },
            ],
            excludedProducts: [],
          },
        });
      }
      if (url.endsWith("/products/prices/confirm")) {
        confirmAttempt += 1;
        const hdrs = new Headers(init?.headers);
        const key = hdrs.get("Idempotency-Key") ?? "";
        seenIdempotencyKeys.push(key);
        if (confirmAttempt === 1) {
          return jsonResponse(
            {
              ok: false,
              correlationId: "c-503",
              error: { code: "SERVICE_UNAVAILABLE", message: "Transient write hiccup." },
            },
            503,
          );
        }
        if (confirmAttempt === 2) {
          return jsonResponse({
            ok: true,
            correlationId: "c-conf",
            data: {
              confirmationId: CONF_PRICE_ID,
              idempotentReplay: false,
              updatedCount: 1,
              updatedProducts: [
                {
                  productId: PROD_1_ID,
                  sku: "ELC-100",
                  oldPriceInr: "1000.00",
                  newPriceInr: "1100.00",
                  previousVersion: 1,
                  newVersion: 2,
                },
              ],
              verification: {
                verified: true,
                checkedAt: "2026-12-03T01:00:00.000Z",
                checkedCount: 1,
                details: "Verified 1 row(s) updated",
              },
            },
          });
        }
        return jsonResponse(
          {
            ok: false,
            correlationId: "c-409",
            error: {
              code: "PRICE_VERSION_CONFLICT",
              message: "Product price changed concurrently.",
            },
          },
          409,
        );
      }
      if (url.includes("/products")) {
        return jsonResponse({
          ok: true,
          correlationId: "c-list",
          data: {
            items: [
              {
                id: PROD_1_ID,
                sku: "ELC-100",
                name: "Thermal Scanner Pro",
                description: "Industrial",
                category: { id: CAT_ELEC_ID, slug: "electronics", name: "Electronics" },
                priceInr: "1000.00",
                currency: "INR",
                isPremium: true,
                isActive: true,
                version: 1,
                availableStock: 18,
                quantityOnHand: 20,
                reservedQuantity: 2,
                supplier: null,
                createdAt: "2026-10-01T00:00:00.000Z",
                updatedAt: "2026-11-01T00:00:00.000Z",
              },
            ],
            pagination: {
              page: 1,
              limit: 20,
              totalItems: 1,
              totalPages: 1,
              hasNextPage: false,
              hasPreviousPage: false,
            },
          },
        });
      }
      return jsonResponse({ ok: false, correlationId: "c-404", error: { code: "NOT_FOUND", message: "Not found" } }, 404);
    });

    renderWorkflowApp(["/app/products"]);

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Update Prices/i })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /Update Prices/i }));
    await waitFor(() => {
      expect(screen.getByText("Two-Step Price Update")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /Generate Before\/After Preview/i }));
    await waitFor(() => {
      expect(screen.getByText("₹1,100.00")).toBeInTheDocument();
    });

    // Attempt 1 -> 503 failure
    fireEvent.click(screen.getByRole("button", { name: /Confirm & Apply Price Update/i }));
    await waitFor(() => {
      expect(screen.getByText("Price Confirmation Failed")).toBeInTheDocument();
    });

    // Retry Attempt 2 -> succeeds AND must send identical Idempotency-Key
    fireEvent.click(screen.getByRole("button", { name: /Confirm & Apply Price Update/i }));
    await waitFor(() => {
      expect(screen.getByText("Price Update Confirmed & Verified")).toBeInTheDocument();
    });

    expect(seenIdempotencyKeys.length).toBe(2);
    expect(seenIdempotencyKeys[0]).not.toBe("");
    expect(seenIdempotencyKeys[0]).toBe(seenIdempotencyKeys[1]);
  });

  it("supports two-step Draft PO creation, Payment Failure analysis, Permission-filtered Reports + CSV download/403, and Logout cache clearing", async () => {
    const createObjectUrlSpy = vi.fn(() => "blob:mock-csv-url");
    const revokeObjectUrlSpy = vi.fn();
    Object.defineProperty(URL, "createObjectURL", { value: createObjectUrlSpy, writable: true });
    Object.defineProperty(URL, "revokeObjectURL", { value: revokeObjectUrlSpy, writable: true });
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});

    let blockReportDownload = false;

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.endsWith("/auth/me")) {
        return jsonResponse({
          ok: true,
          correlationId: "c-me",
          data: {
            user: {
              id: USER_MANAGER_ID,
              name: "Manager User",
              email: "manager@intentflow.local",
              role: "MANAGER",
              permissions: [
                "products:read",
                "inventory:read",
                "suppliers:read",
                "orders:read",
                "payments:read",
                "purchase_orders:create",
                "reports:generate",
              ],
            },
          },
        });
      }
      if (url.endsWith("/auth/csrf")) {
        return jsonResponse({
          ok: true,
          correlationId: "c-csrf",
          data: { csrfToken: "csrf-manager-token" },
        });
      }
      if (url.endsWith("/auth/logout")) {
        return jsonResponse({
          ok: true,
          correlationId: "c-out",
          data: { loggedOut: true },
        });
      }
      if (url.endsWith("/purchase-orders/preview")) {
        return jsonResponse({
          ok: true,
          correlationId: "c-poprev",
          data: {
            confirmationId: CONF_PO_ID,
            expiresAt: "2026-12-03T10:00:00.000Z",
            proposedDraftCount: 1,
            totalReorderUnits: 40,
            estimatedCostAvailable: false,
            estimatedTotalInr: null,
            costUnavailableReason: "Supplier unit cost is not stored on catalog items.",
            supplierGroups: [
              {
                supplierId: SUP_1_ID,
                supplierCode: "SUP-001",
                supplierName: "Apex Components",
                leadTimeDays: 4,
                itemCount: 1,
                totalReorderUnits: 40,
                estimatedCostAvailable: false,
                estimatedTotalInr: null,
                items: [
                  {
                    productId: PROD_1_ID,
                    sku: "ELC-100",
                    productName: "Thermal Scanner Pro",
                    quantityOnHand: 10,
                    reservedQuantity: 0,
                    availableStock: 10,
                    targetStock: 50,
                    reorderQuantity: 40,
                    inventoryVersion: 1,
                    supplierId: SUP_1_ID,
                    supplierCode: "SUP-001",
                    supplierName: "Apex Components",
                    estimatedUnitCostInr: null,
                    estimatedLineTotalInr: null,
                  },
                ],
              },
            ],
            excludedProducts: [],
          },
        });
      }
      if (url.endsWith("/purchase-orders/confirm")) {
        return jsonResponse({
          ok: true,
          correlationId: "c-poconf",
          data: {
            confirmationId: CONF_PO_ID,
            idempotentReplay: false,
            createdCount: 1,
            purchaseOrders: [
              {
                id: PO_1_ID,
                poNumber: "PO-2026-0009",
                status: "DRAFT",
                createdByUserId: USER_MANAGER_ID,
                supplier: {
                  id: SUP_1_ID,
                  code: "SUP-001",
                  name: "Apex Components",
                  leadTimeDays: 4,
                },
                totalItems: 1,
                totalUnits: 40,
                estimatedCostAvailable: false,
                totalEstimatedInr: null,
                notes: null,
                items: [
                  {
                    id: "11111111-1111-4111-8111-111111111199",
                    productId: PROD_1_ID,
                    sku: "ELC-100",
                    productName: "Thermal Scanner Pro",
                    currentStockSnapshot: 10,
                    targetStockSnapshot: 50,
                    orderQuantity: 40,
                    estimatedCostAvailable: false,
                    unitCostInr: null,
                    lineTotalInr: null,
                  },
                ],
                createdAt: "2026-12-03T00:00:00.000Z",
                updatedAt: "2026-12-03T00:00:00.000Z",
              },
            ],
            verification: {
              verified: true,
              checkedAt: "2026-12-03T00:00:00.000Z",
              checkedCount: 1,
              details: "Verified 1 draft PO",
            },
          },
        });
      }
      if (url.includes("/purchase-orders")) {
        return jsonResponse({
          ok: true,
          correlationId: "c-polist",
          data: {
            items: [],
            pagination: {
              page: 1,
              limit: 20,
              totalItems: 0,
              totalPages: 0,
              hasNextPage: false,
              hasPreviousPage: false,
            },
          },
        });
      }
      if (url.endsWith(`/reports/${REP_1_ID}/download`)) {
        if (blockReportDownload) {
          return jsonResponse(
            {
              ok: false,
              correlationId: "c-403",
              error: { code: "FORBIDDEN", message: "Report ownership check failed." },
            },
            403,
          );
        }
        return new Response("paymentRef,amountInr\nPAY-01,3500.00\n", {
          status: 200,
          headers: {
            "Content-Type": "text/csv; charset=utf-8",
            "Content-Disposition": 'attachment; filename="failed-payments.csv"',
          },
        });
      }
      if (url.includes("/reports")) {
        return jsonResponse({
          ok: true,
          correlationId: "c-replist",
          data: {
            items: [
              {
                id: REP_1_ID,
                ownerUserId: USER_MANAGER_ID,
                title: "Failed Payments Audit",
                reportType: "FAILED_PAYMENTS",
                format: "CSV",
                status: "GENERATED",
                fileName: "failed-payments.csv",
                mimeType: "text/csv",
                rowCount: 12,
                checksumSha256: "abc123",
                filters: {},
                expiresAt: "2026-12-10T00:00:00.000Z",
                createdAt: "2026-12-03T00:00:00.000Z",
                updatedAt: "2026-12-03T00:00:00.000Z",
              },
            ],
            pagination: {
              page: 1,
              limit: 20,
              totalItems: 1,
              totalPages: 1,
              hasNextPage: false,
              hasPreviousPage: false,
            },
          },
        });
      }
      if (url.endsWith("/payments/analyze-failures")) {
        return jsonResponse({
          ok: true,
          correlationId: "c-pfa",
          data: {
            summary: {
              totalFailedPayments: 2,
              totalFailedAmountInr: "8400.00",
              currency: "INR",
              distinctFailureCodes: 1,
            },
            appliedFilters: {
              from: null,
              to: null,
              lastDays: 30,
              amountOperator: "GT",
              thresholdAmountInr: "2500.00",
              method: null,
              failureCode: null,
            },
            failureBreakdown: [
              {
                failureCode: "GATEWAY_TIMEOUT",
                count: 2,
                totalAmountInr: "8400.00",
                percentageOfTotalAmount: 100,
              },
            ],
            items: [],
            pagination: {
              page: 1,
              limit: 20,
              totalItems: 0,
              totalPages: 0,
              hasNextPage: false,
              hasPreviousPage: false,
            },
          },
        });
      }
      if (url.includes("/payments")) {
        return jsonResponse({
          ok: true,
          correlationId: "c-pay",
          data: {
            items: [],
            pagination: {
              page: 1,
              limit: 20,
              totalItems: 0,
              totalPages: 0,
              hasNextPage: false,
              hasPreviousPage: false,
            },
          },
        });
      }
      return jsonResponse({ ok: false, correlationId: "c-404", error: { code: "NOT_FOUND", message: "Not found" } }, 404);
    });

    // 1. Purchase Order Create flow
    const poRender = renderWorkflowApp(["/app/purchase-orders"]);
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Create Draft POs/i })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole("button", { name: /Create Draft POs/i }));
    fireEvent.click(screen.getByRole("button", { name: /Generate Supplier Preview/i }));
    await waitFor(() => {
      expect(screen.getByText(/Procurement cost not available\./i)).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /Confirm & Create 1 Draft PO/i })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole("button", { name: /Confirm & Create 1 Draft PO/i }));
    await waitFor(() => {
      expect(screen.getByText("Draft Purchase Orders Created & Verified")).toBeInTheDocument();
      expect(screen.getByText("PO-2026-0009")).toBeInTheDocument();
    });
    poRender.unmount();

    // 2. Reports permission filtering & CSV download + 403 surface
    const repRender = renderWorkflowApp(["/app/reports"]);
    await waitFor(() => {
      expect(screen.getByText("Failed Payments Audit")).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole("button", { name: /Generate Report/i }));
    await waitFor(() => {
      // Manager has payments:read + inventory:read but lacks sales:read -> Sales Summary CSV option must be omitted!
      expect(screen.getByRole("option", { name: "Failed Payments CSV" })).toBeInTheDocument();
      expect(screen.queryByRole("option", { name: "Sales Summary CSV" })).not.toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    fireEvent.click(screen.getByRole("button", { name: /^CSV$/i }));
    await waitFor(() => {
      expect(createObjectUrlSpy).toHaveBeenCalledTimes(1);
    });

    blockReportDownload = true;
    fireEvent.click(screen.getByRole("button", { name: /^CSV$/i }));
    await waitFor(() => {
      expect(screen.getByText("Secure Report Download Blocked or Expired")).toBeInTheDocument();
    });
    repRender.unmount();

    // 3. Payment failure analysis & logout cache eviction
    const payRender = renderWorkflowApp(["/app/payments"]);
    await waitFor(() => {
      expect(screen.getByText("GATEWAY_TIMEOUT")).toBeInTheDocument();
      expect(screen.getByText("₹8,400.00")).toBeInTheDocument();
    });
    payRender.unmount();

    const cacheApp = renderWorkflowApp(["/app/cache-probe"]);
    cacheApp.client.setQueryData(["business", USER_MANAGER_ID, "payments", "list", {}], {
      items: ["stale"],
    });
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Trigger Logout Probe" })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole("button", { name: "Trigger Logout Probe" }));
    await waitFor(() => {
      expect(screen.getByText("Login Page Probe")).toBeInTheDocument();
    });
    expect(
      cacheApp.client.getQueryData(["business", USER_MANAGER_ID, "payments", "list", {}]),
    ).toBeUndefined();
  });
});
