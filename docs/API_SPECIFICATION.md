# IntentFlow — REST & SSE API Specification (`API_SPECIFICATION.md`)

**Owner**: Versioned HTTP (`/api/v1`) and SSE Contracts, Validation, Auth/CSRF, Pagination, and Error Envelopes  
**Status**: System Probes (`Phase 01`), Authentication (`Phase 03`), Business REST APIs & OpenAPI (`Phase 04`) Implemented; Intent & Workflow Endpoints `Planned` (`Phases 06–14`)

---

## 1. API Conventions

- **Base Prefix**: `/api/v1` (except `/health` and `/ready` at root).
- **Content-Type**: `application/json; charset=utf-8` (except CSV downloads `text/csv; charset=utf-8` and SSE `text/event-stream`).
- **Request Correlation**: Accepts `X-Correlation-Id` or generates a UUID v4; echoed in every response header (`X-Correlation-Id`) and error body.
- **Authentication**: `HttpOnly`, `SameSite=Lax` cookie (`intentflow_token`) carrying `jose` `HS256` JWT (`sub`, `sid`, `jti`, `sv`, `iss`, `aud`, `iat`, `exp`) backed by PostgreSQL `AuthSession` checks.
- **CSRF Protection**: State-changing endpoints (`POST`, `PUT`, `PATCH`, `DELETE`) verify `Origin`/`Referer` allowlist plus `X-CSRF-Token` (`v1.<nonce>.<scopeId>.<expiresAtMs>.<hmac>`) matching the `HttpOnly` `intentflow_csrf` cookie nonce and current scope (`"preauth"` or `sessionId`).
- **Idempotency**: Mutation & intent creation endpoints support `Idempotency-Key` header (UUID/string max 128 chars).

### Standard Success Envelope

```json
{
  "ok": true,
  "correlationId": "c8b2c4e0-...",
  "data": { },
  "meta": {
    "page": 1,
    "pageSize": 20,
    "total": 100,
    "totalPages": 5
  }
}
```

### Standard Error Envelope

```json
{
  "ok": false,
  "correlationId": "c8b2c4e0-...",
  "error": {
    "code": "PERMISSION_DENIED",
    "message": "Role VIEWER lacks permission products:update_price.",
    "details": {
      "requiredPermissions": ["products:update_price"]
    }
  }
}
```

---

## 2. Endpoint Inventory

### 2.1 System Probes (Implemented in Phase 01)
| Method & Path | Auth | Purpose |
|---|---|---|
| `GET /health` *(and `/api/v1/health`)* | Public | Liveness check (`200 OK`, returns `{ ok: true, correlationId, data: { service: "intentflow-api", status: "ok", version, timestamp } }`, independent of DB). |
| `GET /ready` *(and `/api/v1/ready`)* | Public | Readiness check (`200 OK` with `{ ok: true, correlationId, data: { status: "ready", checks: { database: "connected" } } }` on `SELECT 1`; `503` with `{ ok: false, correlationId, data: { status: "not_ready", checks: { database: "unavailable" } }, error: { code: "DATABASE_UNAVAILABLE", message } }` if unavailable). |

### 2.2 Authentication (`/api/v1/auth` — Implemented in Phase 03)
| Method & Path | Auth | Permission | Description |
|---|---|---|---|
| `GET /api/v1/auth/csrf` | Public / Optional Session | — | Sets `intentflow_csrf` `HttpOnly` nonce cookie and returns signed scope-bound `csrfToken` (`Cache-Control: no-store`). |
| `POST /api/v1/auth/login` | Public (Rate-limited + CSRF) | — | Validates `{ email, password }`, creates PostgreSQL `AuthSession`, sets `intentflow_token` `HttpOnly` JWT cookie + rotated CSRF cookie, returns `{ user }`. |
| `GET /api/v1/auth/me` | Authenticated | — | Validates JWT + unrevoked/unexpired DB `AuthSession` + active user, returns `{ user }` with DB-backed role & permissions (`Cache-Control: no-store`). |
| `POST /api/v1/auth/logout` | Optional Session + CSRF | — | Marks `AuthSession.revokedAt` in PostgreSQL, clears `intentflow_token` & `intentflow_csrf` cookies, returns `{ loggedOut: true }`. |

### 2.3 Business Modules (`/api/v1/...` — Implemented in Phase 04)
All paginated list endpoints enforce `page >= 1`, `limit 1..100` (default `20`), allowlisted `sortBy`/`sortOrder`, and `Asia/Kolkata` date boundaries. Direct unconfirmed write routes (`/products/bulk-price`, `PATCH /inventory/:productId`) are intentionally not exposed publicly; confirmed writes require `POST .../preview` -> `POST .../confirm` with valid CSRF + single-use `OperationConfirmation`.

