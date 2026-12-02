# IntentFlow — Locked Technology Stack (`TECH_STACK.md`)

**Owner**: Technology Selection, Compatibility Policy, and Provider Boundaries  
**Status**: Phases 01–04 Packages Installed & Verified; Dashboard Charts, AI, and E2E Packages Planned (`Phases 05–16`)

> Exact versions below reflect packages actually installed in `package-lock.json` during **Phases 01–04**. Packages not yet needed remain explicitly marked `Planned`.

### Installed Packages (Phases 01–04)

| Workspace | Package | Installed Range / Version |
|---|---|---|
| **Root** | `typescript`, `eslint`, `@eslint/js`, `typescript-eslint`, `prettier`, `concurrently`, `vitest` | `~5.9.3`, `^10.16.0`, `^10.0.1`, `^8.74.0`, `^3.10.1`, `^10.1.0`, `^5.1.2` |
| **Root (Frontend ESLint)** | `eslint-plugin-react-hooks`, `eslint-plugin-react-refresh`, `globals` | `^7.1.1`, `^0.5.8`, `^17.15.0` |
| **`@intentflow/shared`** | `zod` | `^4.6.7` |
| **`@intentflow/backend`** | `express`, `cors`, `helmet`, `express-rate-limit`, `cookie-parser`, `swagger-ui-express`, `dotenv`, `pino`, `pino-http`, `pg`, `prisma`, `@prisma/client`, `@prisma/adapter-pg`, `jose`, `bcrypt`, `zod`, `tsx`, `supertest` | `^5.3.0`, `^2.8.6`, `^8.3.0`, `^8.7.5`, `^1.4.7`, `^5.0.1`, `^18.0.10`, `^10.4.0`, `^11.0.0`, `^8.23.1`, `^7.10.1`, `^7.10.1`, `^7.10.1`, `^6.2.19`, `^6.0.0`, `^4.6.7`, `^4.23.15`, `^7.3.2` |
| **`@intentflow/frontend`** | `react`, `react-dom`, `react-router-dom`, `@tanstack/react-query`, `react-hook-form`, `@hookform/resolvers`, `lucide-react`, `vite`, `@vitejs/plugin-react`, `tailwindcss`, `@tailwindcss/vite`, `clsx`, `tailwind-merge`, `class-variance-authority`, `zod`, `@testing-library/react`, `@testing-library/jest-dom`, `jsdom` | `^19.3.1`, `^19.3.1`, `^7.18.7`, `^5.108.4`, `^7.92.0`, `^5.9.2`, `^1.86.0`, `^8.4.1`, `^6.3.1`, `^4.3.5`, `^4.3.5`, `^2.1.1`, `^3.7.3`, `^0.7.1`, `^4.6.7`, `^16.3.3`, `^8.0.0`, `^31.0.1` |

*Compatibility Notes*: `typescript` is pinned to `~5.9.3` to satisfy `typescript-eslint@8.74.0` (`>=4.8.4 <6.1.0`). `prisma` is pinned to `^7.10.1` (stable v7 matching `@prisma/client` and `@prisma/adapter-pg`). Root `package.json` includes a temporary scoped override (`"@prisma/config": { "effect": "3.22.6" }`) per `ADR-005` to remediate `GHSA-7589-6fvf-x4pw` (`effect <= 3.22.0`) while keeping Prisma 7 intact. Tailwind CSS v4 uses `@tailwindcss/vite` + `@theme inline` CSS variables without a legacy `tailwind.config.js`.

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
| **Swagger / OpenAPI (`swagger-ui-express` + `z.toJSONSchema`)** | Interactive REST API documentation (`/api-docs`, `/api-docs/openapi.json` — implemented Phase 04) | Evaluators and developers inspect live `/api/v1` contracts directly in development/test mode. |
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

- **JWT (`jose@^6.2.19`, `HS256`)** stored in `HttpOnly`, `SameSite=Lax` cookies paired with `AuthSession` PostgreSQL session persistence (`ADR-006`)
- **`bcrypt@^6.0.0`** password hashing (`BCRYPT_ROUNDS` configurable `10–14`, default `12`)
- **CSRF protection**: Origin/Referer allowlist + signed scope-bound double-submit CSRF validation (`HttpOnly` cookie nonce + `X-CSRF-Token` header)
- **Middleware**: `helmet`, `cors` (allowlisted origins), `cookie-parser`, `express-rate-limit` (global + dedicated login limiter)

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
