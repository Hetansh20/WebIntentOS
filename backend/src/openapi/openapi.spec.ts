import { z } from "zod";
import {
  AMOUNT_OPERATOR_VALUES,
  ORDER_STATUS_VALUES,
  PAYMENT_METHOD_VALUES,
  PAYMENT_STATUS_VALUES,
  PRICE_OPERATION_TYPES,
  PURCHASE_ORDER_STATUS_VALUES,
  REPORT_TYPE_VALUES,
  compareProductsQuerySchema,
  listCategoriesQuerySchema,
  listInventoryQuerySchema,
  listOrdersQuerySchema,
  listPaymentsQuerySchema,
  listProductsQuerySchema,
  listPurchaseOrdersQuerySchema,
  listReportsQuerySchema,
  listSuppliersQuerySchema,
  loginRequestSchema,
  interpretIntentRequestSchema,
  interpretIntentResponseSchema,
  planWorkflowRequestSchema,
  planWorkflowResponseDataSchema,
  approveWorkflowRequestSchema,
  rejectWorkflowRequestSchema,
  approvalDecisionResponseSchema,
  submitClarificationRequestSchema,
  submitClarificationResponseSchema,
  recoverWorkflowRequestSchema,
  workflowRecoveryResponseDtoSchema,
  verifyWorkflowRequestSchema,
  workflowVerificationRunDtoSchema,
  workflowCancelRequestSchema,
  workflowExecuteRequestSchema,
  workflowExecutionResultSchema,
  lowStockQuerySchema,
  paymentFailureAnalysisRequestSchema,
  priceConfirmRequestSchema,
  pricePreviewRequestSchema,
  purchaseOrderConfirmRequestSchema,
  purchaseOrderPreviewRequestSchema,
  replenishmentPreviewRequestSchema,
  reportGenerateRequestSchema,
  salesCompareRequestSchema,
  salesSummaryQuerySchema,
  salesTopProductsQuerySchema,
  salesTrendsQuerySchema,
} from "@intentflow/shared";

function toSchema(zodSchema: z.ZodTypeAny): Record<string, unknown> {
  const jsonSchema = z.toJSONSchema(zodSchema, {
    target: "openapi-3.0",
    unrepresentable: "any",
  }) as Record<string, unknown>;
  delete jsonSchema.$schema;
  return jsonSchema;
}

const errorEnvelopeSchema = {
  type: "object",
  properties: {
    ok: { type: "boolean", example: false },
    correlationId: { type: "string", format: "uuid" },
    error: {
      type: "object",
      properties: {
        code: { type: "string" },
        message: { type: "string" },
        details: { type: "object", additionalProperties: true },
      },
      required: ["code", "message"],
    },
  },
  required: ["ok", "correlationId", "error"],
};

const commonErrorResponses = {
  "400": {
    description: "Validation error or malformed request payload",
    content: { "application/json": { schema: { $ref: "#/components/schemas/ApiErrorEnvelope" } } },
  },
  "401": {
    description: "Unauthenticated or revoked/expired session",
    content: { "application/json": { schema: { $ref: "#/components/schemas/ApiErrorEnvelope" } } },
  },
  "403": {
    description: "Missing required RBAC permission, ownership denial, or invalid CSRF token",
    content: { "application/json": { schema: { $ref: "#/components/schemas/ApiErrorEnvelope" } } },
  },
  "404": {
    description: "Requested entity does not exist",
    content: { "application/json": { schema: { $ref: "#/components/schemas/ApiErrorEnvelope" } } },
  },
  "409": {
    description: "Optimistic concurrency conflict, consumed confirmation, or idempotency conflict",
    content: { "application/json": { schema: { $ref: "#/components/schemas/ApiErrorEnvelope" } } },
  },
  "410": {
    description: "Expired confirmation or report artifact",
    content: { "application/json": { schema: { $ref: "#/components/schemas/ApiErrorEnvelope" } } },
  },
  "429": {
    description: "Rate limit exceeded",
    content: { "application/json": { schema: { $ref: "#/components/schemas/ApiErrorEnvelope" } } },
  },
};

const csrfHeaderParam = {
  name: "X-CSRF-Token",
  in: "header",
  required: true,
  schema: { type: "string" },
  description: "Signed double-submit CSRF token acquired from GET /api/v1/auth/csrf",
};

const idempotencyHeaderParam = {
  name: "Idempotency-Key",
  in: "header",
  required: false,
  schema: { type: "string", minLength: 8, maxLength: 128 },
  description: "Optional caller-supplied key for idempotent confirmation retries",
};

const uuidPathParam = (name = "id", description = "Entity UUID") => ({
  name,
  in: "path",
  required: true,
  schema: { type: "string", format: "uuid" },
  description,
});

function paginationParams(
  sortFields: readonly string[],
  extra: Array<Record<string, unknown>> = [],
) {
  return [
    { name: "page", in: "query", schema: { type: "integer", minimum: 1, default: 1 } },
    {
      name: "limit",
      in: "query",
      schema: { type: "integer", minimum: 1, maximum: 100, default: 20 },
    },
    { name: "sortBy", in: "query", schema: { type: "string", enum: [...sortFields] } },
    { name: "sortOrder", in: "query", schema: { type: "string", enum: ["asc", "desc"] } },
    ...extra,
  ];
}