| Method & Path | Permission | Description |
|---|---|---|
| `GET /api/v1/categories`, `GET /api/v1/categories/:id` | `products:read` | Paginated category listing and detail. |
| `GET /api/v1/products`, `GET /api/v1/products/:id` | `products:read` | Filterable products (`q`, `categoryId`, `categorySlug`, `supplierId`*, `isPremium`, `isActive`, `minPrice`, `maxPrice`). *(`supplierId` & supplier object require `suppliers:read`)*. |
| `GET /api/v1/products/compare` | `products:read` | Compares 2–10 product UUIDs (`?ids=...`) with price spread summary. |
| `POST /api/v1/products/prices/preview` | `products:read`, `products:update_price` (+CSRF) | Computes exact `HALF_UP` before/after price changes & issues `confirmationId` without mutating DB. |
| `POST /api/v1/products/prices/confirm` | `products:read`, `products:update_price` (+CSRF, optional `Idempotency-Key`) | Atomically applies confirmed price changes with optimistic version checks & independent post-write verification. |
| `GET /api/v1/inventory`, `GET /api/v1/inventory/:productId` | `inventory:read` | Stock listing (`availableStock = quantityOnHand - reservedQuantity`), filters (`stockStatus`, `zeroOnly`, `belowStock`, `minQuantity`, `maxQuantity`). *(Supplier omitted without `suppliers:read`)*. |
| `GET /api/v1/inventory/low-stock` | `inventory:read` | Products where `availableStock < threshold` (default `10`). |
| `POST /api/v1/inventory/replenishment/preview` | `inventory:read` (+CSRF) | Calculates `max(0, targetStock - availableStock)`, total units, and supplier groups without modifying DB. *(Procurement unit cost reported unavailable rather than substituting retail price)*. |
| `GET /api/v1/suppliers`, `GET /api/v1/suppliers/:id` | `suppliers:read` | Supplier directory & active product counts. |
| `GET /api/v1/orders`, `GET /api/v1/orders/:id` | `orders:read` | Order listing/detail with historical line prices; omits payment records & customer contact email. |
| `GET /api/v1/payments`, `GET /api/v1/payments/:id` | `payments:read` | Payment listing/detail supporting `amountOperator` (`GT`/`GTE`/`LT`/`LTE`/`EQ`), `method`, `status`, `failureCode`. *(Blocked `403` for `VIEWER`)*. |
| `POST /api/v1/payments/analyze-failures` | `payments:read` (+CSRF) | Full-dataset failed-payment summary (`totalFailedPayments`, `totalFailedAmountInr`), per-`failureCode` breakdown, and paginated rows. |
| `GET /api/v1/sales/summary` | `sales:read` | Revenue totals (`Order.status IN ('CONFIRMED','FULFILLED')` with `SUCCEEDED` payment) in `Asia/Kolkata`. |
| `GET /api/v1/sales/trends` | `sales:read` | `DAY` or `MONTH` revenue time-series buckets (`Asia/Kolkata`). |
| `GET /api/v1/sales/top-products` | `sales:read` | Top 1–25 products ranked by net revenue DESC, units DESC, SKU ASC. |
| `POST /api/v1/sales/compare` | `sales:read` (+CSRF) | Compares `periodA` vs `periodB` revenues, differences (`percentageChange: null` if base is `0`), and `periodB` top products. |
| `GET /api/v1/purchase-orders`, `GET /api/v1/purchase-orders/:id` | `purchase_orders:create`, `suppliers:read` | Lists/inspects `DRAFT` POs (`MANAGER` scoped to own drafts; `ADMIN` sees all). |
| `POST /api/v1/purchase-orders/preview` | `purchase_orders:create`, `inventory:read`, `suppliers:read` (+CSRF) | Previews supplier-grouped `DRAFT` POs & issues `confirmationId`. |
| `POST /api/v1/purchase-orders/confirm` | `purchase_orders:create`, `inventory:read`, `suppliers:read` (+CSRF, optional `Idempotency-Key`) | Atomically creates local `DRAFT` POs & items after stale-stock/supplier checks; inventory unchanged. |
| `GET /api/v1/reports`, `GET /api/v1/reports/:id` | `reports:generate` (+ source perm) | Lists/reads report metadata scoped to owner (or `ADMIN`). |
| `POST /api/v1/reports/generate` | `reports:generate` + source perm (+CSRF) | Synchronously builds sanitized CSV (`FAILED_PAYMENTS`, `INVENTORY_REPLENISHMENT`, `SALES_SUMMARY`) in PostgreSQL `content_bytes` with SHA-256 verification. |
| `GET /api/v1/reports/:id/download` | `reports:export` + owner/ADMIN + current source perm | Streams formula-neutralized CSV (`Content-Disposition: attachment`, `X-Content-Type-Options: nosniff`). |
| `GET /api/v1/dashboard/summary` | `products:read` (role-aware) | Parallel KPI summary returning `null` for restricted modules (e.g., payments/suppliers omitted for `VIEWER`). |
| `GET /api-docs`, `GET /api-docs/openapi.json` | Public (dev/test only) | Interactive Swagger UI and OpenAPI 3.0.3 JSON spec for implemented routes. |

