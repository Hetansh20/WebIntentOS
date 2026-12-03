# IntentFlow — Third-Party Tools, APIs, Models & Data Disclosure (`THIRD_PARTY_DISCLOSURE.md`)

**Compliance**: Required under SpectoV National Hackathon 2026 (`SNH'26`) Rule 07 (*Use of AI and Third-Party Tools*)  
**Status**: Phases 01–07 Integrated (`@google/genai` SDK Added) — `@xyflow/react` and Playwright Packages Remain `Planned`

---

## 1. Integrated Tools & Packages (Phases 00–05)

| Tool / Package | Category | Usage | Status |
|---|---|---|---|
| **Google Antigravity** | AI-Assisted Development Environment | Used by the individual participant to assist with planning, Phases 01–04 implementation, testing, and documentation updates. | Active (Dev Environment) |
| **SNH'26 Official Website & Public Listings** (`snh.hiringspectov.com`) | Official Reference | Web search verified general SNH'26 format, tracks, timeline (`Dec 1–6, 2026`), and individual/originality rules; direct verbatim scraping of `/tracks/web-dev/` (`SNH-WD-05`) was not indexed, so `SNH-WD-05` specifics rely on the Phase 00 challenge summary. | Partially Verified (General Rules) |
| **React (`19.3.1`), React DOM (`19.3.1`), React Router (`7.18.7`), TanStack Query (`5.108.4`), React Hook Form (`7.92.0`), `@hookform/resolvers` (`5.9.2`), Lucide React (`1.86.0`), Recharts (`3.11.3`), Vite (`8.4.1`), Tailwind CSS (`4.3.5`), `clsx`, `tailwind-merge`, `class-variance-authority`** | Frontend Libraries | Installed & built for SPA shell, auth forms/guards, role-aware business admin dashboard, Recharts analytics visualizations, and System Diagnostics page. | Integrated (Phases 01, 03 & 05) |
| **Express (`5.3.0`), `cors` (`2.8.6`), `helmet` (`8.3.0`), `express-rate-limit` (`8.7.5`), `cookie-parser` (`1.4.7`), `swagger-ui-express` (`5.0.1`), `jose` (`6.2.19`), `bcrypt` (`6.0.0`), `dotenv` (`18.0.10`), `pino` (`10.4.0`), `pino-http` (`11.0.0`), `pg` (`8.23.1`), Prisma (`7.10.1` + `@prisma/client` + `@prisma/adapter-pg`), Zod (`4.6.7`)** | Backend & DB Runtime | Installed & verified for HTTP API, `HttpOnly` JWT auth, `bcrypt` hashing, signed CSRF cookies, RBAC middleware, OpenAPI docs (`/api-docs`), Phase 04 business APIs & CSV exports, Prisma 7 PostgreSQL persistence, and deterministic seed (`effect@3.22.6` scoped override via `ADR-005`). | Integrated (Phases 01–04) |
| **TypeScript (`~5.9.3`), ESLint (`10.16.0`), Prettier (`3.10.1`), Vitest (`5.1.2`), Supertest (`7.3.2`), Testing Library (`16.3.3`), `tsx` (`4.23.15`), `concurrently` (`10.1.0`)** | Tooling & Testing | Installed & passing across monorepo typecheck, lint, formatting, and foundation test suites. | Integrated (Phase 01) |
| **Docker & Docker Compose (`postgres:16-alpine`)** | Local Container Runtime | Running `intentflow-postgres` container on `127.0.0.1:5433->5432` with persistent volume `intentflow_pgdata` (`docker compose config --quiet`, `SELECT 1`, and outage/recovery verified). | Active (Local Dev) |
| **Microsoft Edge Headless & `mermaid@11` CDN (Verification Only)** | Ephemeral Verification Tooling | Used in isolated temporary profile outside project dependencies to verify live UI rendering (`http://localhost:5173`) and parse/render all 13 Mermaid diagrams; nothing added to `package.json`. | Verification Only |

---

## 2. Planned Third-Party Integrations (Not Yet Installed or Integrated)

Exact package versions will be verified and recorded here when installed in Phases 01–16.

| Component | Category | Planned Role |
|---|---|---|
| **Google Gemini API (`@google/genai@^3.7.0`)** | AI SDK / Model API | Installed in `@intentflow/backend` behind server-side `IntentProvider` abstraction (`backend/src/engines/intent/providers/gemini.provider.ts`) for structured JSON intent interpretation (`Layer 3`). Model configurable via `GEMINI_MODEL` (`gemini-2.5-flash` default); disabled by default (`AI_ENABLED=false`). | Integrated (Phase 07; Live Smoke Pending Key) |
| **React, Vite, TypeScript, Tailwind CSS, shadcn/ui, Lucide React, Framer Motion, React Router, Zustand, TanStack Query, React Hook Form, Zod** | Frontend Libraries | Planned UI rendering, routing, state management, forms, and validation (`Layer 1`). |
| **`@xyflow/react` (React Flow) & Recharts** | Visualization Libraries | Planned workflow DAG graph visualization and analytics charts. |
| **Node.js, Express.js, Prisma ORM, PostgreSQL** | Backend & Database | Planned modular monolith API server, migrations, and relational persistence (`Layers 2, 7, 9`). |
| **`jsonwebtoken` / `jose`, `bcrypt`, `helmet`, `cors`, `express-rate-limit`** | Security Packages | Planned authentication, password hashing, and HTTP security middleware. |
| **Swagger / OpenAPI (`swagger-ui-express`)** | API Docs | Planned interactive REST API documentation. |
| **Vitest, Supertest, Playwright** | Testing Frameworks | Planned unit, integration, security, and E2E testing (`Phase 15` & per-phase checks). |
| **Docker, Docker Compose, GitHub Actions, Vercel** | DevOps & Hosting | Planned local containerization, CI pipeline, and frontend/backend deployment (`Phase 16`). |

---

## 3. Dataset Disclosure

- **Business Dataset**: 100% synthetic, deterministically generated fictional Indian e-commerce data (products, suppliers, customers, orders, payments) created specifically for IntentFlow in Phase 02. Contains zero real personal, financial, or proprietary company records.
