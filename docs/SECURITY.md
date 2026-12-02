# IntentFlow — Security Architecture & Threat Model (`SECURITY.md`)

**Owner**: RBAC Permission Matrix, Trust Boundaries, Threat Mitigations, and Known Security Limitations  
**Status**: Auth, PostgreSQL `AuthSession` Revocation, Signed CSRF, RBAC `PermissionEngine`, Scoped `OperationConfirmation`, Data-Minimized Business APIs, & CSV Security Implemented & Verified (`Phases 03–04`); Action Registry, Workflow Approval Engine, & Audit Trail Remain `PLANNED` (`Phases 06–12`)

---

## 1. Security Philosophy

IntentFlow treats **all user prompts, Gemini LLM outputs, client parameters, and retrieved database text** as potentially untrusted input. The AI model is strictly a natural-language parser; **it never holds authorization authority**, never generates SQL or JavaScript, and never invokes arbitrary endpoints.

---

## 2. Role & Permission Matrix (`ADMIN`, `MANAGER`, `VIEWER`)

| Permission Code | Description | `ADMIN` | `MANAGER` | `VIEWER` |
|---|---|---|---|---|
| `products:read` | View products & categories | Yes | Yes | Yes |
| `products:update_price` | Bulk or individual product price updates | Yes | No | No |
| `inventory:read` | View inventory levels & reorder status | Yes | Yes | Yes |
| `inventory:write` | Modify inventory quantities/thresholds | Yes | Yes | No |
| `suppliers:read` | View supplier directory & lead times | Yes | Yes | No |
| `orders:read` | View orders & order items | Yes | Yes | Yes *(non-sensitive summary)* |
| `payments:read` | View payment transactions & failure details | Yes | Yes | No |
| `purchase_orders:create` | Create local draft purchase orders | Yes | Yes | No |
| `sales:read` | View aggregate sales analytics & rankings | Yes | Yes | Yes |
| `reports:generate` | Trigger report generation over permitted data | Yes | Yes | Yes *(only over permitted modules)* |
| `reports:export` | Download owned/permitted CSV reports | Yes | Yes | Yes *(own permitted reports)* |
| `workflows:create` | Submit intents, clarify, approve/reject, cancel | Yes | Yes | Yes *(read-only workflows)* |
| `workflows:read_own` | View own workflow executions & events | Yes | Yes | Yes |
| `workflows:read_all` | View all users' workflows across system | Yes | No | No |
| `audit:read_all` | View global audit logs | Yes | No | No |
| `users:manage` | Manage user accounts and role assignments | Yes | No | No |

*Least-Privilege Data Scoping*: `reports:generate` never elevates access to underlying restricted tables—a `VIEWER` requesting a `FAILED_PAYMENTS` report is blocked at both planning and service layers because they lack `payments:read`.

---

## 3. Diagram 12 — Trust Boundary Diagram

```mermaid
flowchart LR
  subgraph TB1["Trust Boundary 1: Untrusted Browser / Client"]
    BROWSER["React SPA + User Input + Cookies/CSRF"]
  end

  subgraph TB2["Trust Boundary 2: Verified Server API & Auth Perimeter"]
    MW["Helmet + CORS Allowlist + Rate Limit + JWT Cookie + CSRF Check"]
    ZOD_IN["Strict Zod Request & AI Output Schemas"]
  end

  subgraph TB3["Trust Boundary 3: Deterministic Policy & Execution Core"]
    PERM["Permission Engine (DB-Backed Role + Ownership)"]
    APPR["Approval Engine (Hash-Bound Previews)"]
    REG["Allowlisted Action Registry (14 Actions)"]
    SVC["Layer 7 Business Services (Prisma Parameterized Queries)"]
  end

  subgraph TB4["Trust Boundary 4: External Untrusted AI Provider"]
    GEMINI["Google Gemini API (Server-Side Key, Minimal Context)"]
  end

  subgraph TB5["Trust Boundary 5: Persistence Boundary"]
    PG[("PostgreSQL (Transactions + Append-Only AuditLog)")]
  end

  BROWSER -->|"HTTPS"| MW
  MW --> ZOD_IN
  ZOD_IN -->|"Minimal Prompt Only"| GEMINI
  GEMINI -->|"Untrusted JSON"| ZOD_IN
  ZOD_IN --> PERM
  PERM --> APPR
  APPR --> REG
  REG --> SVC
  SVC --> PG
```

---

## 4. Diagram 8 — Permission Validation Flowchart

