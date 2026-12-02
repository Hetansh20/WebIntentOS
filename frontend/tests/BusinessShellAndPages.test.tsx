import { PERMISSION_CODES } from "@intentflow/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppShell } from "../src/components/layout/AppShell";
import { ToastProvider } from "../src/components/ui/toast";
import { AuthProvider } from "../src/features/auth/AuthProvider";
import { ProtectedRoute } from "../src/features/auth/ProtectedRoute";
import { DashboardOverviewPage } from "../src/features/dashboard/DashboardOverviewPage";
import { InventoryPage } from "../src/features/inventory/InventoryPage";
import { ProductsPage } from "../src/features/products/ProductsPage";
import { SalesAnalyticsPage } from "../src/features/sales/SalesAnalyticsPage";
import { clearCachedCsrfToken } from "../src/services/api-client";

const USER_ADMIN_ID = "11111111-1111-4111-8111-111111111111";
const USER_VIEWER_ID = "22222222-2222-4222-8222-222222222222";
const CAT_ELEC_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1";
const SUP_1_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1";
const PROD_1_ID = "cccccccc-cccc-4ccc-8ccc-ccccccccccc1";
const PROD_2_ID = "cccccccc-cccc-4ccc-8ccc-ccccccccccc2";
const INV_1_ID = "dddddddd-dddd-4ddd-8ddd-ddddddddddd1";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function renderInApp(initialEntries: string[]) {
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
                <Route
                  path="/app"
                  element={
                    <ProtectedRoute>
                      <AppShell />
                    </ProtectedRoute>
                  }
                >
                  <Route path="overview" element={<DashboardOverviewPage />} />
                  <Route path="products" element={<ProductsPage />} />
                  <Route path="inventory" element={<InventoryPage />} />
                  <Route path="sales" element={<SalesAnalyticsPage />} />
                </Route>
              </Routes>
            </MemoryRouter>
          </AuthProvider>
        </ToastProvider>
      </QueryClientProvider>,
    ),
  };
}

