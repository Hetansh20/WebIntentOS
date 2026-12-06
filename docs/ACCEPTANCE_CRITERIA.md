# IntentFlow — Acceptance Criteria (`ACCEPTANCE_CRITERIA.md`)

**Owner**: Authoritative Phase-by-Phase and Product Acceptance Gates  
**Status**: Phase 15 remediation is implemented, but product/release acceptance is NOT MET because the P0 NFR-012 interaction target is unmet and multi-call Gemini quota resilience is unverified; Phases 16–17 `NOT STARTED`

---

## 1. Phase 00 Acceptance Criteria (Planning & Specification)

- [x] Project vision and SNH-WD-05 problem statement requirements clearly documented (`PROJECT_SPEC.md`, `REQUIREMENTS.md`).
- [x] MVP P0, P1, P2 priorities and explicit out-of-scope boundaries defined (`PROJECT_SPEC.md`).
- [x] Locked technology stack documented without inventing unverified package versions (`TECH_STACK.md`).
- [x] 9-layer modular monolith architecture and boundaries documented (`ARCHITECTURE.md`).
- [x] All 10 core engines, typed 14-action registry contract, Dijkstra/BFS planner, state machine, approval, recovery, and verification contracts documented (`WORKFLOW_ENGINE.md`).
- [x] 3 roles (`ADMIN`, `MANAGER`, `VIEWER`) and 16-permission matrix documented (`SECURITY.md`).
- [x] Normalized PostgreSQL database design, indexes, concurrency, and deterministic seed strategy documented (`DATABASE_DESIGN.md`).
- [x] Versioned `/api/v1` REST and SSE API contracts documented (`API_SPECIFICATION.md`).
- [x] Enterprise dark UI design system, 12 pages, and allowlisted result renderers documented (`UI_UX_GUIDELINES.md`).
- [x] Security threat model, trust boundaries, and honest limitations documented (`SECURITY.md`, `RISKS_AND_LIMITATIONS.md`).
- [x] Testing strategy, honest benchmark methodology, 7 demo scenarios, and traceability matrix documented (`TESTING_STRATEGY.md`, `DEMO_SCENARIOS.md`, `REQUIREMENTS_TRACEABILITY.md`).
- [x] Master 18-phase development plan (`00`–`17`), 4 ADRs, `THIRD_PARTY_DISCLOSURE.md`, `AGENTS.md`, `README.md`, `PROJECT_STATUS.md`, and `PHASE_00_REPORT.md` created.
- [x] 13 Mermaid architecture/flow/sequence/ER/state diagrams included and syntax-checked as source text.
- [x] Cross-document consistency verified across identifiers.
- [x] Zero application code, dependencies, Prisma files, or secrets created during Phase 00.

---

## 2. Implementation Phase Acceptance Gates (`01`–`17`)

