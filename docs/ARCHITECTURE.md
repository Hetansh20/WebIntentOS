# IntentFlow — System Architecture (`ARCHITECTURE.md`)

**Owner**: 9-Layer Modular Monolith Structure, Module Boundaries, Data Flow, and Deployment Topology  
**Status**: Planned (Phase 00)

---

## 1. Architectural Style

IntentFlow is designed as a **9-layer Modular Monolith** written in strict TypeScript (`frontend/`, `backend/`, `packages/shared/`). Every layer has a single responsibility and strictly downward/acyclic dependencies so that:

1. **Conventional Mode** and **Intent Mode** share the exact same **Business Service Layer (Layer 7)** and **Policy Layer (Layer 5)**.
2. **Intelligence (Layer 3)** is isolated behind a provider abstraction and never touches the database or authorization decisions directly.
3. **Planning (Layer 4)**, **Execution (Layer 6)**, and **Verification/Recovery (Layer 8)** operate strictly over allowlisted capabilities registered in the **Action Registry**.

---

## 2. Diagram 1 — High-Level System Architecture

```mermaid
flowchart TB
  subgraph L1["Layer 1: Presentation Layer (React + Vite + TypeScript)"]
    UI_CONV["Conventional Admin UI (12 Pages)"]
    UI_INTENT["Intent Workspace & Global Command Bar"]
    UI_VIZ["React Flow DAG + Allowlisted Result Renderers"]
  end

  subgraph L2["Layer 2: API Layer (Express REST + SSE)"]
    AUTH_MW["Auth, Cookie/JWT, CSRF, Rate Limit, Helmet"]
    REST_CTRL["Versioned REST Controllers (/api/v1)"]
    SSE_EP["SSE Stream (/api/v1/workflows/:id/events)"]
  end

  subgraph CORE["Deterministic Intent & Policy Core"]
    L3["Layer 3: Intelligence Layer (Gemini Adapter + Intent Schema Validator)"]
    L4["Layer 4: Planning Layer (Action Discovery + BFS/Dijkstra + Topo Sort)"]
    L5["Layer 5: Policy Layer (RBAC + Approval Binding + Input Guards)"]
    L6["Layer 6: Execution Layer (Checkpointed Runner + Idempotency + Timeouts)"]
    L8["Layer 8: Verification & Recovery Layer (State Verifier + Error Classifier)"]
    REG["Typed Action Registry (14 Allowlisted Capabilities)"]
    AUD["Audit Engine (Append-Only AuditLog)"]
  end

  subgraph L7["Layer 7: Business Service Layer"]
    SVC["Products, Inventory, Suppliers, Orders, Payments, Sales, Reports"]
  end

  subgraph L9["Layer 9: Data Layer (PostgreSQL + Prisma)"]
    DB[("PostgreSQL (Auth, Business, Workflow, Checkpoint, Audit)")]
    RPT_STORE["Generated CSV Artifact Storage"]
  end

  EXT_AI["Google Gemini API (Server-Side Only)"]

  UI_CONV --> AUTH_MW
  UI_INTENT --> AUTH_MW
  UI_VIZ --> SSE_EP

  AUTH_MW --> REST_CTRL
  AUTH_MW --> SSE_EP

  REST_CTRL --> SVC
  REST_CTRL --> L3
  REST_CTRL --> L5
  REST_CTRL --> L6

  L3 --> EXT_AI
  L3 --> L4
  L4 --> REG
  L4 --> L5
  L5 --> L6
  L6 --> REG
  REG --> SVC
  L6 --> L8
  L8 --> SVC
  L6 --> AUD
  L5 --> AUD
  L8 --> AUD
  L6 --> SSE_EP

  SVC --> DB
  SVC --> RPT_STORE
  L6 --> DB
  AUD --> DB
```

---

## 3. Layer Responsibilities & Dependency Direction

Dependency rule: **Higher layers may depend only on lower layers or shared contracts (`packages/shared`), never the reverse.**

