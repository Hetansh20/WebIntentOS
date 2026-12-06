# IntentFlow — Requirements Traceability Matrix (`REQUIREMENTS_TRACEABILITY.md`)

**Owner**: End-to-End Traceability (`FR-*`, `NFR-*`, `SEC-*`)  
**Status**: This matrix contains earlier phase-level traceability entries and is not a full current inventory. Phase 15's P0 `NFR-012` benchmark target is explicitly `NOT MET` (9.5% vs. 70%); see [the commit-pinned acceptance report](phases/FINAL_COMMIT_PINNED_ACCEPTANCE.md). Phases 16–17 are not started.

---

## 1. Functional Requirements Traceability (`FR-*`)

| ID | Requirement | Module(s) | Phase(s) | Scenario(s) | Acceptance Test | Required Evidence | Status |
|---|---|---|---|---|---|---|---|
| `FR-001` | Intent interpretation | `engines/intent`, `providers/ai` | `07` | `01`–`07` | Intent Zod & date fixture tests | StructuredGoal JSON + unit test logs | `PLANNED` |
| `FR-002` | Executable action conversion | `actions/registry`, `engines/action-registry` | `06` | `01`–`07` | Registry lookup & unknown rejection | 14 registered actions, `actions:verify`, unit & DB integration tests | `VERIFIED (Phase 06)` |
| `FR-003` | Permission validation | `engines/permissions`, `middleware/authorize` | `03`, `08`, `09` | `05` | RBAC unit + Supertest + DB auth tests | `PermissionEngine` + middleware denials verified (Workflow `BLOCKED`/`AuditLog` pending Phases 08/12) | `PARTIAL (Phase 03 Core RBAC Verified)` |
| `FR-004` | Workflow construction | `engines/planner` | `08` | `01`–`07` | Dependency DAG & cycle tests | Persisted `planJson` + `WorkflowStep` rows | `PLANNED` |
| `FR-005` | Workflow optimization | `engines/planner` | `08` | `01`, `02`, `04` | Dijkstra min-cost & tie-break tests | Cost comparison & path rationale | `PLANNED` |
| `FR-006` | Application execution | `engines/execution`, `modules/*` | `04`, `09` | `01`–`04`, `06`, `07` | Business service DB integration + SSE tests | Phase 04 Layer 7 services & REST verified (Workflow Executor/SSE pending Phase 09) | `PARTIAL (Phase 04 Services Verified)` |
| `FR-007` | Failure detection | `engines/recovery` | `11` | `06` | Error classification unit tests | Classified `errorCategory` + `WorkflowStep` | `PLANNED` |
| `FR-008` | Recovery & clarification | `engines/recovery`, `engines/clarification` | `10`, `11` | `06`, `07` | Transient retry + clarify resume E2E | `RETRYING -> SUCCEEDED` & clarify resume | `PLANNED` |
| `FR-009` | State verification | `engines/verification` | `11` | `01`–`04`, `06`, `07` | Readback & mismatch detection tests | `verificationStatus=PASSED` + evidence JSON | `PLANNED` |
| `FR-010` | Audit history | `engines/audit` | `12` | `01`–`07` | Append-only audit persistence tests | `AuditLog` queryable per workflow & global | `PLANNED` |
| `FR-011` | Human-in-the-loop approval | `engines/approval` | `10` | `02`, `03`, `07` | Preview diff, stale `409`, replay tests | `WorkflowApproval` `PENDING -> CONSUMED` | `PLANNED` |
| `FR-012` | Conventional dashboard | `frontend/src/features/*` | `05` | All (baseline) | Vitest + Headless Edge CDP E2E | Working 12+ routes with AI off, Recharts, RBAC & two-step confirmations verified | `VERIFIED (Phase 05)` |
| `FR-013` | Dynamic result rendering | `frontend/src/components/results` | `13` | `01`–`07` | Component & Playwright E2E checks | Typed tables/charts/previews rendered | `PLANNED` |
| `FR-014` | CSV report export | `modules/reports`, `business/csv` | `04`, `09` | `01`, `06` | CSV download & formula-escape tests | Validated `Report` row + SHA-256 CSV & ownership checks verified | `PARTIAL (Phase 04 Direct Export Verified)` |
| `FR-015` | Baseline comparison & saved workflows *(P1)* | `WorkflowBenchmark`, `SavedWorkflow` | `14` | `01`–`04` | Benchmark & ownership tests | Measured comparison records | `PLANNED` |

