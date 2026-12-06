# IntentFlow — Master Development Plan (`DEVELOPMENT_PLAN.md`)

**Owner**: 18-Phase Execution Roadmap (`Phase 00`–`Phase 17`)  
**Target Window**: 2026-12-02 to 2026-12-06 (SNH'26 Submission Deadline)

---

## Phase Summary Table

| Phase | Name | Priority | Status |
|---|---|---|---|
| 00 | Project planning and specifications | P0 | `COMPLETE` |
| 01 | Project initialization and foundation | P0 | `NOT STARTED` |
| 02 | Database design and seed data | P0 | `NOT STARTED` |
| 03 | Authentication and access control | P0 | `NOT STARTED` |
| 04 | Business backend APIs | P0 | `NOT STARTED` |
| 05 | Frontend and admin dashboard | P0 | `NOT STARTED` |
| 06 | Action registry engine | P0 | `NOT STARTED` |
| 07 | AI intent understanding engine | P0 | `NOT STARTED` |
| 08 | Workflow planning and optimization | P0 | `NOT STARTED` |
| 09 | Workflow execution engine | P0 | `NOT STARTED` |
| 10 | Approval and clarification system | P0 | `NOT STARTED` |
| 11 | Failure recovery and state verification | P0 | `NOT STARTED` |
| 12 | Audit and workflow history | P0 | `NOT STARTED` |
| 13 | Intent Workspace and visualization | P0 | `NOT STARTED` |
| 14 | Advanced competitive features | P1 | `NOT STARTED` |
| 15 | Testing, security and benchmarking | P0 | `NOT STARTED` |
| 16 | Deployment and DevOps | P0 | `NOT STARTED` |
| 17 | Documentation and final submission | P0 | `NOT STARTED` |

*Execution Strategy*: Deliver a thin end-to-end vertical slice across foundation → database → auth → business services → workflow core → Intent Workspace rapidly, verifying tests and security at every phase rather than deferring quality checks to Phase 15.

---

## Phase Details (`00`–`17`)

### Phase 00 — Project planning and specifications (`P0`)
- **Objective**: Establish complete specifications, architecture, contracts, rules, and roadmap before writing application code.
- **Dependencies**: Workspace inspection (`d:\WebIntentOS`) + SNH-WD-05 challenge specification.
- **Implementation Scope**: Documentation and governance only; zero application source files, packages, Prisma schemas, or secrets.
- **Expected Files**: `AGENTS.md`, `README.md`, `PROJECT_STATUS.md`, `docs/*.md`, `docs/decisions/ADR-001..004.md`, `docs/phases/PHASE_00_REPORT.md`.
- **Required Functionality**: Complete 9-layer architecture, 10-engine specs, 14-action contract, DB design, API contracts, UI guidelines, security threat model, testing/benchmark plan, and traceability matrix.
- **Testing Requirements**: Cross-document consistency review, Mermaid block validation, and workspace isolation check.
- **Security Considerations**: Zero secrets or `.env` files created; threat model and trust boundaries defined upfront.
- **Acceptance Criteria**: All Phase 00 checkboxes in `docs/ACCEPTANCE_CRITERIA.md` satisfied.
- **Deliverables**: Complete root + `docs/` specification suite and `PHASE_00_REPORT.md`.
- **Exit Conditions**: Phase 00 report reviewed and user explicitly authorizes Phase 01 start.

### Phase 01 — Project initialization and foundation (`P0`)
- **Objective**: Initialize TypeScript monorepo (`frontend/`, `backend/`, `packages/shared/`), tooling, Docker Compose PostgreSQL, structured logger, `/health` & `/ready`, and CI skeleton on the existing `main` branch.
- **Dependencies**: Phase 00 complete and authorized.
- **Implementation Scope**: Workspace configuration, base Express/React scaffolds, shared contract stubs, local PostgreSQL container, CI workflow.
- **Expected Files**: Root `package.json`, `docker-compose.yml`, `.env.example`, `.gitignore`, `tsconfig.base.json`, `packages/shared/`, `backend/src/app.ts`, `frontend/vite.config.ts`, `.github/workflows/ci.yml`.
- **Required Functionality**: Health/readiness probes, `X-Correlation-Id` middleware, Helmet/CORS/error handler, shared error/enum stubs.
- **Testing Requirements**: `tsc --noEmit`, ESLint, Vitest smoke test, Vite production build.
- **Security Considerations**: Ensure `.env` is gitignored, zero `VITE_*` secrets exist, and Helmet + restricted CORS baseline are active.
- **Acceptance Criteria**: Monorepo compiles cleanly, Vite builds, `/health` returns `200`, and Docker PostgreSQL boots cleanly.
- **Deliverables**: Bootable monorepo skeleton, CI pipeline, and `docs/phases/PHASE_01_REPORT.md`.
- **Exit Conditions**: All Phase 01 checks pass and `PROJECT_STATUS.md` is updated.

### Phase 02 — Database design and seed data (`P0`)
- **Objective**: Implement Prisma PostgreSQL schema, initial migration, and deterministic synthetic seed dataset.
- **Dependencies**: Phase 01.
- **Implementation Scope**: Relational models, indexes, migrations, and deterministic seeded fixture generator.
- **Expected Files**: `backend/prisma/schema.prisma`, `backend/prisma/migrations/*`, `backend/prisma/seed.ts`, `backend/src/database/prisma.ts`.
- **Required Functionality**: All 19 core (+2 optional P1) tables, indexes, `DECIMAL(12,2)` money fields, 3 roles, 16 permissions, 3 demo users, 10 categories, ~100 products, ~15 suppliers, ~200 customers, ~500 orders/payments, Oct/Nov 2026 & relative 7-day anchors.
- **Testing Requirements**: Migration + idempotent seed integration test; verify monetary rounding and fictional-only PII.
- **Security Considerations**: Zero real customer/payment PII; deterministic demo credentials isolated to dev/demo seed; parameterized Prisma client only.
- **Acceptance Criteria**: `prisma migrate deploy` and `prisma db seed` produce exact reproducible counts on a fresh DB.
- **Deliverables**: Prisma schema, initial SQL migration, deterministic `seed.ts`, and `PHASE_02_REPORT.md`.
- **Exit Conditions**: Migrations and seed succeed reproducibly and `/ready` reports DB healthy.

### Phase 03 — Authentication and access control (`P0`)
- **Objective**: Implement JWT HttpOnly cookie auth, bcrypt hashing, CSRF protection, rate limiting, and RBAC permission middleware.
- **Dependencies**: Phase 02.
- **Implementation Scope**: Auth module, JWT/CSRF middleware, `PermissionEngine` baseline, shared permission constants.
- **Expected Files**: `backend/src/modules/auth/*`, `backend/src/middleware/{auth,csrf,rbac,rateLimit}.ts`, `backend/src/engines/permissions/*`, `packages/shared/src/permissions/*`.
- **Required Functionality**: `POST /auth/login`, `POST /auth/logout`, `GET /auth/me`, DB-backed role/permission resolution, permission guards.
- **Testing Requirements**: Supertest suite for invalid/expired tokens, CSRF rejection, forged role claims, and rate limits.
- **Security Considerations**: `HttpOnly` JWT cookies, double-submit `X-CSRF-Token`, `bcrypt` (`>= 10` rounds), never trusting client/AI role claims.
- **Acceptance Criteria**: All auth, CSRF, rate-limit, and RBAC negative tests pass.
- **Deliverables**: Auth + RBAC subsystem, security tests, and `PHASE_03_REPORT.md`.
- **Exit Conditions**: Auth & RBAC enforcement verified for `ADMIN`, `MANAGER`, and `VIEWER`.

### Phase 04 — Business backend APIs (`P0`)
- **Objective**: Implement Layer 7 business services and REST controllers across all business modules plus Swagger/OpenAPI docs.
- **Dependencies**: Phase 03.
- **Implementation Scope**: Business services, REST controllers/routes, CSV generator, Swagger/OpenAPI spec.
- **Expected Files**: `backend/src/modules/{products,inventory,suppliers,orders,payments,sales,reports}/*`, `backend/src/routes/*`, `backend/src/controllers/*`, OpenAPI setup.
- **Required Functionality**: Paginated reads, INR/IST sales summaries, CSV report builder with formula-injection neutralization, protected manual mutations sharing policy/transaction/audit hooks.
- **Testing Requirements**: Integration tests against test PostgreSQL for filtering, pagination, `VIEWER` payment restrictions, CSV neutralization, and manual mutation policy parity.
- **Security Considerations**: `VIEWER` blocked from `GET /payments` and restricted reports; manual mutations enforce transactions, RBAC, and audit logging; CSV formula escaping.
- **Acceptance Criteria**: All business `/api/v1` endpoints respond within targets and pass integration/security suites.
- **Deliverables**: Complete Layer 7 services + `/api/v1` business routes, OpenAPI UI, and `PHASE_04_REPORT.md`.
- **Exit Conditions**: All business APIs documented in Swagger and passing integration tests.

### Phase 05 — Frontend and admin dashboard (`P0`)
- **Objective**: Build the enterprise dark UI shell and all conventional business pages (Login, Overview, Products, Inventory, Orders, Payments, Sales Analytics, Reports, Settings).
- **Dependencies**: Phase 04.
- **Implementation Scope**: Global layout shell, auth context, TanStack Query API client, conventional feature pages.
- **Expected Files**: `frontend/src/components/layout/*`, `frontend/src/features/{auth,dashboard,products,inventory,orders,payments,sales,reports}/*`, `frontend/src/services/*`.
- **Required Functionality**: Responsive sidebar/topbar, Login, role-aware navigation, real API data tables, Recharts sales views, CSV downloads, loading/empty/error states.
- **Testing Requirements**: Component/UI tests + Playwright smoke test verifying Conventional Mode login and navigation with AI disabled.
- **Security Considerations**: Zero `localStorage` JWTs; CSRF header attached automatically; no hardcoded mock metrics; accessible focus/reduced-motion support.
- **Acceptance Criteria**: All conventional pages render real DB records cleanly and degrade gracefully when AI is offline.
- **Deliverables**: Conventional Mode React SPA and `PHASE_05_REPORT.md`.
- **Exit Conditions**: Full conventional business application works end-to-end.

### Phase 06 — Action registry engine (`P0`)
- **Objective**: Implement the typed Action Registry (`14` actions) bridging Layer 4/6 and Layer 7 business services.
- **Dependencies**: Phase 04.
- **Implementation Scope**: Action contract types, static registry, 14 action definitions + handlers.
- **Expected Files**: `backend/src/actions/registry/*`, `backend/src/actions/definitions/*`, `backend/src/actions/handlers/*`, `packages/shared/src/schemas/action.ts`.
- **Required Functionality**: Registration validation, Zod I/O enforcement, metadata (permissions, preconditions, effects, cost, risk, timeout, retry, verificationStrategy), rejection of unknown action IDs.
- **Testing Requirements**: Unit tests for registry lookup, duplicate rejection, Zod schema rejection, and unknown-action blocking.
- **Security Considerations**: Static allowlist only; zero `eval`, shell commands, raw SQL, or dynamic URLs.
- **Acceptance Criteria**: All 14 actions pass contract tests and refuse unvalidated inputs or unknown IDs.
- **Deliverables**: `ActionRegistry` + 14 registered actions and `PHASE_06_REPORT.md`.
- **Exit Conditions**: All 14 actions callable through validated registry contracts.

### Phase 07 — AI intent understanding engine (`P0`)
- **Objective**: Integrate Google Gemini structured output behind `AiIntentProvider` with Zod validation and `Asia/Kolkata` date resolution.
- **Dependencies**: Phase 06.
- **Implementation Scope**: Gemini adapter, `IntentEngine`, `DateRangeResolver`, shared `StructuredGoalSchema`.
- **Expected Files**: `backend/src/providers/ai/*`, `backend/src/engines/intent/*`, `packages/shared/src/schemas/intent.ts`.
- **Required Functionality**: Natural-language parsing, entity/parameter normalization, relative date resolution (`Asia/Kolkata`), ambiguity/unsupported detection, graceful fallback when Gemini is offline.
- **Testing Requirements**: Unit tests with mock `AiIntentProvider` fixtures for Scenarios 01–07 + prompt-injection/malformed-JSON tests; optional live Gemini smoke test when key is present.
- **Security Considerations**: Server-side `GEMINI_API_KEY` only; AI JSON treated as untrusted; minimal catalog metadata sent (zero PII/payment rows).
- **Acceptance Criteria**: StructuredGoal validation rejects malformed/adversarial JSON and accurately classifies Scenarios 01–07 fixtures.
- **Deliverables**: `AiIntentProvider`, `IntentEngine`, fixture suite, and `PHASE_07_REPORT.md`.
- **Exit Conditions**: StructuredGoal parsing verified deterministically.

### Phase 08 — Workflow planning and optimization (`P0`)
- **Objective**: Build the deterministic BFS/Dijkstra planner, dependency DAG builder, cycle detector, and plan explainer.
- **Dependencies**: Phases 06, 07.
- **Implementation Scope**: State-space Dijkstra/BFS solver, Kahn topological sort, permission-aware blocking, rationale generator.
- **Expected Files**: `backend/src/engines/planner/*`.
- **Required Functionality**: State-space cost optimization, permission-aware blocking (`BLOCKED` on missing permission), topological sorting, deterministic tie-breaking, bounded depth/state limits (`depth <= 10`, `states <= 256`).
- **Testing Requirements**: Unit tests proving shortest-cost selection, cycle rejection, deterministic tie-breaking, `< 50 ms` runtime, and anti-escalation blocking for `VIEWER`.
- **Security Considerations**: Never strips mandatory policy/approval/verification/audit steps; blocks multi-step privilege escalation.
- **Acceptance Criteria**: Optimal DAGs generated for Scenarios 01–04/06/07 and `BLOCKED` returned for Scenario 05.
- **Deliverables**: `WorkflowPlanner` engine, unit suite, and `PHASE_08_REPORT.md`.
- **Exit Conditions**: Planner produces valid explainable DAGs for all supported goals.

### Phase 09 — Workflow execution engine (`P0`)
- **Objective**: Build persistent `Workflow`/`WorkflowStep` orchestration, sequential checkpointed runner, idempotency, timeouts, cancellation, and SSE streaming.
- **Dependencies**: Phase 08.
- **Implementation Scope**: `ExecutionEngine`, SSE event bus/route, `POST /api/v1/intents`, `GET /api/v1/workflows/:id/events`.
- **Expected Files**: `backend/src/engines/execution/*`, `backend/src/events/sse.ts`, intent/workflow controllers & routes.
- **Required Functionality**: Step-by-step execution, checkpoint saving, permission re-check per step, SSE snapshot + live events (`Last-Event-ID`), typed `ResultDescriptor` generation.
- **Testing Requirements**: Integration tests for end-to-end read workflows (Scenarios 01 & 04), `Idempotency-Key` deduplication, cancellation, and unauthorized SSE subscription blocking.
- **Security Considerations**: Ownership + permission check before SSE upgrade and before each step; zero duplicate runs on idempotent replay.
- **Acceptance Criteria**: Read-only intent workflows execute live from `POST /intents` to `COMPLETED` with SSE events.
- **Deliverables**: `ExecutionEngine`, SSE stream endpoint, integration tests, and `PHASE_09_REPORT.md`.
- **Exit Conditions**: End-to-end vertical slice executes read workflows with live SSE events.

### Phase 10 — Approval and clarification system (`P0`)
- **Objective**: Implement Approval Engine (`WorkflowApproval` previews, hash binding, expiration, atomic consumption) and Clarification Engine (`AWAITING_CLARIFICATION` resume).
- **Dependencies**: Phase 09.
- **Implementation Scope**: `ApprovalEngine`, `ClarificationEngine`, `/clarify`, `/approve`, `/reject` routes.
- **Expected Files**: `backend/src/engines/approval/*`, `backend/src/engines/clarification/*`, workflow decision routes.
- **Required Functionality**: Before/after previews for price updates and PO drafts, stale-snapshot `409` detection, `410` expiration check, clarification parameter merge and re-planning.
- **Testing Requirements**: Integration & security tests for Scenarios 02, 03, 07, duplicate approval replay, expired approvals, and concurrent DB modification.
- **Security Considerations**: Owner-only approval/clarify; `payloadHash` + `snapshotHash` + atomic `APPROVED -> CONSUMED` transaction preventing replay or stale writes.
- **Acceptance Criteria**: Zero mutations occur while `AWAITING_APPROVAL` or `AWAITING_CLARIFICATION`; replay and stale state return `409`.
- **Deliverables**: Approval & Clarification engines, tests, and `PHASE_10_REPORT.md`.
- **Exit Conditions**: Human-in-the-loop approvals and interactive clarifications work safely end-to-end.

### Phase 11 — Failure recovery and state verification (`P0`)
- **Objective**: Implement Recovery Engine (error classification, bounded idempotent retries, controlled failure injection) and State Verification Engine (`RECORD_READBACK`, `FILTER_SCHEMA_CHECK`, `REPORT_ARTIFACT_CHECK`).
- **Dependencies**: Phase 10.
- **Implementation Scope**: `RecoveryEngine`, `StateVerificationEngine`, execution-to-verification gating.
- **Expected Files**: `backend/src/engines/recovery/*`, `backend/src/engines/verification/*`.
- **Required Functionality**: Safe retry reuse of prior `SUCCEEDED` steps, independent post-write/report verification gating `COMPLETED`, demo-only `simulateFailure` toggle (`ENABLE_FAILURE_INJECTION`).
- **Testing Requirements**: Integration tests for Scenario 06 (transient report failure recovery), verification mismatch blocking `COMPLETED`, and disabled failure injection in prod config.
- **Security Considerations**: `ENABLE_FAILURE_INJECTION=false` by default in production; verification queries run independently against PostgreSQL.
- **Acceptance Criteria**: Scenario 06 recovers cleanly within `maxRetries = 2`; verification mismatch blocks `COMPLETED`.
- **Deliverables**: Recovery & Verification engines, tests, and `PHASE_11_REPORT.md`.
- **Exit Conditions**: No workflow reaches `COMPLETED` without passing independent state verification.

### Phase 12 — Audit and workflow history (`P0`)
- **Objective**: Implement Audit Engine (`AuditLog`), workflow history APIs/pages, and role-scoped inspection UI.
- **Dependencies**: Phase 11.
- **Implementation Scope**: `AuditEngine` across all lifecycle hooks, `/api/v1/workflows`, `/api/v1/audit-logs`, Workflow History & Workflow Details frontend pages.
- **Expected Files**: `backend/src/engines/audit/*`, `frontend/src/features/workflows/*`.
- **Required Functionality**: Append-only audit persistence across all lifecycle events, secret redaction, `/api/v1/workflows` & `/api/v1/audit-logs`, Workflow History & Workflow Details pages.
- **Testing Requirements**: Ownership tests ensuring `VIEWER`/`MANAGER` cannot view other users' workflows or global audit logs; redaction assertions.
- **Security Considerations**: Strict secret/token/PII redaction; no `update`/`delete` methods on `AuditLog`; `ADMIN`-only `audit:read_all` and `workflows:read_all`.
- **Acceptance Criteria**: Every workflow lifecycle, approval, denial, retry, and verification decision is audited and inspectable per role scope.
- **Deliverables**: `AuditEngine`, Workflow History/Details views, security tests, and `PHASE_12_REPORT.md`.
- **Exit Conditions**: Complete auditable action trail inspectable per workflow and role-scoped globally.

### Phase 13 — Intent Workspace and visualization (`P0`)
- **Objective**: Build the flagship Intent Workspace, Global Intent Command Bar, `@xyflow/react` live execution DAG, approval/clarification UI, and allowlisted typed result renderers.
- **Dependencies**: Phases 05, 12.
- **Implementation Scope**: Intent Workspace page, React Flow DAG viewer, SSE hook, 9 allowlisted result components, Global Intent Command Bar.
- **Expected Files**: `frontend/src/components/intent/*`, `frontend/src/components/workflow/*`, `frontend/src/components/results/*`, `frontend/src/features/workflows/IntentWorkspacePage.tsx`.
- **Required Functionality**: Real-time SSE graph updates, cost & rationale breakdown, interactive before/after approval panel, clarification form, verification evidence card, CSV download button.
- **Testing Requirements**: Playwright E2E tests covering UI interactions for Scenarios 01, 02, 03, 05, 06, 07; verify zero unsafe HTML rendering.
- **Security Considerations**: Allowlisted typed result components only (no LLM-generated HTML/JS); completion badge shown only after backend verification confirmation.
- **Acceptance Criteria**: All priority scenarios (`01`, `02`, `03`, `05`, `06`, `07`) and `04` demonstrate cleanly in the browser UI.
- **Deliverables**: Intent Workspace + DAG + result renderer library and `PHASE_13_REPORT.md`.
- **Exit Conditions**: Complete P0 product is interactively demonstrable end-to-end.

### Phase 14 — Advanced competitive features (`P1`)
- **Objective**: Implement Manual vs. Intent comparison metrics (`WorkflowBenchmark`), explainable path comparison view, `SavedWorkflow` templates, and `Ctrl+K` command palette.
- **Dependencies**: Phase 13 (all P0 criteria met).
- **Implementation Scope**: Benchmark persistence/dashboard, plan path comparison panel, saved workflow CRUD, `Ctrl+K` palette.
- **Expected Files**: Benchmark tracker UI/API, saved workflows panel, command palette component.
- **Required Functionality**: Recording genuine manual vs. intent step/time metrics, candidate path cost breakdown, reusable workflow templates.
- **Testing Requirements**: Unit/integration tests for saved workflow ownership and benchmark recording without fabricated numbers.
- **Security Considerations**: Ownership checks on `SavedWorkflow`; zero hardcoded/fake benchmark statistics.
- **Acceptance Criteria**: P1 features function cleanly without introducing P0 regressions.
- **Deliverables**: P1 differentiator modules and `PHASE_14_REPORT.md`.
- **Exit Conditions**: P1 differentiators integrated or cleanly scoped before Phase 15 freeze.

### Phase 15 — Testing, security and benchmarking (`P0`)
- **Objective**: Execute comprehensive Vitest, Supertest, Playwright E2E, security abuse tests, accessibility checks, and reproducible Manual vs. Intent benchmarks.
- **Dependencies**: Phase 13 (and 14 if included).
- **Implementation Scope**: Full E2E & security test harness, benchmark runner scripts, accessibility verification.
- **Expected Files**: `tests/e2e/*`, `tests/fixtures/*`, `tests/benchmarks/*`, benchmark report.
- **Required Functionality**: Measure actual step reduction, latency, intent accuracy, recovery rate, and verification accuracy across Scenarios 01–07.
- **Testing Requirements**: Full unit + integration + Playwright E2E + security abuse suite (expired JWT, CSRF bypass, IDOR, prompt injection, CSV formula injection, stale approval, replay).
- **Security Considerations**: Zero unaddressed high/critical vulnerabilities; failure-injection default verified off for production profile.
- **Acceptance Criteria**: All P0 tests pass and genuine measured benchmarks are recorded honestly.
- **Deliverables**: Passing test suites, measured benchmark dataset, and `PHASE_15_REPORT.md`.
- **Exit Conditions**: All P0 release criteria (`FR-001`–`FR-014`, `NFR-001`–`NFR-012`, `SEC-001`–`SEC-018`) verified. Passing tests alone does not satisfy a target that the measured benchmark misses.

### Phase 16 — Deployment and DevOps (`P0`)
- **Objective**: Containerize backend, finalize GitHub Actions CI, deploy managed PostgreSQL + Node.js backend + Vercel frontend, and verify cross-origin/proxy cookie setup.
- **Dependencies**: Phase 15.
- **Implementation Scope**: Production Dockerfiles, CI workflows, cloud hosting configuration, live smoke verification.
- **Expected Files**: `backend/Dockerfile`, `docker-compose.yml` (local/prod refinement), `.github/workflows/ci.yml`, `vercel.json`.
- **Required Functionality**: Reproducible containerized build, seeded demo database isolation, same-origin proxy or `SameSite=None` cookie auth + CSRF over HTTPS, SSE streaming over reverse proxy.
- **Testing Requirements**: Live smoke tests on deployed URLs (`/health`, `/ready`, login, Scenario 01, Scenario 05).
- **Security Considerations**: `ENABLE_FAILURE_INJECTION=false` by default in prod (or gated demo env), strict `CORS_ORIGIN` allowlist, zero committed secrets, HTTPS cookies.
- **Acceptance Criteria**: Publicly reachable live deployment passes health, auth, scenario, and security smoke checks.
- **Deliverables**: Live deployment URLs, Docker/CI configs, and `PHASE_16_REPORT.md`.
- **Exit Conditions**: Publicly reachable live demo and reproducible Docker setup verified.

### Phase 17 — Documentation and final submission (`P0`)
- **Objective**: Synchronize all docs with final implemented reality, verify all third-party disclosures, capture demo walkthrough script/assets, and prepare final SNH'26 submission package before `2026-12-06`.
- **Dependencies**: Phase 16.
- **Implementation Scope**: Final doc sync, traceability status updates, third-party version audit, demo script & submission checklist.
- **Expected Files**: Updated `README.md`, `PROJECT_STATUS.md`, `docs/THIRD_PARTY_DISCLOSURE.md`, `docs/REQUIREMENTS_TRACEABILITY.md`, `docs/phases/PHASE_17_REPORT.md`.
- **Required Functionality**: Verified links, accurate status badges, measured benchmark summary, reproducible evaluator walkthrough.
- **Testing Requirements**: Clean repo audit (zero secrets, zero broken links, zero unverified claims, final test re-run verification).
- **Security Considerations**: Confirm `.env` excluded, demo credentials explicitly marked synthetic, no private keys or logs in repo.
- **Acceptance Criteria**: All final release criteria in `docs/ACCEPTANCE_CRITERIA.md` marked `VERIFIED`.
- **Deliverables**: Final `PHASE_17_REPORT.md` and SNH'26 submission package.
- **Exit Conditions**: Submission-ready repository and verified live demo.