| Layer | Directory (`backend/src/...`) | Allowed Dependencies | Forbidden Dependencies |
|---|---|---|---|
| **Layer 1: Presentation** | `frontend/src/*` | `packages/shared`, HTTP/SSE via `/api/v1` | Direct DB access, Gemini SDK, secrets |
| **Layer 2: API** | `middleware/`, `routes/`, `controllers/` | Layers 3, 4, 5, 6, 7, 8 (read queries), `AuditEngine` | Direct Prisma calls bypassing services |
| **Layer 3: Intelligence** | `engines/intent/`, `providers/ai/` | `packages/shared`, minimal read-only category metadata | Direct business writes, RBAC decisions, raw SQL |
| **Layer 4: Planning** | `engines/planner/`, `actions/registry/` | `actions/registry/`, `Layer 5` (permission eligibility) | Calling Gemini, executing DB writes |
| **Layer 5: Policy** | `engines/permissions/`, `engines/approval/` | `Layer 9` (User/Role/Approval persistence), `AuditEngine` | Trusting client/LLM claims |
| **Layer 6: Execution** | `engines/execution/`, `events/` | `actions/registry/`, `Layer 5`, `Layer 7`, `Layer 8`, `Layer 9` | Unregistered dynamic handlers |
| **Layer 7: Business Services** | `modules/*` | `Layer 9` (Prisma), `Layer 5` (if manual endpoint triggers policy) | Layer 1/2 HTTP objects (`req`, `res`) |
| **Layer 8: Verification & Recovery** | `engines/verification/`, `engines/recovery/` | `Layer 7`, `Layer 9`, `AuditEngine` | Bypassing verification to mark `COMPLETED` |
| **Layer 9: Data** | `database/`, `prisma/` | PostgreSQL | Business or AI orchestration logic |

---

## 4. Diagram 2 — Application Request & Execution Sequence

```mermaid
sequenceDiagram
  autonumber
  actor U as "Authenticated User"
  participant FE as "Intent Workspace (UI)"
  participant API as "API Layer (/api/v1)"
  participant INT as "Intelligence Engine (Gemini)"
  participant PLN as "Planner & Policy"
  participant EXE as "Execution Engine"
  participant SVC as "Business Services + PostgreSQL"
  participant VER as "State Verification Engine"

  U->>FE: "Submit natural-language objective"
  FE->>API: "POST /api/v1/intents (Cookie + CSRF + Idempotency-Key)"
  API->>INT: "Interpret objective (schema-constrained)"
  INT-->>API: "Validated StructuredGoal JSON"

  alt Missing or ambiguous parameters
    API-->>FE: "200/202 Workflow (AWAITING_CLARIFICATION)"
    U->>FE: "Provide clarification"
    FE->>API: "POST /api/v1/workflows/:id/clarify"
  end

  API->>PLN: "Discover actions, check RBAC, optimize DAG"
  alt Unauthorized action required
    PLN-->>API: "Workflow BLOCKED + AuditLog"
    API-->>FE: "Workflow (BLOCKED, reason & missing permissions)"
  else Consequential mutation requires approval
    PLN-->>API: "Build before/after preview + WorkflowApproval"
    API-->>FE: "Workflow (AWAITING_APPROVAL + preview)"
    U->>FE: "Approve exact preview"
    FE->>API: "POST /api/v1/workflows/:id/approve"
    API->>PLN: "Re-validate RBAC, approval expiry & snapshot hash"
  end

  API->>EXE: "Execute topological steps (with SSE stream)"
  loop For each step in plan
    EXE->>SVC: "Invoke allowlisted action handler"
    SVC-->>EXE: "Step output + persisted checkpoint"
    EXE-->>FE: "SSE step.updated event"
  end

  EXE->>VER: "Independently verify target records / report"
  VER->>SVC: "Read-back validation query"
  SVC-->>VER: "Actual DB / file state"
  VER-->>EXE: "VerificationPassed / Mismatch"
  EXE-->>FE: "SSE workflow.completed + typed ResultDescriptors"
```

---

## 5. Conventional Mode vs. Intent Mode Coexistence

Both interaction modes share the exact same **Business Service Layer (`Layer 7`)** and **Policy Layer (`Layer 5`)**:

- **Conventional Mode**: Clicking `/products`, `/inventory`, `/payments`, or `/reports` hits REST endpoints (`GET /api/v1/products`, `PATCH /api/v1/products/bulk-price`, etc.) backed by the same Zod validators, RBAC checks, approval/transaction guards, and audit logging.
- **Intent Mode**: Entering an objective in the Global Intent Command Bar or Intent Workspace hits `POST /api/v1/intents`, plans a multi-step DAG across registered actions, and executes those same underlying Layer 7 business services.

