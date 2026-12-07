# IntentFlow

> **From human intent to verified action.**

An intent-native business operating platform built for **SpectoV National Hackathon 2026 (SNH'26)** — Web Development Track, Problem Statement **SNH-WD-05 (`WebIntentOS: Intent-Based Web Navigation`)**.

> **Current Status — Phase 15-F final optimization, Global Intent Access & reliability polish implemented; product acceptance NOT MET (`NFR-012`)**
> The latest deterministic benchmark passed `24/24` trials (`47.62%` aggregate interaction reduction vs `70%` `NFR-012` target; mathematically bounded under mandatory approvals). Phase 15-F added Global Intent Access (`Ctrl+J`, header trigger, `Ctrl+K` action, and direct Dashboard Objective Composer), `IF-102A`/`IF-103A` reliability fixes, `-50.7%`/`-51.3%` cold-load medians, and `@axe-core/playwright` WCAG 2.2 AA contrast verification (`0` critical violations). Single-call live Gemini browser acceptance passed (`gemini-2.5-flash`), while multi-call quota resilience remains unverified. Release acceptance is **NO-GO** pending owner decision on `NFR-012`; Phase 16 has not started and requires explicit authorization. See [PHASE_15F_FINAL_OPTIMIZATION_REPORT.md](docs/phases/PHASE_15F_FINAL_OPTIMIZATION_REPORT.md), [PHASE_15F_VERIFICATION_REPORT.md](docs/phases/PHASE_15F_VERIFICATION_REPORT.md), and [BENCHMARK_RESULTS.md](docs/benchmarks/BENCHMARK_RESULTS.md).

---

## Problem Statement

Traditional web applications force users to learn the application's navigation hierarchy—clicking menus, opening sub-pages, entering filters, copying outputs, and triggering subsequent pages manually. Users think in goals:

- *"Find failed payments above ₹5,000 from the last seven days and generate a CSV report."*
- *"Find products with fewer than 10 units and prepare purchase order drafts to restock them to 50 units."*
- *"Increase the price of premium skincare products by 10%."*
- *"Compare November sales with October and show the five best-selling products."*

A conversational chatbot that only replies with instructions or text does not solve this challenge. **WebIntentOS** requires a platform that understands user intent, converts it into executable application actions, validates permissions, constructs an optimal workflow, executes authorized operations against real application state, detects and recovers from failures or requests clarification, verifies final state, and records an auditable action trail.

---

## Proposed Solution

**IntentFlow** reverses the traditional interaction model by introducing a deterministic, security-first **Intent Execution Layer** on top of a realistic e-commerce and business administration platform (conventional mode + intent mode sharing the same backend services and PostgreSQL database):

```text
User Objective
  → AI Intent Interpretation (Gemini structured JSON, untrusted until validated)
  → Deterministic Workflow Planning & Cost Optimization (state-space search + topological ordering)
  → Server-Side Policy & RBAC Validation
  → Human-in-the-Loop Approval Preview (for consequential mutations)
  → Checkpointed Action Execution (allowlisted Action Registry)
  → Failure Detection, Recovery & Clarification
  → Independent State Verification
  → Typed Dynamic Result Rendering & Persistent Audit Trail
```

The AI model interprets human language into a strict, schema-validated goal contract. The deterministic backend owns planning, authorization, execution, recovery, and state verification.

---

## Planned Architecture & Tech Stack

- **Architecture Style**: 9-layer Modular Monolith (Presentation, API, Intelligence, Planning, Policy, Execution, Business Service, Verification/Recovery, Data)
- **Frontend (Planned)**: React, Vite, TypeScript, Tailwind CSS, shadcn/ui, Lucide React, Framer Motion, React Router, Zustand, TanStack Query, React Hook Form, Zod, `@xyflow/react` (React Flow), Recharts
- **Backend (Planned)**: Node.js, Express.js, TypeScript, Zod, Prisma ORM, Swagger / OpenAPI, Server-Sent Events (SSE)
- **Database (Planned)**: PostgreSQL (with reproducible Prisma migrations and deterministic synthetic seed data)
- **AI Integration (Planned)**: Google Gemini API via official SDK, provider abstraction, structured JSON output, server-side only
- **Security (Planned)**: HttpOnly JWT cookies + CSRF protection, bcrypt, RBAC (`ADMIN`, `MANAGER`, `VIEWER`) with 16 fine-grained permissions, Helmet, rate limiting, allowlisted actions, parameterized Prisma queries
- **Testing & DevOps (Planned)**: Vitest, Supertest, Playwright, Docker, Docker Compose, GitHub Actions, Vercel (frontend)

See [docs/TECH_STACK.md](docs/TECH_STACK.md) and [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for full details.

---

## MVP Scope Summary

- **P0 (Mandatory)**: Authentication, 3-role RBAC, normalized PostgreSQL schema + synthetic seed data, conventional admin dashboard + Intent Workspace, Gemini structured intent parser, typed 14-action registry, deterministic BFS/Dijkstra workflow planner, checkpointed executor with SSE, before/after human approval, clarification loop, classified failure recovery, independent state verification, append-only audit log, 6 prioritized demo scenarios (01, 02, 03, 05, 06, 07) plus Scenario 04, automated tests, and deployment.
- **P1 (Competitive Differentiators)**: Manual vs. intent baseline comparison, workflow cost/path explanation, saved workflows, global command palette (`Ctrl+K`/`Cmd+K`), suggested objectives, enhanced analytics.
- **Explicitly Out of Scope**: Real payment gateways, live supplier EDI/purchasing, arbitrary browser/OS automation, AI-generated raw SQL or code execution, multi-tenancy, microservices, Kubernetes.

---

## Local Development Quickstart (Phase 01 Foundation)

### Prerequisites

- **Node.js**: `>= 22.12.0 < 25.0.0` (verified on `v24.22.1`)
- **npm**: `>= 10.0.0` (verified on `11.19.1`)
- **Docker Desktop** (for local PostgreSQL 16 via Docker Compose)

### 1. Install Dependencies

```powershell
npm install --workspaces --include-workspace-root
```

### 2. Configure Local Environment Files

Copy the templates into ignored `.env` files and set a local development database password:

- Root `.env` (from `.env.example`): `POSTGRES_DB`, `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_PORT` (use `5433` if host port `5432` is already occupied by another PostgreSQL instance).
- `backend/.env` (from `backend/.env.example`): `NODE_ENV`, `PORT`, `APP_ORIGIN`, `DATABASE_URL`, `LOG_LEVEL`.
- `frontend/.env.example`: contains only non-secret `VITE_API_BASE_URL=/api/v1`.

### 3. Start PostgreSQL, Migrate, Seed & Provision Local Demo Auth (Phases 01–03)

```powershell
npm run db:up
npm run db:status
npm run db:generate
npm run db:migrate
npm run db:migrate:status
npm run db:seed
npm run auth:provision-demo
npm run db:verify
```

`npm run auth:provision-demo` writes generated random local passwords to gitignored `backend/.demo-credentials.local.json` without printing credentials to stdout. Pass `-- --rotate` to rotate passwords.

For isolated PostgreSQL integration tests (requires `TEST_DATABASE_URL` pointing to `intentflow_test` in `backend/.env`):

```powershell
npm run test:db
```

To inspect data locally via Prisma Studio (bound to `localhost:5555`):

```powershell
npm run db:studio
```

### 4. Start Development Servers

```powershell
npm run dev
```

- **Frontend (Vite + React)**: `http://localhost:5173` (`/login`, `/app`, `/app/system`)
- **Backend (Express API)**: `http://localhost:4000`
- **OpenAPI / Swagger UI (dev/test)**: `http://localhost:4000/api-docs` & `http://localhost:4000/api-docs/openapi.json`
- **System, Auth & Business Endpoints**:
  - `GET /health` (and `/api/v1/health`) — liveness check (`200 OK`, independent of DB)
  - `GET /ready` (and `/api/v1/ready`) — readiness check (`200 OK` when PostgreSQL `SELECT 1` succeeds; `503` otherwise)
  - `GET /api/v1/auth/csrf`, `POST /api/v1/auth/login`, `GET /api/v1/auth/me`, `POST /api/v1/auth/logout` — cookie + CSRF + PostgreSQL `AuthSession` auth endpoints
  - `/api/v1/{categories,suppliers,products,inventory,orders,payments,sales,purchase-orders,reports,dashboard}` — RBAC-authorized business endpoints, confirmed price/PO mutations, and formula-neutralized CSV reports (see [API_SPECIFICATION.md](docs/API_SPECIFICATION.md))

### 5. Verification Commands

```powershell
npm run typecheck
npm run lint
npm run format:check
npm run test
npm run build
```

### Troubleshooting

- **Docker daemon unavailable**: Start Docker Desktop before running `npm run db:up`.
- **Port `5432` already in use**: Set `POSTGRES_PORT=5433` in root `.env` and port `5433` in `backend/.env`'s `DATABASE_URL` instead of stopping unrelated PostgreSQL services.

---

## Documentation Index

| Document | Purpose |
|---|---|
| [AGENTS.md](AGENTS.md) | Permanent rules for AI coding agents working on IntentFlow |
| [PROJECT_STATUS.md](PROJECT_STATUS.md) | Current phase, progress checklist, risks, and blockers |
| [docs/PROJECT_SPEC.md](docs/PROJECT_SPEC.md) | Product vision, problem statement alignment, users, and scope |
| [docs/REQUIREMENTS.md](docs/REQUIREMENTS.md) | Functional, non-functional, and security requirements (`FR-*`, `NFR-*`, `SEC-*`) |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | 9-layer modular monolith architecture, boundaries, and deployment design |
| [docs/TECH_STACK.md](docs/TECH_STACK.md) | Locked technology stack, rationale, and integration constraints |
| [docs/DEVELOPMENT_PLAN.md](docs/DEVELOPMENT_PLAN.md) | Master 18-phase roadmap (`Phase 00`–`Phase 17`) |
| [docs/DATABASE_DESIGN.md](docs/DATABASE_DESIGN.md) | Conceptual/logical PostgreSQL design, ERD, indexes, and seed plan |
| [docs/API_SPECIFICATION.md](docs/API_SPECIFICATION.md) | `/api/v1` REST contracts, SSE protocol, error envelope, and auth/CSRF |
| [docs/WORKFLOW_ENGINE.md](docs/WORKFLOW_ENGINE.md) | Specs for all 10 core engines, action registry, planner, and state machine |
| [docs/SECURITY.md](docs/SECURITY.md) | Threat model, trust boundaries, RBAC matrix, and defenses |
| [docs/UI_UX_GUIDELINES.md](docs/UI_UX_GUIDELINES.md) | Enterprise dark design system, 12 pages, and allowlisted result renderers |
| [docs/TESTING_STRATEGY.md](docs/TESTING_STRATEGY.md) | Unit, integration, E2E, security tests, and benchmark methodology |
| [docs/ACCEPTANCE_CRITERIA.md](docs/ACCEPTANCE_CRITERIA.md) | Phase-by-phase and product acceptance criteria |
| [docs/REQUIREMENTS_TRACEABILITY.md](docs/REQUIREMENTS_TRACEABILITY.md) | Traceability matrix linking challenge goals to modules, tests, and status |
| [docs/DEMO_SCENARIOS.md](docs/DEMO_SCENARIOS.md) | Deterministic walkthroughs for Scenarios 01–07 |
| [docs/HACKATHON_STRATEGY.md](docs/HACKATHON_STRATEGY.md) | SNH'26 evaluation alignment across judging weights |
| [docs/RISKS_AND_LIMITATIONS.md](docs/RISKS_AND_LIMITATIONS.md) | Technical risks, mitigations, and honest system boundaries |
| [docs/THIRD_PARTY_DISCLOSURE.md](docs/THIRD_PARTY_DISCLOSURE.md) | Disclosure of planned vs. integrated tools, models, SDKs, and synthetic data |
| [docs/decisions/](docs/decisions/) | Architecture Decision Records (`ADR-001` through `ADR-004`) |
| [docs/phases/PHASE_00_REPORT.md](docs/phases/PHASE_00_REPORT.md) | Phase 00 completion report |

---

## AI-Assisted Development Disclosure

IntentFlow is being designed and developed by an individual participant for SNH'26 using **Google Antigravity** as the AI-assisted development environment and the **Google Gemini API** (planned for Phase 07) as the runtime natural-language intent interpreter. All architectural decisions, business rules, security invariants, and verification workflows are authored and governed within this repository; significant third-party dependencies, SDKs, and AI services are tracked in [docs/THIRD_PARTY_DISCLOSURE.md](docs/THIRD_PARTY_DISCLOSURE.md).