export function buildOpenApiSpec(serverOrigin = "http://localhost:4000"): Record<string, unknown> {
  return {
    openapi: "3.0.3",
    info: {
      title: "IntentFlow API",
      version: "0.4.0",
      description:
        "IntentFlow modular monolith API covering System Probes, Cookie/CSRF Auth, and Phase 04 Business Services. Mutating POST endpoints require both an authenticated HttpOnly session cookie (intentflow_token), an HttpOnly CSRF nonce cookie (intentflow_csrf), and matching X-CSRF-Token header from GET /api/v1/auth/csrf. Never embed credentials in API specs.",
    },
    servers: [{ url: serverOrigin, description: "Local IntentFlow API server" }],
    tags: [
      { name: "Intents", description: "Authenticated interpretation and workflow metadata" },
      { name: "System", description: "Health and PostgreSQL readiness probes" },
      {
        name: "Auth",
        description: "HttpOnly JWT cookie authentication, CSRF, and session revocation",
      },
      {
        name: "Products & Categories",
        description: "Catalog search, comparison, price preview, and confirmed updates",
      },
      {
        name: "Inventory & Suppliers",
        description: "Stock levels, replenishment previews, and suppliers",
      },
      {
        name: "Orders & Payments",
        description: "Order details, payments, and failed payment investigations",
      },
      {
        name: "Sales",
        description: "Revenue analytics, trends, top products, and period comparisons",
      },
      {
        name: "Purchase Orders",
        description: "Supplier-grouped draft previews and confirmed draft creation",
      },
      { name: "Reports", description: "Authorized CSV report generation, listing, and downloads" },
      { name: "Dashboard", description: "Role-aware business overview metrics" },
    ],
    components: {
      securitySchemes: {
        cookieAuth: {
          type: "apiKey",
          in: "cookie",
          name: "intentflow_token",
          description: "HttpOnly SameSite=Lax JWT session cookie issued by POST /api/v1/auth/login",
        },
      },
      schemas: {
        ApiErrorEnvelope: errorEnvelopeSchema,
        LoginRequest: toSchema(loginRequestSchema),
        PricePreviewRequest: toSchema(pricePreviewRequestSchema),
        PriceConfirmRequest: toSchema(priceConfirmRequestSchema),
        ReplenishmentPreviewRequest: toSchema(replenishmentPreviewRequestSchema),
        PaymentFailureAnalysisRequest: toSchema(paymentFailureAnalysisRequestSchema),
        SalesCompareRequest: toSchema(salesCompareRequestSchema),
        PurchaseOrderPreviewRequest: toSchema(purchaseOrderPreviewRequestSchema),
        PurchaseOrderConfirmRequest: toSchema(purchaseOrderConfirmRequestSchema),
        ReportGenerateRequest: toSchema(reportGenerateRequestSchema),
        QueryValidationCatalog: {
          type: "object",
          description: "Reference JSON schemas for Phase 04 query parameter validators",
          properties: {
            listCategories: toSchema(listCategoriesQuerySchema),
            listProducts: toSchema(listProductsQuerySchema),
            compareProducts: toSchema(compareProductsQuerySchema),
            listSuppliers: toSchema(listSuppliersQuerySchema),
            listInventory: toSchema(listInventoryQuerySchema),
            lowStock: toSchema(lowStockQuerySchema),
            listOrders: toSchema(listOrdersQuerySchema),
            listPayments: toSchema(listPaymentsQuerySchema),
            salesSummary: toSchema(salesSummaryQuerySchema),
            salesTrends: toSchema(salesTrendsQuerySchema),
            salesTopProducts: toSchema(salesTopProductsQuerySchema),
            listPurchaseOrders: toSchema(listPurchaseOrdersQuerySchema),
            listReports: toSchema(listReportsQuerySchema),
          },
        },
      },
    },
    paths: {
      "/health": {
        get: {
          tags: ["System"],
          summary: "Liveness check (independent of PostgreSQL)",
          responses: { "200": { description: "Service is alive" } },
        },
      },
      "/ready": {
        get: {
          tags: ["System"],
          summary: "Database readiness probe (SELECT 1)",
          responses: {
            "200": { description: "Database connection ready" },
            "503": { description: "Database dependency unavailable" },
          },
        },
      },
      "/api/v1/auth/csrf": {
        get: {
          tags: ["Auth"],
          summary: "Issue preauth or session-bound CSRF challenge",
          responses: {
            "200": { description: "Returns csrfToken and sets HttpOnly intentflow_csrf cookie" },
          },
        },
      },
      "/api/v1/auth/login": {
        post: {
          tags: ["Auth"],
          summary: "Authenticate with email and password",
          parameters: [csrfHeaderParam],
          requestBody: {
            required: true,
            content: {
              "application/json": { schema: { $ref: "#/components/schemas/LoginRequest" } },
            },
          },
          responses: {
            "200": {
              description:
                "Sets HttpOnly intentflow_token & rotated CSRF cookie; returns sanitized user DTO",
            },
            "401": commonErrorResponses["401"],
            "403": commonErrorResponses["403"],
            "429": commonErrorResponses["429"],
          },
        },
      },
      "/api/v1/auth/me": {
        get: {
          tags: ["Auth"],
          security: [{ cookieAuth: [] }],
          summary: "Get current authenticated user and DB permissions",
          responses: {
            "200": { description: "Authenticated user profile" },
            "401": commonErrorResponses["401"],
          },
        },
      },
      "/api/v1/auth/logout": {
        post: {
          tags: ["Auth"],
          security: [{ cookieAuth: [] }],
          summary: "Revoke current PostgreSQL AuthSession and clear cookies",
          parameters: [csrfHeaderParam],
          responses: {
            "200": { description: "Logged out and session revoked" },
            "403": commonErrorResponses["403"],
          },
        },
      },
      "/api/v1/categories": {
        get: {
          tags: ["Products & Categories"],
          security: [{ cookieAuth: [] }],
          summary: "List categories (Requires products:read)",
          parameters: paginationParams(
            ["name", "slug", "createdAt"],
            [
              { name: "q", in: "query", schema: { type: "string" } },
              {
                name: "isActive",
                in: "query",
                schema: { type: "string", enum: ["true", "false"] },
              },
              {
                name: "isPremium",
                in: "query",
                schema: { type: "string", enum: ["true", "false"] },
              },
            ],
          ),
          responses: {
            "200": { description: "Paginated categories" },
            "401": commonErrorResponses["401"],
            "403": commonErrorResponses["403"],
          },
        },
      },
      "/api/v1/categories/{id}": {
        get: {
          tags: ["Products & Categories"],
          security: [{ cookieAuth: [] }],
          summary: "Get single category (Requires products:read)",
          parameters: [uuidPathParam("id", "Category UUID")],
          responses: {
            "200": { description: "Category details" },
            "400": commonErrorResponses["400"],
            "404": commonErrorResponses["404"],
          },
        },
      },
      "/api/v1/products": {
        get: {
          tags: ["Products & Categories"],
          security: [{ cookieAuth: [] }],
          summary:
            "List/filter products (Requires products:read; supplier info requires suppliers:read)",
          parameters: paginationParams(
            ["name", "sku", "priceInr", "createdAt", "updatedAt"],
            [
              { name: "q", in: "query", schema: { type: "string" } },
              { name: "categoryId", in: "query", schema: { type: "string", format: "uuid" } },
              { name: "categorySlug", in: "query", schema: { type: "string" } },
              { name: "supplierId", in: "query", schema: { type: "string", format: "uuid" } },
              {
                name: "isPremium",
                in: "query",
                schema: { type: "string", enum: ["true", "false"] },
              },
              {
                name: "isActive",
                in: "query",
                schema: { type: "string", enum: ["true", "false"] },
              },
              { name: "minPrice", in: "query", schema: { type: "number" } },
              { name: "maxPrice", in: "query", schema: { type: "number" } },
            ],
          ),
          responses: {
            "200": { description: "Paginated sanitized products" },
            "403": commonErrorResponses["403"],
          },
        },
      },
      "/api/v1/products/compare": {
        get: {
          tags: ["Products & Categories"],
          security: [{ cookieAuth: [] }],
          summary: "Compare 2–10 products side-by-side (Requires products:read)",
          parameters: [
            {
              name: "ids",
              in: "query",
              required: true,
              schema: { type: "string" },
              description: "Comma-separated or repeated product UUIDs (2 to 10)",
            },
          ],
          responses: {
            "200": { description: "Comparison result" },
            "400": commonErrorResponses["400"],
            "404": commonErrorResponses["404"],
          },
        },
      },
      "/api/v1/products/{id}": {
        get: {
          tags: ["Products & Categories"],
          security: [{ cookieAuth: [] }],
          summary: "Get single product detail (Requires products:read)",
          parameters: [uuidPathParam("id", "Product UUID")],
          responses: {
            "200": { description: "Product detail" },
            "404": commonErrorResponses["404"],
          },
        },
      },
      "/api/v1/products/prices/preview": {
        post: {
          tags: ["Products & Categories"],
          security: [{ cookieAuth: [] }],
          summary: `Preview price adjustment (${PRICE_OPERATION_TYPES.join(" | ")}) without mutating DB (Requires products:read & products:update_price)`,
          parameters: [csrfHeaderParam],
          requestBody: {
            required: true,
            content: {
              "application/json": { schema: { $ref: "#/components/schemas/PricePreviewRequest" } },
            },
          },
          responses: {
            "200": { description: "Before/after price preview & server-bound confirmationId" },
            "400": commonErrorResponses["400"],
            "403": commonErrorResponses["403"],
          },
        },
      },
      "/api/v1/products/prices/confirm": {
        post: {
          tags: ["Products & Categories"],
          security: [{ cookieAuth: [] }],
          summary:
            "Execute single-use confirmed transactional price update (Requires products:read & products:update_price)",
          parameters: [csrfHeaderParam, idempotencyHeaderParam],
          requestBody: {
            required: true,
            content: {
              "application/json": { schema: { $ref: "#/components/schemas/PriceConfirmRequest" } },
            },
          },
          responses: {
            "200": { description: "Prices updated atomically with post-write verification" },
            "403": commonErrorResponses["403"],
            "409": commonErrorResponses["409"],
            "410": commonErrorResponses["410"],
          },
        },
      },
      "/api/v1/inventory": {
        get: {
          tags: ["Inventory & Suppliers"],
          security: [{ cookieAuth: [] }],
          summary:
            "List inventory items using availableStock = quantityOnHand - reservedQuantity (Requires inventory:read)",
          parameters: paginationParams(
            ["quantityOnHand", "updatedAt", "sku", "productName"],
            [
              { name: "q", in: "query", schema: { type: "string" } },
              { name: "categorySlug", in: "query", schema: { type: "string" } },
              { name: "belowStock", in: "query", schema: { type: "integer" } },
              {
                name: "zeroOnly",
                in: "query",
                schema: { type: "string", enum: ["true", "false"] },
              },
            ],
          ),
          responses: {
            "200": { description: "Paginated inventory" },
            "403": commonErrorResponses["403"],
          },
        },
      },
      "/api/v1/inventory/low-stock": {
        get: {
          tags: ["Inventory & Suppliers"],
          security: [{ cookieAuth: [] }],
          summary: "List products below availableStock threshold (Requires inventory:read)",
          parameters: [
            { name: "threshold", in: "query", schema: { type: "integer", default: 10 } },
          ],
          responses: { "200": { description: "Low-stock products" } },
        },
      },
      "/api/v1/inventory/{productId}": {
        get: {
          tags: ["Inventory & Suppliers"],
          security: [{ cookieAuth: [] }],
          summary: "Get inventory for a single product (Requires inventory:read)",
          parameters: [uuidPathParam("productId", "Product UUID")],
          responses: {
            "200": { description: "Inventory item" },
            "404": commonErrorResponses["404"],
          },
        },
      },
      "/api/v1/inventory/replenishment/preview": {
        post: {
          tags: ["Inventory & Suppliers"],
          security: [{ cookieAuth: [] }],
          summary:
            "Calculate replenishment quantities & optional supplier groups without modifying DB (Requires inventory:read)",
          parameters: [csrfHeaderParam],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/ReplenishmentPreviewRequest" },
              },
            },
          },
          responses: {
            "200": { description: "Replenishment calculation preview" },
            "403": commonErrorResponses["403"],
          },
        },
      },
      "/api/v1/suppliers": {
        get: {
          tags: ["Inventory & Suppliers"],
          security: [{ cookieAuth: [] }],
          summary: "List suppliers (Requires suppliers:read)",
          parameters: paginationParams(["name", "code", "leadTimeDays", "createdAt"]),
          responses: {
            "200": { description: "Paginated suppliers" },
            "403": commonErrorResponses["403"],
          },
        },
      },
      "/api/v1/suppliers/{id}": {
        get: {
          tags: ["Inventory & Suppliers"],
          security: [{ cookieAuth: [] }],
          summary: "Get supplier detail (Requires suppliers:read)",
          parameters: [uuidPathParam("id", "Supplier UUID")],
          responses: {
            "200": { description: "Supplier detail" },
            "404": commonErrorResponses["404"],
          },
        },
      },
      "/api/v1/orders": {
        get: {
          tags: ["Orders & Payments"],
          security: [{ cookieAuth: [] }],
          summary: "List orders without leaking payment records (Requires orders:read)",
          parameters: paginationParams(
            ["placedAt", "totalInr", "orderNumber", "status"],
            [
              {
                name: "status",
                in: "query",
                schema: { type: "string", enum: [...ORDER_STATUS_VALUES] },
              },
              { name: "from", in: "query", schema: { type: "string" } },
              { name: "to", in: "query", schema: { type: "string" } },
            ],
          ),
          responses: {
            "200": { description: "Paginated orders" },
            "403": commonErrorResponses["403"],
          },
        },
      },
      "/api/v1/orders/{id}": {
        get: {
          tags: ["Orders & Payments"],
          security: [{ cookieAuth: [] }],
          summary: "Get order detail with historical order-item prices (Requires orders:read)",
          parameters: [uuidPathParam("id", "Order UUID")],
          responses: { "200": { description: "Order detail" }, "404": commonErrorResponses["404"] },
        },
      },
      "/api/v1/payments": {
        get: {
          tags: ["Orders & Payments"],
          security: [{ cookieAuth: [] }],
          summary: "List payments (Requires payments:read; blocked for VIEWER)",
          parameters: paginationParams(
            ["transactedAt", "amountInr", "paymentRef", "status"],
            [
              {
                name: "status",
                in: "query",
                schema: { type: "string", enum: [...PAYMENT_STATUS_VALUES] },
              },
              {
                name: "method",
                in: "query",
                schema: { type: "string", enum: [...PAYMENT_METHOD_VALUES] },
              },
              {
                name: "amountOperator",
                in: "query",
                schema: { type: "string", enum: [...AMOUNT_OPERATOR_VALUES] },
              },
              { name: "amountValue", in: "query", schema: { type: "number" } },
            ],
          ),
          responses: {
            "200": { description: "Paginated payments" },
            "403": commonErrorResponses["403"],
          },
        },
      },
      "/api/v1/payments/{id}": {
        get: {
          tags: ["Orders & Payments"],
          security: [{ cookieAuth: [] }],
          summary: "Get single payment record (Requires payments:read)",
          parameters: [uuidPathParam("id", "Payment UUID")],
          responses: {
            "200": { description: "Payment detail" },
            "403": commonErrorResponses["403"],
            "404": commonErrorResponses["404"],
          },
        },
      },
      "/api/v1/payments/analyze-failures": {
        post: {
          tags: ["Orders & Payments"],
          security: [{ cookieAuth: [] }],
          summary:
            "Analyze failed payments with full-dataset INR totals & failure-code breakdown (Requires payments:read)",
          parameters: [csrfHeaderParam],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/PaymentFailureAnalysisRequest" },
              },
            },
          },
          responses: {
            "200": { description: "Failure summary, breakdown, and paginated matches" },
            "403": commonErrorResponses["403"],
          },
        },
      },
      "/api/v1/sales/summary": {
        get: {
          tags: ["Sales"],
          security: [{ cookieAuth: [] }],
          summary: "Aggregate sales revenue summary in Asia/Kolkata (Requires sales:read)",
          parameters: [
            { name: "from", in: "query", schema: { type: "string" } },
            { name: "to", in: "query", schema: { type: "string" } },
            { name: "categorySlug", in: "query", schema: { type: "string" } },
          ],
          responses: { "200": { description: "Sales summary metrics" } },
        },
      },
      "/api/v1/sales/trends": {
        get: {
          tags: ["Sales"],
          security: [{ cookieAuth: [] }],
          summary: "Daily or monthly revenue trend points in Asia/Kolkata (Requires sales:read)",
          parameters: [
            {
              name: "granularity",
              in: "query",
              schema: { type: "string", enum: ["DAY", "MONTH"] },
            },
          ],
          responses: { "200": { description: "Sales trend series" } },
        },
      },
      "/api/v1/sales/top-products": {
        get: {
          tags: ["Sales"],
          security: [{ cookieAuth: [] }],
          summary: "Top-selling products ranked by net revenue DESC (Requires sales:read)",
          parameters: [
            { name: "limit", in: "query", schema: { type: "integer", default: 5, maximum: 25 } },
          ],
          responses: { "200": { description: "Top products list" } },
        },
      },
      "/api/v1/sales/compare": {
        post: {
          tags: ["Sales"],
          security: [{ cookieAuth: [] }],
          summary:
            "Compare Period A vs Period B revenue & Period B top products (Requires sales:read)",
          parameters: [csrfHeaderParam],
          requestBody: {
            required: true,
            content: {
              "application/json": { schema: { $ref: "#/components/schemas/SalesCompareRequest" } },
            },
          },
          responses: { "200": { description: "Period comparison metrics and delta" } },
        },
      },
      "/api/v1/purchase-orders": {
        get: {
          tags: ["Purchase Orders"],
          security: [{ cookieAuth: [] }],
          summary:
            "List PO drafts (Requires purchase_orders:create & suppliers:read; non-ADMIN scoped to own drafts)",
          parameters: paginationParams(
            ["createdAt", "poNumber", "status"],
            [
              {
                name: "status",
                in: "query",
                schema: { type: "string", enum: [...PURCHASE_ORDER_STATUS_VALUES] },
              },
            ],
          ),
          responses: {
            "200": { description: "Paginated PO drafts" },
            "403": commonErrorResponses["403"],
          },
        },
      },
      "/api/v1/purchase-orders/{id}": {
        get: {
          tags: ["Purchase Orders"],
          security: [{ cookieAuth: [] }],
          summary:
            "Get single PO draft with ownership check (Requires purchase_orders:create & suppliers:read)",
          parameters: [uuidPathParam("id", "Purchase Order UUID")],
          responses: {
            "200": { description: "PO draft detail" },
            "403": commonErrorResponses["403"],
            "404": commonErrorResponses["404"],
          },
        },
      },
      "/api/v1/purchase-orders/preview": {
        post: {
          tags: ["Purchase Orders"],
          security: [{ cookieAuth: [] }],
          summary:
            "Preview supplier-grouped DRAFT purchase orders & issue confirmationId (Requires purchase_orders:create, inventory:read, suppliers:read)",
          parameters: [csrfHeaderParam],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/PurchaseOrderPreviewRequest" },
              },
            },
          },
          responses: {
            "200": { description: "Proposed supplier-grouped drafts" },
            "403": commonErrorResponses["403"],
          },
        },
      },
      "/api/v1/purchase-orders/confirm": {
        post: {
          tags: ["Purchase Orders"],
          security: [{ cookieAuth: [] }],
          summary:
            "Create local DRAFT purchase orders transactionally from confirmationId (Requires purchase_orders:create, inventory:read, suppliers:read)",
          parameters: [csrfHeaderParam, idempotencyHeaderParam],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/PurchaseOrderConfirmRequest" },
              },
            },
          },
          responses: {
            "201": { description: "Purchase order drafts created & verified" },
            "200": { description: "Idempotent replay of already-created purchase orders" },
            "409": commonErrorResponses["409"],
            "410": commonErrorResponses["410"],
          },
        },
      },
      "/api/v1/reports": {
        get: {
          tags: ["Reports"],
          security: [{ cookieAuth: [] }],
          summary: "List owned reports (Requires reports:generate; ADMIN sees all)",
          parameters: paginationParams(
            ["createdAt", "title", "reportType", "rowCount"],
            [
              {
                name: "reportType",
                in: "query",
                schema: { type: "string", enum: [...REPORT_TYPE_VALUES] },
              },
            ],
          ),
          responses: { "200": { description: "Paginated report metadata" } },
        },
      },
      "/api/v1/reports/generate": {
        post: {
          tags: ["Reports"],
          security: [{ cookieAuth: [] }],
          summary:
            "Synchronously generate formula-neutralized CSV report (Requires reports:generate + source permission)",
          parameters: [csrfHeaderParam],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/ReportGenerateRequest" },
              },
            },
          },
          responses: {
            "201": { description: "Report generated and verified" },
            "403": commonErrorResponses["403"],
          },
        },
      },
      "/api/v1/reports/{id}": {
        get: {
          tags: ["Reports"],
          security: [{ cookieAuth: [] }],
          summary:
            "Get report metadata (Requires reports:generate + ownership + current source permission)",
          parameters: [uuidPathParam("id", "Report UUID")],
          responses: {
            "200": { description: "Report metadata" },
            "403": commonErrorResponses["403"],
            "404": commonErrorResponses["404"],
          },
        },
      },
      "/api/v1/reports/{id}/download": {
        get: {
          tags: ["Reports"],
          security: [{ cookieAuth: [] }],
          summary:
            "Download formula-neutralized CSV (Requires reports:export + ownership + current source permission)",
          parameters: [uuidPathParam("id", "Report UUID")],
          responses: {
            "200": {
              description: "UTF-8 CSV file stream",
              content: { "text/csv": { schema: { type: "string" } } },
            },
            "403": commonErrorResponses["403"],
            "404": commonErrorResponses["404"],
            "410": commonErrorResponses["410"],
          },
        },
      },
      "/api/v1/dashboard/summary": {
        get: {
          tags: ["Dashboard"],
          security: [{ cookieAuth: [] }],
          summary:
            "Role-aware business KPI summary omitting restricted modules (Requires authentication & products:read)",
          responses: {
            "200": { description: "Role-scoped dashboard metrics" },
            "401": commonErrorResponses["401"],
          },
        },
      },
      "/api/v1/intents": {
        post: {
          tags: ["Intents"],
          security: [{ cookieAuth: [] }],
          parameters: [csrfHeaderParam],
          summary:
            "Interpret natural-language business objective into a validated, permission-aware structured intent (Interpretation-only; never executes business mutations; requires workflows:create + CSRF)",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: toSchema(interpretIntentRequestSchema),
              },
            },
          },
          responses: {
            "200": {
              content: { "application/json": { schema: toSchema(interpretIntentResponseSchema) } },
              description:
                "Interpretation completed (READY_FOR_PLANNING, NEEDS_CLARIFICATION, UNSUPPORTED, or PERMISSION_DENIED). executionStarted is always false.",
            },
            "400": commonErrorResponses["400"],
            "401": commonErrorResponses["401"],
            "403": commonErrorResponses["403"],
            "429": { description: "Per-user AI rate limit or provider quota exceeded" },
            "422": { description: "Provider safety block" },
            "502": { description: "Invalid structured provider response" },
            "503": { description: "AI provider disabled (AI_DISABLED) or unavailable" },
            "504": { description: "AI provider request timed out" },
          },
        },
      },
      "/api/v1/workflows/{workflowId}/plan": {
        post: {
          tags: ["Workflows"],
          security: [{ cookieAuth: [] }],
          parameters: [
            csrfHeaderParam,
            {
              name: "workflowId",
              in: "path",
              required: true,
              schema: { type: "string", format: "uuid" },
              description: "UUID of the owned interpreted workflow in PLANNING state",
            },
          ],
          summary:
            "Deterministically plan and cost-optimize a validated workflow via Dijkstra state-space search (Planning-only; never executes business mutations; requires workflows:create + ownership + CSRF)",
          requestBody: {
            required: false,
            content: {
              "application/json": {
                schema: toSchema(planWorkflowRequestSchema),
              },
            },
          },
          responses: {
            "200": {
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    properties: { data: toSchema(planWorkflowResponseDataSchema) },
                  },
                },
              },
              description:
                "Validated workflow plan persisted with SHA-256 planHash and PENDING steps. autonomousExecutionBlockedByPhase is always true.",
            },
            "400": commonErrorResponses["400"],
            "401": commonErrorResponses["401"],
            "403": commonErrorResponses["403"],
            "404": { description: "Workflow not found" },
            "409": { description: "Invalid workflow state or concurrent planning conflict" },
            "422": { description: "No feasible plan, search limit reached, or invalid intent" },
          },
        },
      },
      "/api/v1/workflows/{workflowId}/execute": {
        post: {
          tags: ["Workflows"],
          security: [{ cookieAuth: [] }],
          parameters: [
            csrfHeaderParam,
            {
              name: "workflowId",
              in: "path",
              required: true,
              schema: { type: "string", format: "uuid" },
              description:
                "UUID of the owned planned workflow in VALIDATING or AWAITING_APPROVAL state",
            },
          ],
          summary:
            "Execute a validated workflow plan deterministically, pausing in AWAITING_APPROVAL before any approval-gated EXECUTE step and transitioning to VERIFYING when steps succeed (Requires workflows:create + ownership + CSRF)",
          requestBody: {
            required: false,
            content: {
              "application/json": {
                schema: toSchema(workflowExecuteRequestSchema),
              },
            },
          },
          responses: {
            "200": {
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    properties: { data: toSchema(workflowExecutionResultSchema) },
                  },
                },
              },
              description:
                "Workflow execution reached VERIFYING, PAUSED_FOR_APPROVAL (AWAITING_APPROVAL), FAILED, BLOCKED, or CANCELLED.",
            },
            "400": commonErrorResponses["400"],
            "401": commonErrorResponses["401"],
            "403": commonErrorResponses["403"],
            "404": { description: "Workflow not found" },
            "409": { description: "Concurrent claim conflict, version mismatch, or invalid state" },
            "422": { description: "Plan invalid, missing, or binding failure" },
            "504": { description: "Execution deadline exceeded" },
          },
        },
      },
      "/api/v1/workflows/{workflowId}/cancel": {
        post: {
          tags: ["Workflows"],
          security: [{ cookieAuth: [] }],
          parameters: [
            csrfHeaderParam,
            {
              name: "workflowId",
              in: "path",
              required: true,
              schema: { type: "string", format: "uuid" },
              description: "UUID of the owned executing workflow",
            },
          ],
          summary:
            "Request cooperative cancellation of an active workflow execution (Requires workflows:create + ownership + CSRF)",
          requestBody: {
            required: false,
            content: {
              "application/json": {
                schema: toSchema(workflowCancelRequestSchema),
              },
            },
          },
          responses: {
            "200": { description: "Cancellation requested" },
            "401": commonErrorResponses["401"],
            "403": commonErrorResponses["403"],
            "404": { description: "Workflow not found" },
            "409": { description: "No active execution to cancel" },
          },
        },
      },
      "/api/v1/workflows/{workflowId}/approvals": {
        get: {
          tags: ["Workflows"],
          security: [{ cookieAuth: [] }],
          parameters: [
            {
              name: "workflowId",
              in: "path",
              required: true,
              schema: { type: "string", format: "uuid" },
            },
          ],
          summary: "List approval requests for an owned workflow",
          responses: {
            "200": { description: "List of WorkflowApproval records" },
            "401": commonErrorResponses["401"],
            "403": commonErrorResponses["403"],
            "404": commonErrorResponses["404"],
          },
        },
      },
      "/api/v1/workflows/{workflowId}/approvals/{approvalId}": {
        get: {
          tags: ["Workflows"],
          security: [{ cookieAuth: [] }],
          parameters: [
            {
              name: "workflowId",
              in: "path",
              required: true,
              schema: { type: "string", format: "uuid" },
            },
            {
              name: "approvalId",
              in: "path",
              required: true,
              schema: { type: "string", format: "uuid" },
            },
          ],
          summary: "Get a specific WorkflowApproval record",
          responses: {
            "200": { description: "WorkflowApproval detail" },
            "401": commonErrorResponses["401"],
            "403": commonErrorResponses["403"],
            "404": commonErrorResponses["404"],
          },
        },
      },
      "/api/v1/workflows/{workflowId}/approve": {
        post: {
          tags: ["Workflows"],
          security: [{ cookieAuth: [] }],
          parameters: [
            csrfHeaderParam,
            {
              name: "workflowId",
              in: "path",
              required: true,
              schema: { type: "string", format: "uuid" },
            },
          ],
          summary:
            "Approve a pending consequential workflow step with expectedDecisionVersion, expectedPayloadHash, and expectedSnapshotHash, then resume original execution atomically (Requires workflows:create + action permissions + CSRF)",
          requestBody: {
            required: true,
            content: { "application/json": { schema: toSchema(approveWorkflowRequestSchema) } },
          },
          responses: {
            "200": {
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    properties: { data: toSchema(approvalDecisionResponseSchema) },
                  },
                },
              },
              description: "Approval granted and optional continuation completed into VERIFYING",
            },
            "401": commonErrorResponses["401"],
            "403": commonErrorResponses["403"],
            "404": commonErrorResponses["404"],
            "409": {
              description: "Version conflict, payload/snapshot mismatch, or already consumed",
            },
            "410": { description: "Approval or bound confirmation expired" },
          },
        },
      },
      "/api/v1/workflows/{workflowId}/reject": {
        post: {
          tags: ["Workflows"],
          security: [{ cookieAuth: [] }],
          parameters: [
            csrfHeaderParam,
            {
              name: "workflowId",
              in: "path",
              required: true,
              schema: { type: "string", format: "uuid" },
            },
          ],
          summary:
            "Reject a pending workflow approval and cancel remaining consequential execution",
          requestBody: {
            required: true,
            content: { "application/json": { schema: toSchema(rejectWorkflowRequestSchema) } },
          },
          responses: {
            "200": { description: "Approval rejected and workflow cancelled" },
            "401": commonErrorResponses["401"],
            "403": commonErrorResponses["403"],
            "409": { description: "Version conflict or non-pending approval" },
          },
        },
      },
      "/api/v1/workflows/{workflowId}/clarifications": {
        get: {
          tags: ["Workflows"],
          security: [{ cookieAuth: [] }],
          parameters: [
            {
              name: "workflowId",
              in: "path",
              required: true,
              schema: { type: "string", format: "uuid" },
            },
          ],
          summary: "List persisted clarification contexts for an owned workflow",
          responses: {
            "200": { description: "List of WorkflowClarification contexts" },
            "401": commonErrorResponses["401"],
            "403": commonErrorResponses["403"],
            "404": commonErrorResponses["404"],
          },
        },
      },
      "/api/v1/workflows/{workflowId}/clarify": {
        post: {
          tags: ["Workflows"],
          security: [{ cookieAuth: [] }],
          parameters: [
            csrfHeaderParam,
            {
              name: "workflowId",
              in: "path",
              required: true,
              schema: { type: "string", format: "uuid" },
            },
          ],
          summary:
            "Submit structured clarification answers with expectedRevision, merge deterministically preserving reference clock, and replan when resolved",
          requestBody: {
            required: true,
            content: { "application/json": { schema: toSchema(submitClarificationRequestSchema) } },
          },
          responses: {
            "200": {
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    properties: { data: toSchema(submitClarificationResponseSchema) },
                  },
                },
              },
              description: "Clarification updated (PARTIALLY_ANSWERED or RESOLVED + planned)",
            },
            "400": commonErrorResponses["400"],
            "401": commonErrorResponses["401"],
            "403": commonErrorResponses["403"],
            "404": commonErrorResponses["404"],
            "409": { description: "Clarification revision conflict or already resolved" },
          },
        },
      },
      "/api/v1/workflows/{workflowId}/recovery": {
        get: {
          tags: ["Workflows"],
          security: [{ cookieAuth: [] }],
          parameters: [
            {
              name: "workflowId",
              in: "path",
              required: true,
              schema: { type: "string", format: "uuid" },
            },
          ],
          summary:
            "Inspect persisted failure recovery attempts, reconciliation status, and retry eligibility",
          responses: {
            "200": {
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    properties: { data: toSchema(workflowRecoveryResponseDtoSchema) },
                  },
                },
              },
              description: "Recovery attempts and decision state",
            },
            "401": commonErrorResponses["401"],
            "403": commonErrorResponses["403"],
            "404": commonErrorResponses["404"],
          },
        },
      },
      "/api/v1/workflows/{workflowId}/recover": {
        post: {
          tags: ["Workflows"],
          security: [{ cookieAuth: [] }],
          parameters: [
            csrfHeaderParam,
            {
              name: "workflowId",
              in: "path",
              required: true,
              schema: { type: "string", format: "uuid" },
            },
          ],
          summary:
            "Evaluate failure classification, reconcile unknown outcomes, and execute bounded safe checkpoint continuation",
          requestBody: {
            required: false,
            content: { "application/json": { schema: toSchema(recoverWorkflowRequestSchema) } },
          },
          responses: {
            "200": {
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    properties: { data: toSchema(workflowRecoveryResponseDtoSchema) },
                  },
                },
              },
              description:
                "Recovery decision, reconciliation result, and optional continued execution",
            },
            "400": commonErrorResponses["400"],
            "401": commonErrorResponses["401"],
            "403": commonErrorResponses["403"],
            "404": commonErrorResponses["404"],
            "409": { description: "Recovery claim conflict or invalid state" },
          },
        },
      },
      "/api/v1/workflows/{workflowId}/verification": {
        get: {
          tags: ["Workflows"],
          security: [{ cookieAuth: [] }],
          parameters: [
            {
              name: "workflowId",
              in: "path",
              required: true,
              schema: { type: "string", format: "uuid" },
            },
          ],
          summary: "Inspect latest independent state verification run and per-step checks",
          responses: {
            "200": {
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    properties: { data: toSchema(workflowVerificationRunDtoSchema) },
                  },
                },
              },
              description: "Latest verification run",
            },
            "401": commonErrorResponses["401"],
            "403": commonErrorResponses["403"],
            "404": commonErrorResponses["404"],
          },
        },
      },
      "/api/v1/workflows/{workflowId}/verify": {
        post: {
          tags: ["Workflows"],
          security: [{ cookieAuth: [] }],
          parameters: [
            csrfHeaderParam,
            {
              name: "workflowId",
              in: "path",
              required: true,
              schema: { type: "string", format: "uuid" },
            },
          ],
          summary:
            "Run independent PostgreSQL/artifact state verification and transition workflow to COMPLETED only when all mandatory goals verify",
          requestBody: {
            required: false,
            content: { "application/json": { schema: toSchema(verifyWorkflowRequestSchema) } },
          },
          responses: {
            "200": {
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    properties: { data: toSchema(workflowVerificationRunDtoSchema) },
                  },
                },
              },
              description: "Verification run result and final workflow status",
            },
            "400": commonErrorResponses["400"],
            "401": commonErrorResponses["401"],
            "403": commonErrorResponses["403"],
            "404": commonErrorResponses["404"],
            "409": { description: "Verification claim conflict or cancelled workflow" },
          },
        },
      },
    },
  };
}
