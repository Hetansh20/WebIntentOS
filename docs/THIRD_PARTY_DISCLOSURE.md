# IntentFlow — Third-Party Tools, APIs, Models & Data Disclosure (`THIRD_PARTY_DISCLOSURE.md`)

**Compliance**: Required under SpectoV National Hackathon 2026 (`SNH'26`) Rule 07 (*Use of AI and Third-Party Tools*)  
**Status**: Phase 00 — **No packages or APIs have been integrated into application code yet.**

---

## 1. Currently Used in Phase 00 (Planning & Documentation Only)

| Tool / Source | Category | Usage | Status |
|---|---|---|---|
| **Google Antigravity** | AI-Assisted Development Environment | Used by the individual participant to assist with architectural planning, documentation structuring, and consistency review in Phase 00. | Active (Dev Environment) |
| **SNH'26 Official Website & Public Listings** (`snh.hiringspectov.com`) | Official Reference | Web search verified general SNH'26 format, tracks, timeline (`Dec 1–6, 2026`), and individual/originality rules; direct verbatim scraping of `/tracks/web-dev/` (`SNH-WD-05`) was not indexed, so `SNH-WD-05` specifics rely on the Phase 00 challenge summary. | Partially Verified (General Rules) |

---

## 2. Planned Third-Party Integrations (Not Yet Installed or Integrated)

Exact package versions will be verified and recorded here when installed in Phases 01–16.

| Component | Category | Planned Role |
|---|---|---|
| **Google Gemini API** (`@google/genai` SDK) | AI Model / API | Planned runtime structured-JSON intent interpretation (`Layer 3`) behind a server-side provider abstraction. Model ID configurable via environment variables. |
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
