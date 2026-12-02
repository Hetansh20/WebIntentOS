# IntentFlow — Requirements Specification (`REQUIREMENTS.md`)

**Owner**: Authoritative Functional (`FR-*`), Non-Functional (`NFR-*`), and Security (`SEC-*`) Requirements  
**Status**: All requirements currently `PLANNED` (Phase 00)

---

## 1. Functional Requirements (`FR-*`)

| ID | Requirement | Description | Priority |
|---|---|---|---|
| `FR-001` | Intent Interpretation | Convert natural-language user objectives into schema-validated structured goals (`intentType`, entity, normalized parameters, relative date ranges, requested outputs, missing parameters) via Gemini structured output. | P0 |
| `FR-002` | Executable Action Conversion | Map validated goal requirements exclusively to typed, allowlisted actions registered in the backend Action Registry (`14` core actions). | P0 |
| `FR-003` | Permission Validation | Enforce server-side RBAC (`ADMIN`, `MANAGER`, `VIEWER`) and 16 fine-grained permissions during both planning and immediately prior to consequential execution. | P0 |
| `FR-004` | Dynamic Workflow Construction | Resolve action preconditions, effects, and dependencies into a cycle-free directed acyclic workflow graph (DAG) tailored to the objective and user permissions. | P0 |
| `FR-005` | Workflow Optimization | Compute the minimum-cost valid workflow path using BFS (uniform cost) or Dijkstra's algorithm (weighted cost) with deterministic tie-breaking, without stripping mandatory policy/verification/audit steps. | P0 |
| `FR-006` | Authorized Application Execution | Execute validated workflow steps sequentially in topological order against real Layer 7 business services and PostgreSQL transactions, emitting SSE progress updates and persisting step checkpoints. | P0 |
| `FR-007` | Failure Detection & Classification | Detect runtime errors (timeouts, validation errors, permission denials, DB conflicts, AI unavailability, verification mismatches) and classify them into structured recovery categories. | P0 |
| `FR-008` | Recovery & Clarification | Retry idempotent/safe transient failures with bounded backoff; pause workflows with missing/ambiguous parameters (`AWAITING_CLARIFICATION`), persist context, accept clarification, and safely resume. | P0 |
| `FR-009` | Independent State Verification | Independently query and verify database records, filter conformance, and generated report artifacts before transitioning any workflow to `COMPLETED`. | P0 |
| `FR-010` | Auditable Action History | Record persistent, application-level append-only `AuditLog` entries for workflow creation, interpretation, planning, permission checks, approvals, execution, retries, verification, and terminal outcomes. | P0 |
| `FR-011` | Human-in-the-Loop Approval | Pause consequential mutations (`AWAITING_APPROVAL`), generate exact before-and-after previews of affected records, bind approvals to user + parameter hash + expiration, and revalidate state before execution. | P0 |
| `FR-012` | Conventional Business Dashboard | Provide a full 12-page conventional admin UI (Products, Inventory, Orders, Payments, Sales Analytics, Reports, etc.) operating over the same Layer 7 services, usable even when AI is unavailable. | P0 |
| `FR-013` | Dynamic Result Rendering | Map backend-validated typed result descriptors (tables, metrics, comparisons, charts, previews, report links, clarifications, verification badges, errors) to allowlisted React components. | P0 |
| `FR-014` | CSV Report Generation & Export | Generate sanitized CSV reports (with formula-injection neutralization) persisted as `Report` metadata + controlled download endpoint. | P0 |
| `FR-015` | Baseline Comparison & Saved Workflows | Compare manual vs. intent interaction metrics (`WorkflowBenchmark`) and save/reuse parameterized workflow definitions (`SavedWorkflow`). | P1 |

---

## 2. Non-Functional Requirements (`NFR-*`)