### 2.4 Intent & Workflows (`/api/v1/intents`, `/api/v1/workflows`)

| Method & Path | Permission | Ownership | Description |
|---|---|---|---|
| `POST /api/v1/intents` | `workflows:create` | Creates owned workflow | Body: `{ objective: string, context?: object, simulateFailure?: "REPORT_TRANSIENT" }`. Interprets intent, plans, validates RBAC, and either pauses (`AWAITING_CLARIFICATION` / `AWAITING_APPROVAL`), blocks (`BLOCKED`), or executes to verified completion. (`simulateFailure` rejected unless `ENABLE_FAILURE_INJECTION=true`). |
| `GET /api/v1/workflows` | `workflows:read_own` or `workflows:read_all` | Scoped to `userId` unless `ADMIN` (`workflows:read_all`) | Paginated workflow execution history filtered by `status`, `intentType`, `from`, `to`. |
| `GET /api/v1/workflows/:id` | `workflows:read_own` or `workflows:read_all` | Owner or `ADMIN` | Full workflow state, interpreted goal, plan graph, step checkpoints, pending/past approvals, verification evidence, and result descriptors. |
| `POST /api/v1/workflows/:id/clarify` | `workflows:create` | Owner only | Body: `{ answers: Record<string, unknown> }`. Validates clarification inputs, updates goal parameters, and resumes planning/execution. |
| `POST /api/v1/workflows/:id/approve` | `workflows:create` (+ action perms) | Owner only | Body: `{ approvalId: string, comment?: string }`. Verifies non-expired `PENDING` approval, re-checks RBAC and `snapshotHash`, atomically marks `CONSUMED`, and executes remaining steps. |
| `POST /api/v1/workflows/:id/reject` | `workflows:create` | Owner only | Body: `{ approvalId: string, reason?: string }`. Marks approval `REJECTED`, transitions workflow to `CANCELLED`, records audit event. |
| `POST /api/v1/workflows/:id/cancel` | `workflows:create` | Owner only | Safely cancels workflow in cancellable states (`CREATED`, `AWAITING_CLARIFICATION`, `AWAITING_APPROVAL`, `PLANNING`, or boundary between steps). |
| `GET /api/v1/workflows/:id/events` | `workflows:read_own` or `workflows:read_all` | Owner or `ADMIN` | SSE endpoint streaming real-time workflow lifecycle and step checkpoint events. |

### 2.5 Reports & Audit (`/api/v1/reports`, `/api/v1/audit-logs`)

| Method & Path | Permission | Ownership | Description |
|---|---|---|---|
| `GET /api/v1/reports` | `reports:generate` | Owner or `ADMIN` | List generated reports. |
| `POST /api/v1/reports/generate` | `reports:generate` | Owner | Manual report trigger using same Layer 7 report builder (respects underlying data permissions, e.g., `VIEWER` cannot generate `FAILED_PAYMENTS`). |
| `GET /api/v1/reports/:id/download` | `reports:export` | Owner or `ADMIN` | Streams sanitized CSV with `Content-Disposition: attachment; filename="..."` and `X-Content-Type-Options: nosniff`. |
| `GET /api/v1/audit-logs` | `audit:read_all` | `ADMIN` (or `?workflowId=` for own workflow if desired; global `/audit-logs` strictly `ADMIN`) | Paginated audit trail filtered by `workflowId`, `userId`, `eventType`, `outcome`, `from`, `to`. |

---

## 3. SSE Event Format & Reconnect Behavior

Endpoint: `GET /api/v1/workflows/:id/events`

- Validates auth cookie + ownership **before** upgrading response to `text/event-stream`.
- Sends initial snapshot event (`workflow.snapshot`) upon connect so clients never miss events emitted between `POST /api/v1/intents` and opening `EventSource`.
- Each event carries monotonic `id` (`stepIndex` or audit sequence) so `Last-Event-ID` reconnects replay missed state safely.
- Heartbeat comment `: keepalive\n\n` every `15s`; closes cleanly when workflow reaches a terminal state (`COMPLETED`, `FAILED`, `BLOCKED`, `CANCELLED`).

Event types:
- `workflow.state_changed`: `{ workflowId, fromStatus, toStatus, timestamp }`
- `step.started` / `step.succeeded` / `step.retrying` / `step.failed`: `{ workflowId, stepIndex, actionId, status, attemptCount, durationMs }`
- `workflow.clarification_required`: `{ workflowId, prompt, missingParameters }`
- `workflow.approval_required`: `{ workflowId, approvalId, preview, expiresAt }`
- `workflow.verified`: `{ workflowId, verificationStatus, evidence }`
- `workflow.terminal`: `{ workflowId, status, resultDescriptors }`