---

## 2. Non-Functional & Security Traceability (`NFR-*`, `SEC-*`)

| ID | Summary | Primary Module(s) | Phase(s) | Verification Method | Status |
|---|---|---|---|---|---|
| `NFR-001` | Paginated read latency `< 300 ms` p95 | `modules/*`, PostgreSQL indexes | `02`, `04`, `15` | Integration timing + benchmark script | `PLANNED` |
| `NFR-002` | Planner runtime `< 50 ms` | `engines/planner` | `08`, `15` | Unit timing assertions | `PLANNED` |
| `NFR-003`..`004` | AI & action timeouts | `providers/ai`, `engines/execution` | `07`, `09` | Timeout mock unit tests | `PLANNED` |
| `NFR-005` | Persistent workflow checkpoints | `database`, `engines/execution` | `02`, `09` | Integration state recovery test | `PLANNED` |
| `NFR-006` | Graceful AI degradation | `frontend`, `modules/*` | `05`, `07`, `15` | Vitest + live Edge E2E with AI off | `PARTIAL (Phase 05 Conventional UI Verified)` |
| `NFR-007` | Decimal INR & IST precision | `prisma/schema.prisma`, `business/money`, `business/date-range` | `02`, `04` | `DECIMAL(12,2)`, integer-paise & IST window tests | `VERIFIED (Phases 02 & 04)` |
| `NFR-008` | Strict TypeScript & shared Zod | `packages/shared`, `tsconfig` | `01`–`17` | `tsc --noEmit` across all workspaces | `PARTIAL (Phases 01–05 Verified)` |
| `NFR-009` | Accessibility compliance | `frontend/src/components/*` | `03`, `05`, `13`, `15` | Keyboard nav & headless browser responsive checks | `PARTIAL (Phases 03 & 05 Verified)` |
| `NFR-010` | Structured correlated logs | `middleware/request-id`, `utils/logger` | `01`, `03`, `09` | Pino redaction + `X-Correlation-Id` tests | `PARTIAL (Phases 01–04 Verified)` |
| `NFR-011` | Modular action extensibility | `engines/action-registry` | `06` | Unit test registering sample action & `actions:verify` | `VERIFIED (Phase 06)` |
| `NFR-012` | Benchmark targets: intent accuracy, workflow success, step reduction, and authorization/verification accuracy | `backend/tests/benchmark-runner.ts`, benchmark artifacts | `15` | Commit-pinned deterministic benchmark and acceptance suites | `NOT MET: 9.5% interaction reduction vs. 70% target; see final acceptance report` |
| `SEC-001`..`003` | HttpOnly JWT, CSRF, bcrypt, rate limit | `modules/auth`, `security/*`, `middleware/*` | `03`, `04`, `15` | Supertest + real PostgreSQL + Edge browser auth tests | `VERIFIED (Phases 03–04)` |
| `SEC-004`..`005` | RBAC & resource ownership | `engines/permissions`, `middleware/authorize`, `modules/*` | `03`, `04`, `12`, `15` | `PermissionEngine` IDOR, PO/Report ownership & API RBAC tests | `PARTIAL (Phases 03–04 Verified; Phase 12 Pending)` |
| `SEC-006`..`008` | Zod strictness, allowlist, prompt defense | `packages/shared`, `engines/intent`, `engines/action-registry` | `04`, `06`, `07`, `15` | `.strict()` schema, registry allowlist & unforgeable approval capability tests | `PARTIAL (Phase 04 API Input & Phase 06 Registry Allowlist Verified)` |
| `SEC-009`..`010` | Confirmation / Approval hash & idempotency | `business/confirmation.service`, `engines/approval` | `04`, `09`, `10`, `15` | Concurrency, expiry, stale state & `Idempotency-Key` tests | `PARTIAL (Phase 04 Confirmations Verified)` |
| `SEC-011`..`018` | CSV escape, secrets, CORS, redaction, demo isolation | `business/csv`, `modules/reports`, `config` | `01`, `03`, `04`, `12`, `16` | Formula-escape, `nosniff`, & download permission tests | `PARTIAL (Phases 01–04 Verified)` |