describe("Phase 05 Shell, Permissions & Read Views", () => {
  afterEach(() => {
    clearCachedCsrfToken();
    vi.restoreAllMocks();
  });

  it("renders permission-aware sidebar, Ctrl+K palette, and neutral restricted cards for VIEWER", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.endsWith("/auth/me")) {
        return jsonResponse({
          ok: true,
          correlationId: "c-me",
          data: {
            user: {
              id: USER_VIEWER_ID,
              name: "Viewer User",
              email: "viewer@intentflow.local",
              role: "VIEWER",
              permissions: ["products:read", "inventory:read", "suppliers:read"],
            },
          },
        });
      }
      if (url.endsWith("/dashboard/summary")) {
        return jsonResponse({
          ok: true,
          correlationId: "c-dash",
          data: {
            role: "VIEWER",
            currency: "INR",
            timezone: "Asia/Kolkata",
            availableModules: ["products", "inventory", "suppliers"],
            restrictedModules: ["orders", "payments", "sales", "purchase_orders", "reports"],
            metrics: {
              activeProductCount: 25,
              totalInventoryUnits: 1420,
              lowStockProductCount: 6,
              totalOrderCount: null,
              pendingOrderCount: null,
              qualifyingSalesRevenueInr: null,
              qualifyingSalesOrderCount: null,
              failedPaymentCount: null,
              failedPaymentAmountInr: null,
              activeSupplierCount: 6,
              draftPurchaseOrderCount: null,
              generatedReportCount: null,
            },
            recentOrders: null,
          },
        });
      }
      if (url.includes("/inventory/low-stock")) {
        return jsonResponse({
          ok: true,
          correlationId: "c-low",
          data: {
            threshold: 10,
            items: [],
            pagination: {
              page: 1,
              limit: 5,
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

    renderInApp(["/app/overview"]);

    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Business Overview" })).toBeInTheDocument();
    });

    // Viewer sees Products / Inventory / Suppliers, NOT Payments / Sales Analytics / Purchase Orders
    expect(screen.getAllByText("Products & Pricing").length).toBeGreaterThan(0);
    expect(screen.queryByRole("link", { name: "Payments" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Purchase Orders" })).not.toBeInTheDocument();
    expect(screen.getByText(/Phase 13/i)).toBeInTheDocument();

    // Restricted KPI cards show "Restricted by Role" instead of fabricated zeros
    expect(screen.getAllByText("Restricted by Role").length).toBeGreaterThanOrEqual(4);
    expect(screen.getByText("25")).toBeInTheDocument();

    // Ctrl+K opens Module Quick Navigation and hides Viewer-restricted items
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    await waitFor(() => {
      expect(screen.getByText("Module Quick Navigation")).toBeInTheDocument();
    });

    const filterInput = screen.getByLabelText("Filter modules");
    fireEvent.change(filterInput, { target: { value: "payments" } });
    expect(screen.getByText(/No permitted modules match/i)).toBeInTheDocument();
  });

  it("supports product comparison modal on ProductsPage while hiding Update Prices for non-admin", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.endsWith("/auth/me")) {
        return jsonResponse({
          ok: true,
          correlationId: "c-me",
          data: {
            user: {
              id: USER_VIEWER_ID,
              name: "Manager User",
              email: "manager@intentflow.local",
              role: "MANAGER",
              permissions: ["products:read", "inventory:read", "suppliers:read", "orders:read"],
            },
          },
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
                productCount: 2,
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
      if (url.includes("/products/compare")) {
        return jsonResponse({
          ok: true,
          correlationId: "c-cmp",
          data: {
            products: [
              {
                id: PROD_1_ID,
                sku: "ELC-100",
                name: "Thermal Scanner Pro",
                description: "Industrial",
                category: { id: CAT_ELEC_ID, slug: "electronics", name: "Electronics" },
                priceInr: "12500.00",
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
              {
                id: PROD_2_ID,
                sku: "ELC-101",
                name: "Barcode Printer Mini",
                description: "Compact",
                category: { id: CAT_ELEC_ID, slug: "electronics", name: "Electronics" },
                priceInr: "6500.00",
                currency: "INR",
                isPremium: false,
                isActive: true,
                version: 1,
                availableStock: 4,
                quantityOnHand: 5,
                reservedQuantity: 1,
                supplier: null,
                createdAt: "2026-10-01T00:00:00.000Z",
                updatedAt: "2026-11-01T00:00:00.000Z",
              },
            ],
            comparisonSummary: {
              count: 2,
              lowestPriceInr: "6500.00",
              highestPriceInr: "12500.00",
              priceSpreadInr: "6000.00",
              categoriesRepresented: ["Electronics"],
            },
          },
        });
      }
      if (url.includes("/products")) {
        return jsonResponse({
          ok: true,
          correlationId: "c-prod",
          data: {
            items: [
              {
                id: PROD_1_ID,
                sku: "ELC-100",
                name: "Thermal Scanner Pro",
                description: "Industrial",
                category: { id: CAT_ELEC_ID, slug: "electronics", name: "Electronics" },
                priceInr: "12500.00",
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
              {
                id: PROD_2_ID,
                sku: "ELC-101",
                name: "Barcode Printer Mini",
                description: "Compact",
                category: { id: CAT_ELEC_ID, slug: "electronics", name: "Electronics" },
                priceInr: "6500.00",
                currency: "INR",
                isPremium: false,
                isActive: true,
                version: 1,
                availableStock: 4,
                quantityOnHand: 5,
                reservedQuantity: 1,
                supplier: null,
                createdAt: "2026-10-01T00:00:00.000Z",
                updatedAt: "2026-11-01T00:00:00.000Z",
              },
            ],
            pagination: {
              page: 1,
              limit: 20,
              totalItems: 2,
              totalPages: 1,
              hasNextPage: false,
              hasPreviousPage: false,
            },
          },
        });
      }
      return jsonResponse({ ok: false, correlationId: "c-404", error: { code: "NOT_FOUND", message: "Not found" } }, 404);
    });

    renderInApp(["/app/products"]);

    await waitFor(() => {
      expect(screen.getByText("Thermal Scanner Pro")).toBeInTheDocument();
    });

    // Manager lacks products:update_price so button must not render
    expect(screen.queryByRole("button", { name: /Update Prices/i })).not.toBeInTheDocument();

    fireEvent.click(screen.getByLabelText("Select Thermal Scanner Pro (ELC-100)"));
    fireEvent.click(screen.getByLabelText("Select Barcode Printer Mini (ELC-101)"));
    fireEvent.click(screen.getByRole("button", { name: /Compare \(2\/10\)/i }));

    await waitFor(() => {
      expect(screen.getByText("Compare Selected Products")).toBeInTheDocument();
      expect(screen.getByText("₹6,000.00")).toBeInTheDocument();
    });
  });

  it("renders read-only Inventory replenishment preview without stock-edit UI and renders Sales zero-base comparison cleanly", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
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
          data: { csrfToken: "csrf-test-token" },
        });
      }
      if (url.includes("/categories")) {
        return jsonResponse({
          ok: true,
          correlationId: "c-cat",
          data: {
            items: [],
            pagination: {
              page: 1,
              limit: 50,
              totalItems: 0,
              totalPages: 0,
              hasNextPage: false,
              hasPreviousPage: false,
            },
          },
        });
      }
      if (url.endsWith("/inventory/replenishment/preview")) {
        return jsonResponse({
          ok: true,
          correlationId: "c-rep",
          data: {
            threshold: 10,
            targetStock: 50,
            matchingProductCount: 1,
            totalReorderUnits: 46,
            supplierGroupCount: 1,
            estimatedCostAvailable: false,
            estimatedTotalInr: null,
            costUnavailableReason: "Supplier unit cost is not stored on catalog items.",
            supplierGroups: [
              {
                supplierId: SUP_1_ID,
                supplierCode: "SUP-001",
                supplierName: "Apex Components",
                leadTimeDays: 5,
                itemCount: 1,
                totalReorderUnits: 46,
                estimatedCostAvailable: false,
                estimatedTotalInr: null,
                items: [
                  {
                    productId: PROD_2_ID,
                    sku: "ELC-101",
                    productName: "Barcode Printer Mini",
                    quantityOnHand: 5,
                    reservedQuantity: 1,
                    availableStock: 4,
                    targetStock: 50,
                    reorderQuantity: 46,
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
            flatItems: [],
            excludedProducts: [],
          },
        });
      }
      if (url.includes("/inventory")) {
        return jsonResponse({
          ok: true,
          correlationId: "c-inv",
          data: {
            items: [
              {
                id: INV_1_ID,
                productId: PROD_2_ID,
                sku: "ELC-101",
                productName: "Barcode Printer Mini",
                categorySlug: "electronics",
                categoryName: "Electronics",
                isProductActive: true,
                quantityOnHand: 5,
                reservedQuantity: 1,
                availableStock: 4,
                reorderThreshold: 10,
                targetStockLevel: 50,
                isLowStock: true,
                version: 1,
                supplier: {
                  id: SUP_1_ID,
                  code: "SUP-001",
                  name: "Apex Components",
                  leadTimeDays: 5,
                  isActive: true,
                },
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
      if (url.includes("/sales/summary")) {
        return jsonResponse({
          ok: true,
          correlationId: "c-ss",
          data: {
            currency: "INR",
            timezone: "Asia/Kolkata",
            revenueRule: "CONFIRMED_OR_FULFILLED_WITH_SUCCEEDED_PAYMENT",
            from: null,
            to: null,
            qualifyingOrderCount: 4,
            unitsSold: 12,
            netRevenueInr: "50000.00",
            averageOrderValueInr: "12500.00",
          },
        });
      }
      if (url.includes("/sales/trends")) {
        return jsonResponse({
          ok: true,
          correlationId: "c-st",
          data: { granularity: "MONTH", timezone: "Asia/Kolkata", currency: "INR", points: [] },
        });
      }
      if (url.includes("/sales/top-products")) {
        return jsonResponse({
          ok: true,
          correlationId: "c-tp",
          data: { rankingMetric: "NET_REVENUE_DESC_UNITS_DESC_SKU_ASC", currency: "INR", items: [] },
        });
      }
      if (url.endsWith("/sales/compare")) {
        return jsonResponse({
          ok: true,
          correlationId: "c-sc",
          data: {
            currency: "INR",
            timezone: "Asia/Kolkata",
            rankingMetric: "NET_REVENUE_DESC_UNITS_DESC_SKU_ASC",
            periodA: {
              label: "Zero Period",
              currency: "INR",
              timezone: "Asia/Kolkata",
              revenueRule: "CONFIRMED_OR_FULFILLED_WITH_SUCCEEDED_PAYMENT",
              from: "2026-09-01",
              to: "2026-09-30",
              qualifyingOrderCount: 0,
              unitsSold: 0,
              netRevenueInr: "0.00",
              averageOrderValueInr: "0.00",
            },
            periodB: {
              label: "Nov 2026",
              currency: "INR",
              timezone: "Asia/Kolkata",
              revenueRule: "CONFIRMED_OR_FULFILLED_WITH_SUCCEEDED_PAYMENT",
              from: "2026-11-01",
              to: "2026-11-30",
              qualifyingOrderCount: 4,
              unitsSold: 12,
              netRevenueInr: "50000.00",
              averageOrderValueInr: "12500.00",
            },
            delta: {
              absoluteRevenueDifferenceInr: "50000.00",
              percentageChange: null,
              percentageChangeAvailable: false,
              orderCountDifference: 4,
              unitsSoldDifference: 12,
            },
            topProductsInPeriodB: [],
          },
        });
      }
      return jsonResponse({ ok: false, correlationId: "c-404", error: { code: "NOT_FOUND", message: "Not found" } }, 404);
    });

    const first = renderInApp(["/app/inventory"]);
    await waitFor(() => {
      expect(screen.getByText("Barcode Printer Mini")).toBeInTheDocument();
    });

    // No public stock editing controls exist
    expect(screen.queryByRole("button", { name: /Adjust Stock/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Edit Stock/i })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Preview Replenishment/i }));
    await waitFor(() => {
      expect(screen.getByText("Replenishment Plan Preview")).toBeInTheDocument();
      expect(screen.getByText(/Procurement cost not available\./i)).toBeInTheDocument();
      expect(screen.getByText("+46")).toBeInTheDocument();
    });
    first.unmount();

    renderInApp(["/app/sales"]);
    await waitFor(() => {
      expect(screen.getByText("Percentage change unavailable.")).toBeInTheDocument();
    });
  });
});