| Phase | Mandatory Exit Gate |
|---|---|
| **01** | Monorepo workspaces compile (`tsc --noEmit`), Vite builds, `/health` (`200`) & `/ready` (`200` on live Docker PostgreSQL / `503` on outage), `21/21` foundation tests & headless Edge checks pass, zero `.env` or `VITE_*` secrets. *(Verified in [PHASE_00_01_VERIFICATION_REPORT.md](phases/PHASE_00_01_VERIFICATION_REPORT.md))* |
| **02** | **VERIFIED**: Prisma migrations apply cleanly on fresh/test DB; `seed.ts` produces exact deterministic counts (`100` products, `10` categories, `200` customers, `500` orders/payments, `15` suppliers, `3` users/roles, `16` permissions); `db:verify` and `test:db` (`6/6` real DB suites) pass. *(See [PHASE_02_REPORT.md](phases/PHASE_02_REPORT.md) & [PHASE_02_VERIFICATION_REPORT.md](phases/PHASE_02_VERIFICATION_REPORT.md))* |
| **03** | **VERIFIED**: Login sets `HttpOnly` JWT + CSRF cookies backed by PostgreSQL `AuthSession`; signed CSRF & Origin protection, `ADMIN`/`MANAGER`/`VIEWER` RBAC, session revocation/replay rejection, rate limiting (`429`), real DB tests (`3/3`), unit/security tests, and headless Edge verification pass. *(See [PHASE_03_REPORT.md](phases/PHASE_03_REPORT.md) & [PHASE_03_VERIFICATION_REPORT.md](phases/PHASE_03_VERIFICATION_REPORT.md))* |
| **04** | **VERIFIED**: All `/api/v1` business routes & reusable Layer 7 services operate over PostgreSQL; `OperationConfirmation` safely gates price & PO mutations; `VIEWER` payment/supplier/PO access blocked; ownership checks enforced; CSV formula neutralization, OpenAPI docs, canonical fixtures, `43/43` unit & `18/18` real DB tests pass. *(Public inventory write route deferred safely; see [PHASE_04_REPORT.md](phases/PHASE_04_REPORT.md) & [PHASE_04_VERIFICATION_REPORT.md](phases/PHASE_04_VERIFICATION_REPORT.md))* |
| **05** | **VERIFIED**: Conventional React admin dashboard runs end-to-end with real PostgreSQL data (Overview, Products, Compare, Price Update Gate, Inventory, Replenishment, Suppliers, Orders, Payments & Failure Investigation, Sales Analytics & Period Comparison, Purchase Orders, CSV Reports, Account, System Diagnostics, `Ctrl+K` Palette), enforces Admin/Manager/Viewer RBAC, passes `48/48` unit & `18/18` real DB tests + live Edge E2E, and remains functional with AI off. *(See [PHASE_05_REPORT.md](phases/PHASE_05_REPORT.md) & [PHASE_05_VERIFICATION_REPORT.md](phases/PHASE_05_VERIFICATION_REPORT.md))* |
| **06** | **VERIFIED**: All `14/14` canonical actions registered with strict Zod I/O, cost, static/dynamic permissions, typed preconditions/effects/bindings, AI-safe catalogue projection, `TrustedApprovalCapability` gating, and Layer 7 handlers; unknown actions rejected with `ACTION_NOT_FOUND`; `actions:verify`, `52/52` unit & `21/21` real DB tests pass. *(See [ACTION_REGISTRY.md](ACTION_REGISTRY.md), [PHASE_06_REPORT.md](phases/PHASE_06_REPORT.md), & [PHASE_06_VERIFICATION_REPORT.md](phases/PHASE_06_VERIFICATION_REPORT.md))* |
| **07** | Gemini structured intent parser + `Asia/Kolkata` date resolver pass deterministic fixture tests and malformed-JSON rejection tests. |
| **08** | Planner selects minimum-cost valid DAG, breaks ties deterministically, detects cycles, and marks unauthorized goals `BLOCKED`. |
| **09** | Execution Engine executes topological steps, persists checkpoints, deduplicates via `Idempotency-Key`, and streams live SSE updates. |
| **10** | Approval Engine enforces hash/expiry-bound before/after approvals; Clarification Engine pauses & resumes ambiguous requests safely. |
| **11** | Recovery Engine retries idempotent transient failures (`Scenario 06`) safely; Verification Engine gates `COMPLETED` on independent state checks. |
| **12** | Append-only `AuditLog` records every lifecycle/security event (zero secret leakage); Workflow History/Details enforce ownership rules. |
| **13** | Intent Workspace renders live React Flow DAG, approvals, clarifications, verification evidence, and allowlisted dynamic results cleanly. |
| **14** | *(P1)* Manual vs. Intent comparison, cost rationale, saved workflows, and `Ctrl+K` palette work without regressing P0. |
| **15** | Unit, guarded PostgreSQL integration, and Playwright acceptance suites pass; seven canonical browser scenarios plus rejection pass; four Manual vs. Intent scenarios each have three trials per method, independent oracles, and semantically verified JSON/CSV artifacts; one bounded live Gemini workflow is recorded; build, typecheck, lint, formatting, and dependency audit pass. Benchmark targets and quota limits are reported honestly. *(Latest interaction reduction: 9.5%, below the P0 NFR-012 target of 70%; release acceptance is NOT MET. See [FINAL_COMMIT_PINNED_ACCEPTANCE.md](phases/FINAL_COMMIT_PINNED_ACCEPTANCE.md).)* |
| **16** | Deployed live frontend + backend + PostgreSQL pass smoke checks with production security flags (`ENABLE_FAILURE_INJECTION=false` by default). |
| **17** | Docs match implemented code, third-party disclosures are complete, and SNH'26 submission assets are verified before `2026-12-06`. |

---

## 3. Final Product Release Criteria

IntentFlow is ready for SNH'26 submission only when:
1. All P0 requirements (`FR-001`–`FR-014`, `NFR-001`–`NFR-012`, `SEC-001`–`SEC-018`) are `VERIFIED`.
2. Scenarios `01`, `02`, `03`, `05`, `06`, `07` (and `04`) run reproducibly against live PostgreSQL.
3. Zero critical security test failures exist.
4. All reported metrics and demo evidence come exclusively from real measured runs.

**Current disposition**: **NO-GO for product/release acceptance.** The 70% `NFR-012` step-reduction target is a P0 requirement and the latest measured reduction is 9.5%. Multi-call live Gemini quota resilience is also unverified. Do not waive these requirements or start Phase 16 without an explicit owner decision and authorization.