| ID | Category | Measurable Target / Requirement | Priority |
|---|---|---|---|
| `NFR-001` | Performance (API) | Standard paginated read endpoints (`/api/v1/products`, `/orders`, `/payments`, `/inventory`) respond in `< 300 ms` p95 on the local/seeded ~500-order dataset using indexed PostgreSQL queries. | P0 |
| `NFR-002` | Performance (Planning) | Deterministic workflow planner terminates in `< 50 ms` for the bounded MVP action space (max search depth `<= 10`, max candidate states `<= 256`). | P0 |
| `NFR-003` | Performance (AI Timeout) | Gemini intent interpretation enforces a configurable request timeout (default `15,000 ms`) and fails cleanly without blocking conventional UI operations. | P0 |
| `NFR-004` | Performance (Action Timeout) | Every registered action enforces an explicit execution timeout (default `5,000 ms` reads, `15,000 ms` reports/bulk writes). | P0 |
| `NFR-005` | Reliability (Persistence) | All workflow states, step inputs/outputs, approvals, and checkpoints persist in PostgreSQL so interrupted workflows can be inspected or safely recovered after restart. | P0 |
| `NFR-006` | Reliability (Graceful Degradation) | Conventional Mode (`Layer 1` + `Layer 4/7` REST endpoints) remains 100% operational if the Gemini API key is missing, rate-limited, or offline. | P0 |
| `NFR-007` | Reliability (Precision) | All monetary values are stored as PostgreSQL `DECIMAL(12,2)` (or integer minor units during calculations) and formatted consistently in INR (`₹`); zero floating-point drift on persisted financial records. | P0 |
| `NFR-008` | Maintainability | Strict TypeScript (`strict: true`), shared Zod schemas (`packages/shared`), zero circular layer dependencies, and structured error envelopes across all routes. | P0 |
| `NFR-009` | Accessibility | Keyboard-navigable UI, semantic HTML landmarks, visible focus rings, WCAG AA contrast against `#0B1120`/`#172033` surfaces, color-independent status labels/icons, and `prefers-reduced-motion` support. | P0 |
| `NFR-010` | Observability | Every HTTP request and workflow emits structured JSON logs containing `correlationId`, `workflowId`, `userId`, `actionId`, `durationMs`, and classified error codes. | P0 |
| `NFR-011` | Scalability (Modularity) | Adding a new action requires only adding a typed definition + handler in `backend/src/actions/` and registering it, without modifying planner or executor core logic. | P0 |
| `NFR-012` | Benchmark Targets | Target `>= 90%` intent accuracy on supported test suite, `>= 90%` workflow success rate, `>= 70%` step reduction vs. manual baseline, and `100%` unauthorized/verification test accuracy (targets to be measured in Phase 15, not pre-claimed). | P0 |

---

## 3. Security Requirements (`SEC-*`)

| ID | Requirement | Priority |
|---|---|---|
| `SEC-001` | Store JWT tokens in `HttpOnly`, `SameSite`, `Secure` (production) cookies; never store session JWTs in `localStorage`. | P0 |
| `SEC-002` | Enforce CSRF protection (double-submit token / custom CSRF header verified on state-changing requests and cookie auth). | P0 |
| `SEC-003` | Hash user passwords with `bcrypt` (cost factor `>= 10`) and enforce login/intent rate limiting (`express-rate-limit`). | P0 |
| `SEC-004` | Enforce server-side RBAC + permission checks on every API route, manual mutation endpoint, SSE stream, and workflow action execution. | P0 |
| `SEC-005` | Enforce resource ownership: `MANAGER` and `VIEWER` may only view/act on their own workflows (`workflows:read_own`) and generated reports; only `ADMIN` holds `workflows:read_all` and `audit:read_all`. | P0 |
| `SEC-006` | Validate 100% of HTTP payloads and Gemini structured JSON outputs with strict Zod schemas (`.strict()` where appropriate) to block mass assignment and schema drift. | P0 |
| `SEC-007` | Permit execution of allowlisted actions from the static backend Action Registry only; reject unknown action IDs, arbitrary SQL, `eval`, shell execution, or dynamic URLs. | P0 |
| `SEC-008` | Defend against prompt injection by treating user prompt + retrieved DB strings as data only, isolating system instructions, stripping unsafe control characters, and validating extracted parameters deterministically. | P0 |
| `SEC-009` | Bind every `WorkflowApproval` to `(workflowId, userId, actionId, payloadHash, snapshotHash, expiresAt)` and mark consumed atomically inside the execution transaction to prevent replay or stale approvals. | P0 |
| `SEC-010` | Enforce idempotency keys on workflow creation/mutation execution to prevent duplicate writes on network retries or double clicks. | P0 |
| `SEC-011` | Neutralize CSV formula injection (`=`, `+`, `-`, `@`, `\t`, `\r` prefixes) during CSV report generation and set `Content-Disposition: attachment` + `X-Content-Type-Options: nosniff` on downloads. | P0 |
| `SEC-012` | Keep `GEMINI_API_KEY`, `JWT_SECRET`, and `DATABASE_URL` strictly server-side (never in `VITE_*` variables or committed files). | P0 |
| `SEC-013` | Minimize data sent to Gemini: send only user prompt, allowed intent schema, and minimal non-sensitive catalog/category metadata—never wholesale customer, order, or payment rows. | P0 |
| `SEC-014` | Apply Helmet security headers, strict Content-Security-Policy, and allowlisted CORS origins. | P0 |
| `SEC-015` | Redact secrets, tokens, passwords, and sensitive personal fields from structured logs and `AuditLog` payloads. | P0 |
| `SEC-016` | Prevent privilege escalation via indirect multi-step workflows: every step in a plan is authorized individually before planning succeeds and before execution. | P0 |
| `SEC-017` | Disable demo failure-injection flags by default in production (`ENABLE_FAILURE_INJECTION=false`). | P0 |
| `SEC-018` | Ensure synthetic demo credentials and seeded data remain completely isolated from real personal or financial data and safely resettable in dev/demo environments. | P0 |
