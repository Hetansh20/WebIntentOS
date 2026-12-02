# IntentFlow — Requirements Traceability Matrix (`REQUIREMENTS_TRACEABILITY.md`)

**Owner**: End-to-End Traceability (`FR-*`, `NFR-*`, `SEC-*`)  
**Status**: Phases 01–03 Requirements Verified (`FR-003` Partial, `SEC-001`..`SEC-005` Partial/Verified, `NFR-007`/`008`/`010` Partial); Remaining Items `PLANNED` (`Phases 04–17`)

---

## 1. Functional Requirements Traceability (`FR-*`)

| ID | Requirement | Module(s) | Phase(s) | Scenario(s) | Acceptance Test | Required Evidence | Status |
|---|---|---|---|---|---|---|---|
| `FR-001` | Intent interpretation | `engines/intent`, `providers/ai` | `07` | `01`–`07` | Intent Zod & date fixture tests | StructuredGoal JSON + unit test logs | `PLANNED` |
| `FR-002` | Executable action conversion | `actions/registry` | `06` | `01`–`07` | Registry lookup & unknown rejection | Registry contract tests | `PLANNED` |
| `FR-003` | Permission validation | `engines/permissions`, `middleware/authorize` | `03`, `08`, `09` | `05` | RBAC unit + Supertest + DB auth tests | `PermissionEngine` + middleware denials verified (Workflow `BLOCKED`/`AuditLog` pending Phases 08/12) | `PARTIAL (Phase 03 Core RBAC Verified)` |
| `FR-004` | Workflow construction | `engines/planner` | `08` | `01`–`07` | Dependency DAG & cycle tests | Persisted `planJson` + `WorkflowStep` rows | `PLANNED` |
| `FR-005` | Workflow optimization | `engines/planner` | `08` | `01`, `02`, `04` | Dijkstra min-cost & tie-break tests | Cost comparison & path rationale | `PLANNED` |
| `FR-006` | Application execution | `engines/execution`, `modules/*` | `04`, `09` | `01`–`04`, `06`, `07` | Step execution + SSE integration tests | PostgreSQL state change + SSE events | `PLANNED` |
| `FR-007` | Failure detection | `engines/recovery` | `11` | `06` | Error classification unit tests | Classified `errorCategory` + `WorkflowStep` | `PLANNED` |
| `FR-008` | Recovery & clarification | `engines/recovery`, `engines/clarification` | `10`, `11` | `06`, `07` | Transient retry + clarify resume E2E | `RETRYING -> SUCCEEDED` & clarify resume | `PLANNED` |
| `FR-009` | State verification | `engines/verification` | `11` | `01`–`04`, `06`, `07` | Readback & mismatch detection tests | `verificationStatus=PASSED` + evidence JSON | `PLANNED` |
| `FR-010` | Audit history | `engines/audit` | `12` | `01`–`07` | Append-only audit persistence tests | `AuditLog` queryable per workflow & global | `PLANNED` |
| `FR-011` | Human-in-the-loop approval | `engines/approval` | `10` | `02`, `03`, `07` | Preview diff, stale `409`, replay tests | `WorkflowApproval` `PENDING -> CONSUMED` | `PLANNED` |
| `FR-012` | Conventional dashboard | `frontend/src/features/*` | `05` | All (baseline) | Playwright conventional mode tests | Working 12 pages with AI off | `PLANNED` |
| `FR-013` | Dynamic result rendering | `frontend/src/components/results` | `13` | `01`–`07` | Component & Playwright E2E checks | Typed tables/charts/previews rendered | `PLANNED` |
| `FR-014` | CSV report export | `modules/reports` | `04`, `09` | `01`, `06` | CSV download & formula-escape tests | Validated `Report` row + SHA-256 CSV | `PLANNED` |
| `FR-015` | Baseline comparison & saved workflows *(P1)* | `WorkflowBenchmark`, `SavedWorkflow` | `14` | `01`–`04` | Benchmark & ownership tests | Measured comparison records | `PLANNED` |

---

## 2. Non-Functional & Security Traceability (`NFR-*`, `SEC-*`)

| ID | Summary | Primary Module(s) | Phase(s) | Verification Method | Status |
|---|---|---|---|---|---|
| `NFR-001` | Paginated read latency `< 300 ms` p95 | `modules/*`, PostgreSQL indexes | `02`, `04`, `15` | Integration timing + benchmark script | `PLANNED` |
| `NFR-002` | Planner runtime `< 50 ms` | `engines/planner` | `08`, `15` | Unit timing assertions | `PLANNED` |
| `NFR-003`..`004` | AI & action timeouts | `providers/ai`, `engines/execution` | `07`, `09` | Timeout mock unit tests | `PLANNED` |
| `NFR-005` | Persistent workflow checkpoints | `database`, `engines/execution` | `02`, `09` | Integration state recovery test | `PLANNED` |
| `NFR-006` | Graceful AI degradation | `frontend`, `modules/*` | `05`, `07`, `15` | Playwright test with Gemini disabled | `PLANNED` |
| `NFR-007` | Decimal INR & IST precision | `prisma/schema.prisma`, `seed/config` | `02`, `04` | PostgreSQL `DECIMAL(12,2)` & integer-paise integration tests | `PARTIAL (Phase 02 DB & Seed Verified)` |
| `NFR-008` | Strict TypeScript & shared Zod | `packages/shared`, `tsconfig` | `01`–`17` | `tsc --noEmit` across all workspaces | `PARTIAL (Phases 01–03 Verified)` |
| `NFR-009` | Accessibility compliance | `frontend/src/components/*` | `03`, `05`, `13`, `15` | Keyboard nav & headless browser responsive checks | `PARTIAL (Phase 03 Auth UI Checked)` |
| `NFR-010` | Structured correlated logs | `middleware/request-id`, `utils/logger` | `01`, `03`, `09` | Pino redaction + `X-Correlation-Id` tests | `PARTIAL (Phases 01–03 Verified)` |
| `NFR-011` | Modular action extensibility | `actions/registry` | `06` | Unit test registering sample action | `PLANNED` |
| `NFR-012` | Benchmark target evaluation | `tests/benchmarks` | `15` | Honest Playwright + API benchmark run | `PLANNED` |
| `SEC-001`..`003` | HttpOnly JWT, CSRF, bcrypt, rate limit | `modules/auth`, `security/*`, `middleware/*` | `03`, `15` | Supertest + real PostgreSQL + Edge browser auth tests | `VERIFIED (Phase 03)` |
| `SEC-004`..`005` | RBAC & resource ownership | `engines/permissions`, `middleware/authorize` | `03`, `12`, `15` | `PermissionEngine` IDOR & role-escalation Supertest suite | `PARTIAL (Phase 03 Verified; Phase 04/12 Pending)` |
| `SEC-006`..`008` | Zod strictness, allowlist, prompt defense | `engines/intent`, `actions/registry` | `06`, `07`, `15` | Prompt-injection & invalid JSON tests | `PLANNED` |
| `SEC-009`..`010` | Approval hash/expiry & idempotency | `engines/approval`, `engines/execution` | `09`, `10`, `15` | Replay & stale `409` Supertest cases | `PLANNED` |
| `SEC-011`..`018` | CSV escape, secrets, CORS, redaction, demo isolation | `modules/reports`, `config`, `audit` | `01`, `04`, `12`, `16` | Security unit tests + repo secret check | `PLANNED` |