---

## 4. Pagination, Filtering, Sorting & Key Schemas

### 4.1 List Query Contract
All paginated `GET` endpoints accept:
- `page` (integer `>= 1`, default `1`)
- `pageSize` (integer `1..100`, default `20`)
- `sortBy` (allowlisted column per resource, e.g., `createdAt`, `priceInr`, `transactedAt`, `quantityOnHand`)
- `sortOrder` (`asc | desc`, default `desc`)
- Resource-specific Zod-validated filter params (`q`, `status`, `from`, `to` ISO-8601 dates interpreted in `Asia/Kolkata`, `minAmount`, `maxAmount`).

### 4.2 Representative Request / Response Contracts

- **`POST /api/v1/auth/login`**
  - Request: `{ "email": "admin@intentflow.demo", "password": "..." }`
  - Response (`200`): `{ "ok": true, "correlationId": "...", "data": { "user": { "id": "uuid", "email": "...", "name": "...", "role": "ADMIN", "permissions": ["products:read", "..."] } } }` *(sets `intentflow_token` HttpOnly cookie + `intentflow_csrf` cookie)*.
- **`POST /api/v1/intents`** (`workflows:create`, CSRF + optional `Idempotency-Key`)
  - Request: `{ "objective": "Find failed payments above 5000...", "context": { "timezone": "Asia/Kolkata" }, "simulateFailure": "REPORT_TRANSIENT" }`
  - Response (`201 Created` or `200 OK` on idempotent replay): `{ "ok": true, "correlationId": "...", "data": { "workflowId": "uuid", "status": "PLANNING | AWAITING_CLARIFICATION | AWAITING_APPROVAL | BLOCKED | EXECUTING | COMPLETED", "interpretedGoal": { ... }, "plan": { "totalCost": 7, "steps": [...] }, "approval": null, "clarification": null, "resultDescriptors": [...] } }`
- **`POST /api/v1/workflows/:id/clarify`** (`workflows:create`, owner only, CSRF)
  - Request: `{ "answers": { "productId": "uuid", "percentageChange": 15 } }`
  - Response (`200 OK`): Updated workflow transitioning from `AWAITING_CLARIFICATION` → `PLANNING` / `AWAITING_APPROVAL`.
- **`POST /api/v1/workflows/:id/approve`** (`workflows:create`, owner only, CSRF)
  - Request: `{ "approvalId": "uuid", "comment": "Verified before/after prices" }`
  - Response (`200 OK`): `{ "ok": true, "data": { "workflowId": "uuid", "status": "EXECUTING | COMPLETED", "verificationStatus": "PASSED" } }` (or `409 CONFLICT_STALE_STATE` / `410 APPROVAL_EXPIRED`).
- **`PATCH /api/v1/products/bulk-price`** (`products:update_price`, CSRF + `Idempotency-Key`)
  - Request: `{ "productIds": ["uuid"], "percentageChange": 10, "mode": "PREVIEW | COMMIT", "approvalToken": "optional-preview-hash" }`
  - Response (`200 OK`): Preview diff or verified committed update through the same Policy + Transaction + Verification + Audit pipeline.

---

## 5. Error Codes, Status Codes & Rate Limits

Standard HTTP status codes used across `/api/v1`: `200 OK`, `201 Created`, `202 Accepted`, `400 Bad Request`, `401 Unauthorized`, `403 Forbidden`, `404 Not Found`, `409 Conflict`, `410 Gone`, `429 Too Many Requests`, `500 Internal Server Error`, `503 Service Unavailable`.

| Error Code | HTTP | Meaning |
|---|---|---|
| `VALIDATION_ERROR` | `400` | Zod input validation failed |
| `UNAUTHENTICATED` | `401` | Missing, invalid, or expired JWT cookie |
| `CSRF_INVALID` | `403` | Missing or mismatched `X-CSRF-Token` |
| `PERMISSION_DENIED` | `403` | Role lacks required permission or resource ownership |
| `NOT_FOUND` | `404` | Entity or workflow does not exist |
| `CONFLICT_STALE_STATE` | `409` | Optimistic lock / `snapshotHash` mismatch or approval already consumed |
| `APPROVAL_EXPIRED` | `410` | Approval window expired before confirmation |
| `RATE_LIMIT_EXCEEDED` | `429` | Too many requests |
| `AI_PROVIDER_UNAVAILABLE` | `503` | Gemini timeout or upstream error (Conventional Mode unaffected) |

Rate limits (configurable via env):
- Auth login: `10 requests / 15 min / IP`
- Intent submission: `30 requests / 5 min / user`
- General API: `300 requests / 5 min / IP`