```mermaid
flowchart TD
  REQ["Incoming Request / Workflow Step"] --> AUTH{"Valid HttpOnly JWT & Active User?"}
  AUTH -->|No| E401["401 UNAUTHENTICATED"]
  AUTH -->|Yes| CSRF{"State-changing HTTP with valid CSRF?"}
  CSRF -->|No| E403C["403 CSRF_INVALID"]
  CSRF -->|Yes| OWN{"Resource owned by user OR ADMIN?"}
  OWN -->|No| DENY_LOG["Record DENIED AuditLog -> 403 PERMISSION_DENIED"]
  OWN -->|Yes| PERM_CHK{"User role holds ALL requiredPermissions?"}
  PERM_CHK -->|No| BLOCK["Block Action / Workflow BLOCKED + DENIED AuditLog"]
  PERM_CHK -->|Yes| APPR_CHK{"Action requires human approval?"}
  APPR_CHK -->|No| ALLOW["Allow Execution"]
  APPR_CHK -->|Yes| APPR_VAL{"Valid non-expired CONSUMABLE approval matching snapshotHash?"}
  APPR_VAL -->|No| GATE["Pause AWAITING_APPROVAL or 409 CONFLICT"]
  APPR_VAL -->|Yes| ALLOW
```

---

## 5. Threat Model & Defenses

| Threat | Defense Mechanism in IntentFlow |
|---|---|
| **Prompt Injection** | User input and DB strings never modify system prompts or trigger arbitrary tools; Gemini outputs only fixed JSON fields validated by Zod; only 14 static allowlisted actions exist. |
| **Unauthorized Action Execution / Privilege Escalation** | Planner rejects any path containing an action whose `requiredPermissions` the authenticated user lacks; Execution Engine re-validates permissions immediately before every step. |
| **SQL Injection** | 100% parameterized Prisma ORM queries; zero raw SQL string concatenation; no AI-generated SQL. |
| **Cross-Site Scripting (XSS)** | React default escaping; result rendering uses allowlisted typed React components—never `dangerouslySetInnerHTML` or AI-generated HTML/JS; strict Helmet CSP. |
| **Cross-Site Request Forgery (CSRF)** | Origin/Referer/Sec-Fetch-Site validation + `HttpOnly` nonce cookie (`intentflow_csrf`) verified against HMAC-signed scope-bound `X-CSRF-Token` header (`preauth` vs `sessionId`). |
| **Broken Access Control / IDOR** | Ownership checks enforced on both HTTP routes and Layer 7 services (`workflows` / `reports` / `purchase_orders` scoped to `ownerUserId`/`createdByUserId` unless `ADMIN` `workflows:read_all`), plus current source-data permission re-checks on report downloads and supplier/payment field omission when unauthorized. |
| **JWT Misuse & Credential Leakage** | `HttpOnly` cookies (never `localStorage`), short expiration, `bcrypt` (`>= 10` rounds), no secrets in `VITE_*`, no `.env` committed. |
| **Mass Assignment** | Strict Zod schemas (`.strict()` / explicit field pickers) on all DTOs and Prisma writes. |
| **Duplicate Mutations & Stale Confirmations / Approvals** | Phase 04 `OperationConfirmation` binds manual price & PO writes to `(userId, sessionId, payloadHash, snapshotHash, expiresAt)`, enforces single-use atomic consumption + `Idempotency-Key` deduplication (`409` on conflict), and rolls back entire batches on stale `version`. Full `WorkflowApproval` engine scheduled for Phase 10. |
| **Workflow Replay Attacks** | Terminal workflows and `CONSUMED` approvals cannot re-execute mutations; SSE events check ownership before stream creation. |
| **CSV Formula Injection** | Cells starting with `=`, `+`, `-`, `@`, `\t`, or `\r` are prefixed with `'` before CSV serialization; downloads set `Content-Disposition: attachment` and `X-Content-Type-Options: nosniff`. |
| **Sensitive Info in Logs & Wholesale AI Data Leakage** | Redacted structured logger; `AuditLog` omits passwords/tokens/cookies; Gemini receives only user prompt and category/schema descriptors—never customer/payment tables. |
| **Failure-Injection Abuse** | `simulateFailure` rejected unless `ENABLE_FAILURE_INJECTION=true` (disabled in production by default). |

---

## 6. Honest Known Security Limitations

1. **No Absolute Prompt-Injection Immunity**: While prompt injection cannot execute arbitrary code or bypass RBAC/approvals, a crafted input could still cause Gemini to misinterpret a permitted read query within the user's own authorization scope.
2. **Application-Level Append-Only Audit**: `AuditLog` immutability is enforced at the application/ORM layer for the MVP rather than via external WORM storage or cryptographic hash chaining.
3. **Single-Process Rate Limiting**: Express in-memory rate limiting protects single-instance deployments cleanly; multi-replica horizontal scaling post-MVP would require a shared rate-limit store.