This eliminates logic divergence and ensures **Graceful Degradation (`NFR-006`)**: if Gemini is unreachable, Conventional Mode continues working seamlessly.

---

## 6. Diagram 13 — Proposed Deployment Architecture

```mermaid
flowchart LR
  USER["User Browser (HTTPS)"] --> VERCEL["Vercel Static Hosting (React + Vite SPA)"]
  VERCEL -->|"HTTPS + HttpOnly Cookie + CSRF Header (/api/v1)"| BACKEND["Node.js + Express Monolith Host (Render / Railway / Fly.io)"]
  BACKEND -->|"Prisma TLS Connection"| PG[("Managed PostgreSQL (Neon / Supabase / Render PG)")]
  BACKEND -->|"HTTPS Server-Side SDK"| GEMINI["Google Gemini API"]
  BACKEND -->|"Local Ephemeral/Persistent Volume or DB-Backed CSV Payload"| CSV["Report Artifact Store"]
```

### Cross-Origin Cookie & Deployment Note

Because the planned frontend deploys on **Vercel** (`*.vercel.app`) and the backend deploys on a separate Node.js host (`*.onrender.com` / `*.railway.app` or custom domain):

- Cross-origin cookies require `SameSite=None; Secure; HttpOnly` in production over HTTPS, plus an allowlisted `CORS_ORIGIN` (`credentials: true`) and a synchronized double-submit CSRF token (`X-CSRF-Token` header) or same-site custom domain proxy (e.g., Vercel rewrite `/api/*` → backend) to eliminate third-party cookie blocking in strict browsers.
- Documenting and testing both same-origin proxy (preferred for demo reliability) and `SameSite=None` cross-origin mode will be finalized in **Phase 16**.

---

## 7. Phase 01 Foundation Implementation Notes

During Phase 01, the monorepo foundation was implemented with the following verified choices:

- **Workspace Package Exports (`@intentflow/shared`)**: Compiles TypeScript (`module: NodeNext`) to `packages/shared/dist/` (`index.js` + `index.d.ts`) and exports via standard `package.json` `exports` so both Node.js ESM (`tsx` / `node`) and Vite (`vite dev` / `vite build`) import it without runtime path-alias workarounds.
- **Development Proxy**: Vite dev server (`:5173`) proxies `/api`, `/health`, and `/ready` to `http://localhost:4000` (configurable via `VITE_PROXY_TARGET`). Production cross-origin / same-origin proxy configuration remains scheduled for **Phase 16**.
- **Environment, Database & Auth Foundation (Phases 01–03)**: Backend environment variables (`NODE_ENV`, `PORT`, `DATABASE_URL`, `APP_ORIGIN`, `LOG_LEVEL`, plus `JWT_SECRET`, `CSRF_SECRET`, `JWT_ISSUER`, `JWT_AUDIENCE`, `JWT_EXPIRES_IN_SECONDS`, `SESSION_TTL_SECONDS`, `BCRYPT_ROUNDS`, `COOKIE_SECURE`, `AUTH_RATE_LIMIT_MAX`, `AUTH_RATE_LIMIT_WINDOW_MS`) are validated with Zod (`backend/src/config/env.ts`). One singleton `pg.Pool` (`max: 10`, `pool.on("error", ...)` idle-disconnect protection) backs a single `PrismaClient` (`@prisma/adapter-pg` generated into `backend/src/generated/prisma/`). Phase 03 implemented Layer 2 auth/CSRF/RBAC middleware and Layer 5 `PermissionEngine` (`backend/src/engines/permissions/permission.engine.ts`) backed by PostgreSQL `AuthSession` revocation.
- **Reusable Layer 7 Business Services & Domain Utilities (Phase 04)**: Implemented shared helpers in `backend/src/business/` (`authorization-context.ts`, integer-paise `money.ts`, `Asia/Kolkata` `date-range.ts`, `pagination.ts`, formula-neutralized `csv.ts`, and `OperationConfirmationService`) plus Express-independent Layer 7 services in `backend/src/modules/{categories,suppliers,products,inventory,orders,payments,sales,purchase-orders,reports,dashboard}`. Both Phase 04 HTTP controllers and future Phase 06–09 workflow action handlers call these exact services with `BusinessAuthorizationContext` so RBAC, ownership, stale-version checks, transactions, and CSV escaping cannot diverge.
