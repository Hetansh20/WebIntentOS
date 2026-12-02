# IntentFlow — Locked Technology Stack (`TECH_STACK.md`)

**Owner**: Technology Selection, Compatibility Policy, and Provider Boundaries  
**Status**: Planned (Phase 00)

> Note: Exact package version numbers will be resolved and verified against npm/Prisma registries during **Phase 01** rather than invented in Phase 00.

---

## 1. Frontend Stack

| Technology | Role | Rationale |
|---|---|---|
| **React.js + Vite + TypeScript** | SPA framework, build tool, strict typing | Fast HMR, static bundle deployment to Vercel, strict compile-time contracts shared with `packages/shared`. |
| **Tailwind CSS + shadcn/ui** | Styling and accessible UI primitives | Rapid, consistent enterprise dark-mode UI without bloated runtime CSS-in-JS. |
| **Lucide React** | Vector iconography | Lightweight, consistent icons for navigation, status badges, and workflow nodes. |
| **Framer Motion** | Purposeful UI transitions | Smooth panel/drawer transitions while honoring `prefers-reduced-motion`. |
| **React Router** | Client-side routing | Clean URL navigation across all 12 conventional and intent-mode views. |
| **Zustand** | Client UI & session state | Minimal boilerplate for global command bar, sidebar state, and transient workspace controls. |
| **TanStack Query** | Server-state caching & invalidation | Declarative data fetching, pagination state, and automatic cache refresh after verified workflow mutations. |
| **React Hook Form + Zod** | Form state and schema validation | Type-safe manual business forms sharing Zod validation schemas with the backend. |
| **`@xyflow/react` (React Flow)** | Interactive workflow DAG visualization | Maintained React Flow package for rendering planned steps, live step states, costs, and dependency edges. |
| **Recharts** | Business & benchmark charts | Declarative charts for Sales Analytics (Scenario 04) and Manual vs. Intent comparisons. |

---

## 2. Backend & Database Stack

| Technology | Role | Rationale |
|---|---|---|
| **Node.js + Express.js + TypeScript** | Modular monolith API & workflow runtime | Shared TypeScript ecosystem (`packages/shared`), mature middleware support, straightforward SSE streaming. |
| **Zod** | Request, action I/O, and AI output validation | Single schema source of truth for REST payloads, Action Registry contracts, and Gemini JSON validation. |
| **PostgreSQL** | Primary relational database | ACID transactions, `DECIMAL(12,2)` precision, strong indexing, and relational integrity for business + workflow state. |
| **Prisma ORM** | Schema, migrations, typed queries | Reproducible SQL migrations, parameterized queries preventing SQL injection, and clean transaction APIs (`$transaction`). |
| **Structured JSON Logging (`pino` or structured logger)** | Observability | Fast structured logs with `correlationId`, `workflowId`, and redaction hooks (exact logger chosen/verified in Phase 01). |
| **Swagger / OpenAPI (`swagger-ui-express` / OpenAPI spec)** | Interactive API documentation | Evaluators and developers can inspect `/api/v1` contracts directly. |
| **Server-Sent Events (SSE)** | Live workflow progress updates | Built-in HTTP streaming without WebSocket/Redis overhead for unidirectional workflow step events. |

---

## 3. Artificial Intelligence Integration

| Component | Decision |
|---|---|
| **Provider** | Google Gemini API via the official Google Gen AI SDK (`@google/genai`, verified in Phase 01) |
| **Output Mode** | Structured JSON output (`responseMimeType: "application/json"` + response schema + server-side Zod validation) |
| **Abstraction** | `AiIntentProvider` interface in `backend/src/providers/ai/` so Gemini can be swapped or mocked cleanly in tests |
| **Configuration** | Environment-driven (`AI_PROVIDER`, `GEMINI_API_KEY`, `GEMINI_MODEL`, `AI_REQUEST_TIMEOUT_MS`); never hardcoded |
| **Trust Boundary** | Server-side only; treated strictly as untrusted data; conventional mode continues operating if AI is unavailable |

---

## 4. Security & Authentication Stack

- **JWT (`jsonwebtoken` or `jose`)** stored in `HttpOnly`, `SameSite` cookies
- **`bcrypt`** password hashing (`saltRounds >= 10`)
- **CSRF protection**: Double-submit cookie / `X-CSRF-Token` validation on state-changing routes
- **Middleware**: `helmet`, `cors` (allowlisted origins), `express-rate-limit`

---

## 5. Testing & DevOps Stack

| Area | Tools |
|---|---|
| **Unit & Integration Tests** | Vitest + Supertest + dedicated test PostgreSQL database |
| **End-to-End Tests** | Playwright |
| **Version Control & CI** | Git + GitHub + GitHub Actions (lint, typecheck, unit/integration tests, build) |
| **Local Containers** | Docker + Docker Compose (PostgreSQL service + app containers) |
| **Deployment** | Vercel (Frontend), managed Node.js backend + managed PostgreSQL (exact host finalized in Phase 16) |

---

## 6. Explicit Architecture Restrictions

To keep the hackathon MVP clean, explainable, and reliable:

- **No LangChain / LangGraph**: All intent validation, action registry, planning, optimization, policy, recovery, and verification engines are custom TypeScript implementations.
- **No Redis / Kafka / Kubernetes / Microservices / Vector DB**: PostgreSQL + in-process modular monolith + SSE handle all persistence, idempotency, checkpoints, and real-time updates cleanly for the MVP.
