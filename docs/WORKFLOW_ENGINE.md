# IntentFlow — Core Engines & Workflow Specification (`WORKFLOW_ENGINE.md`)

**Owner**: Detailed Design of All 10 Core Engines, Action Registry Contract, Planner Algorithm, Cost Model, State Machine, Approval, Recovery, and Verification  
**Status**: Permission Engine (`Engine 5`) Implemented (`Phase 03`) and Layer 7 Business Services Implemented (`Phase 04`); Action Registry & Remaining 9 Workflow Engines `PLANNED` (`Phases 06–12`); Persistence tables (`workflows`, `workflow_steps`, `workflow_approvals`, `audit_logs`), `auth_sessions`, & `operation_confirmations` implemented in `Phases 02–04`.

> **Layer 7 Service Reuse Note (Phase 04)**: Future Phase 06 action handlers will wrap `ProductsService`, `InventoryService`, `SuppliersService`, `OrdersService`, `PaymentsService`, `SalesService`, `PurchaseOrdersService`, and `ReportsService` by passing a trusted `BusinessAuthorizationContext` rather than re-implementing database queries or business rules.

---

## 1. Engine 1 — Intent Understanding Engine (`Layer 3`)

- **Purpose**: Translate natural-language user objectives into strict, schema-validated `StructuredGoal` JSON without executing code or granting permissions.
- **Responsibilities**: Classify supported intents; extract entities/parameters; resolve relative date expressions in `Asia/Kolkata`; detect missing or ambiguous parameters; flag unsupported requests; emit schema-validated `StructuredGoal` output.
- **Inputs**: `{ objective: string, userContext: { timezone: "Asia/Kolkata", conversationFollowUp?: ... }, allowedCapabilitiesSummary }` *(no raw customer/payment rows sent)*.
- **Outputs**: Zod-validated `StructuredGoal`:
  - `intentType`: enum (`PRODUCT_COMPARISON | PRICE_MODIFICATION | INVENTORY_REPLENISHMENT | PAYMENT_INVESTIGATION | ORDER_LOOKUP | SALES_ANALYTICS | REPORT_GENERATION | UNSUPPORTED`)
  - `entity`: string (`products | inventory | orders | payments | sales | reports`)
  - `parameters`: typed normalized parameters (filters, `amountOperator`, `minimumAmount`, `percentageChange`, `targetStockLevel`, `dateRange` resolved relative to `Asia/Kolkata`)
  - `requestedOutputs`: array (`DATA_TABLE | SUMMARY_METRICS | COMPARISON_TABLE | CHART | MODIFICATION_PREVIEW | CSV_REPORT`)
  - `missingParameters`: array of `{ key, promptLabel, reason }`
  - `requiresClarification`: boolean
  - `unsupportedReason`: nullable string
- **Dependencies**: `AiIntentProvider` (Gemini structured output), `DateRangeResolver` (`Asia/Kolkata`), Zod `StructuredGoalSchema`, `AuditEngine`.
- **Internal Design**: Sanitizes input length/control characters, calls `AiIntentProvider` with bounded timeout (`15s`) and minimal category/capability metadata, validates untrusted JSON via `StructuredGoalSchema.strict()`, deterministically resolves date expressions (`last 7 days`, `October vs November`), and detects missing/ambiguous mutation targets.
- **Failure Modes**: Gemini timeout/rate limit (`AI_PROVIDER_UNAVAILABLE`), malformed JSON, prompt injection attempting to force unregistered actions or role overrides → rejected by strict Zod schema and allowlisted `intentType`.
- **Security Considerations**: Treats prompt & AI output as untrusted; system prompt forbids SQL/code/HTML; sends zero customer/payment PII; outputs are strictly bounded JSON.
- **Testing Strategy**: Deterministic unit tests with mock `AiIntentProvider` fixtures for date resolution (`Asia/Kolkata`), Zod rejection of invalid/malicious LLM JSON, and Scenarios 01–07 classification.
- **Acceptance Criteria**: `100%` of malformed LLM payloads rejected; `>= 90%` supported scenario accuracy on fixture suite; Conventional Mode unaffected when provider is offline.

### Diagram 3 — Intent Interpretation Flowchart

```mermaid
flowchart TD
  START["Raw User Objective"] --> SAN["Input Bounds & Control-Char Check"]
  SAN --> AI["Gemini Structured JSON Call (Timeout Bounded)"]
  AI -->|Provider Error / Timeout| ERR_AI["Return AI_PROVIDER_UNAVAILABLE (Conventional UI Still Works)"]
  AI -->|Raw JSON| ZOD["Strict Zod StructuredGoal Validation"]
  ZOD -->|Invalid Schema| REJ["Reject & Record AI_PARSE_FAILURE Audit"]
  ZOD -->|Valid| DATE["Deterministic Date Resolution (Asia/Kolkata)"]
  DATE --> UNSUP{"intentType == UNSUPPORTED?"}
  UNSUP -->|Yes| FAIL_UNSUP["Mark FAILED (Unsupported Objective)"]
  UNSUP -->|No| CLAR{"missingParameters non-empty?"}
  CLAR -->|Yes| PAUSE_C["Transition to AWAITING_CLARIFICATION"]
  CLAR -->|No| READY["Pass StructuredGoal to Planning Engine"]
```

---

## 2. Engine 2 — Action Registry Engine (`Layer 4/6`)

- **Purpose**: Single static, typed catalogue of all executable capabilities in IntentFlow.
- **Responsibilities**: Register typed action definitions at startup; enforce unique IDs; validate action inputs/outputs via Zod; expose capability metadata to Planner/Policy; block unregistered action lookups.
- **Inputs**: `actionId: string`, raw action `input: unknown`, execution context `{ userId, workflowId, correlationId }`.
- **Outputs**: Validated `ActionDefinition` metadata or typed validated `TOutput` from handler execution.
- **Dependencies**: `zod`, Layer 7 business service modules (`products`, `inventory`, `suppliers`, `orders`, `payments`, `sales`, `reports`).
- **Internal Design**: Static `Map<string, ActionDefinition>` populated at boot (`backend/src/actions/registry/`). Every action declares `id`, `name`, `description`, `inputSchema`, `outputSchema`, `requiredPermissions`, `preconditions`, `effects`, `dependencies`, `sideEffect`, `riskLevel`, `requiresApproval`, `cost`, `timeoutMs`, `retryPolicy`, `idempotent`, `verificationStrategy`, and `handler`.
- **Failure Modes**: Duplicate ID registration at boot (throws fatal startup config error), unknown action ID (`UNREGISTERED_ACTION`), input/output schema mismatch (`VALIDATION_ERROR`).
- **Security Considerations**: Unknown action IDs throw `UNREGISTERED_ACTION`; no `eval`, shell, raw SQL, dynamic URLs, or user-supplied handlers.
- **Testing Strategy**: Unit tests for duplicate ID rejection, Zod I/O rejection on invalid inputs/outputs, and unknown-action refusal.
- **Acceptance Criteria**: All 14 MVP actions registered with complete metadata and callable strictly through validated registry contracts.

### Action Contract (`ActionDefinition<TInput, TOutput>`)

- `id`: unique string (`<domain>.<verb>`)
- `name`, `description`
- `inputSchema`: Zod schema
- `outputSchema`: Zod schema
- `requiredPermissions`: `PermissionCode[]`
- `preconditions`: state predicate keys (`string[]`)
- `effects`: state predicate keys produced (`string[]`)
- `dependencies`: optional required predecessor action IDs
- `sideEffect`: `"READ_ONLY" | "WRITE_REVERSIBLE" | "WRITE_TRANSACTIONAL"`
- `riskLevel`: `"LOW" | "MEDIUM" | "HIGH"`
- `requiresApproval`: `boolean`
- `cost`: positive integer (`>= 1`)
- `timeoutMs`: integer
- `retryPolicy`: `{ maxRetries: number, backoffMs: number, retryableCategories: ErrorCategory[] }`
- `idempotent`: `boolean`
- `verificationStrategy`: `"RECORD_READBACK" | "FILTER_SCHEMA_CHECK" | "REPORT_ARTIFACT_CHECK"`
- `handler`: typed async function calling Layer 7 business services

### Initial 14 Registered Actions

| Action ID | Permissions | Side Effect | Risk | Approval | Cost |
|---|---|---|---|---|---|
| `products.search` | `products:read` | `READ_ONLY` | `LOW` | No | `1` |
| `products.compare` | `products:read` | `READ_ONLY` | `LOW` | No | `2` |
| `products.update_price` | `products:update_price` | `WRITE_TRANSACTIONAL` | `HIGH` | **Yes** | `4` |
| `inventory.search` | `inventory:read` | `READ_ONLY` | `LOW` | No | `1` |
| `inventory.calculate_reorder` | `inventory:read` | `READ_ONLY` | `LOW` | No | `2` |
| `suppliers.resolve` | `suppliers:read` | `READ_ONLY` | `LOW` | No | `2` |
| `purchase_orders.create_draft` | `purchase_orders:create` | `WRITE_TRANSACTIONAL` | `HIGH` | **Yes** | `4` |
| `orders.search` | `orders:read` | `READ_ONLY` | `LOW` | No | `1` |
| `payments.search` | `payments:read` | `READ_ONLY` | `MEDIUM` | No | `1` |
| `payments.analyze_failures` | `payments:read` | `READ_ONLY` | `MEDIUM` | No | `2` |
| `sales.get_summary` | `sales:read` | `READ_ONLY` | `LOW` | No | `2` |
| `sales.compare` | `sales:read` | `READ_ONLY` | `LOW` | No | `3` |
| `reports.generate` | `reports:generate` | `WRITE_REVERSIBLE` | `MEDIUM` | No | `3` |
| `reports.export` | `reports:export` | `READ_ONLY` | `LOW` | No | `1` |

*Note*: Preview generation (Approval Engine), permission checks (Permission Engine), verification (State Verification Engine), and auditing (Audit Engine) execute as mandatory workflow stages around steps rather than optional cost-bearing graph shortcuts, ensuring they can never be pruned.

- **Security**: Unknown action IDs throw `UNREGISTERED_ACTION`; no `eval`, shell, raw SQL, or user-supplied handlers. *(See Engine 2 summary above for full contract and testing criteria.)*

---

## 3. Engine 3 — Workflow Planning Engine (`Layer 4`)

- **Purpose**: Construct the minimum-cost valid workflow DAG for a validated `StructuredGoal` and authenticated user.
- **Responsibilities**: Map `StructuredGoal` to target goal predicates; filter/check candidate actions against user permissions; run bounded state-space search; detect cycles and topologically sort dependencies; emit an explainable execution plan with cost breakdown.
- **Inputs**: Validated `StructuredGoal`, authenticated user permission set, `ActionRegistry` catalog.
- **Outputs**: `WorkflowPlan { steps: PlannedStep[], totalCost: number, rationale: string, evaluatedPathsCount: number }` or `BLOCKED` / `NO_VALID_PLAN` outcome.
- **Dependencies**: `ActionRegistry`, `PermissionEngine`, `AuditEngine`.
- **Internal Design**:
  1. **State-Space Search** (BFS for uniform costs or **Dijkstra's algorithm** for non-negative integer weights) finds the lowest-cost sequence of actions transitioning from `InitialState` (`goalInputsAvailable`) to `GoalState` (`all requestedOutputs & target mutations satisfied`).
  2. **Dependency Graph & Topological Sort** orders the selected actions into an executable DAG and detects any dependency cycles (Kahn's algorithm).
  - **Search Boundaries & Determinism**: Max search depth `10` steps; max expanded states `256`; deterministic tie-breaking on equal path cost (fewer steps first, then lexicographical order of action IDs).
  - **Permission-Aware Blocking**: If any required goal action is unauthorized for the user, the planner identifies the exact missing permission and transitions the workflow to **`BLOCKED`** rather than silently omitting the user's goal or inventing an unauthorized detour.
- **Failure Modes**: Missing permission (`BLOCKED`), no reachable goal state (`NO_VALID_PLAN`), dependency cycle (`PLAN_CYCLE_ERROR`), search limit exceeded (`PLAN_BOUND_EXCEEDED`).
- **Security Considerations**: Never prunes mandatory permission, approval, verification, or audit stages to reduce cost; blocks indirect privilege escalation across multi-step plans.
- **Testing Strategy**: Unit tests verifying Dijkstra minimum-cost selection, deterministic tie-breaking, cycle detection, bounded search termination, and `VIEWER` blocking on mutating goals.
- **Acceptance Criteria**: Planner terminates in `< 50 ms`, selects optimal plans across Scenarios 01–04, and marks Scenario 05 `BLOCKED`.

### Diagram 4 — Workflow Planning Flowchart

```mermaid
flowchart TD
  GOAL["Validated StructuredGoal + User Permissions"] --> MAP["Map Goal to Required Target Predicates"]
  MAP --> AUTH{"All candidate goal actions authorized?"}
  AUTH -->|No| BLK["Mark Workflow BLOCKED + Record DENIED AuditLog"]
  AUTH -->|Yes| SEARCH["Run Bounded Dijkstra Over Action Preconditions/Effects (Max Depth 10, States 256)"]
  SEARCH -->|No Valid Path| FAIL_NP["Mark FAILED (NO_VALID_PLAN)"]
  SEARCH -->|Minimum-Cost Path Found| DAG["Build Dependency Graph + Cycle Check + Topological Sort"]
  DAG -->|Cycle Detected| ERR_CYC["Abort & Mark FAILED (PLAN_CYCLE_ERROR)"]
  DAG --> EXPLAIN["Attach Cost Breakdown, Rationale & Step List"]
```

### Diagram 5 — Example Action Dependency Graph (Scenario 02: Inventory Replenishment)

```mermaid
flowchart LR
  S1["1. inventory.search (cost: 1)"] --> S2["2. inventory.calculate_reorder (cost: 2)"]
  S2 --> S3["3. suppliers.resolve (cost: 2)"]
  S3 --> APPR["Mandatory Gate: Approval Preview (Before/After)"]
  APPR --> S4["4. purchase_orders.create_draft (cost: 4)"]
  S4 --> VER["Mandatory Gate: State Verification Readback"]
```

---

## 4. Engine 4 — Workflow Execution Engine (`Layer 6`)

- **Purpose**: Deterministically execute a validated plan in topological order with checkpoint persistence, timeouts, idempotency, and live SSE progress.
- **Responsibilities**: Persist `Workflow` and `WorkflowStep` records; enforce idempotency keys; drive step-by-step execution; re-check permissions and approval consumption before each step; enforce timeouts and safe-boundary cancellation; publish SSE events; hand off to `StateVerificationEngine`.
- **Inputs**: Persisted `Workflow` + validated `WorkflowPlan`, optional `Idempotency-Key`, authenticated `UserContext`.
- **Outputs**: Persisted `WorkflowStep` checkpoints/outputs, SSE lifecycle events, typed `ResultDescriptor[]`, terminal/verification-gated status.
- **Dependencies**: `ActionRegistry`, `PermissionEngine`, `ApprovalEngine`, `RecoveryEngine`, `StateVerificationEngine`, `AuditEngine`, Prisma ORM, SSE emitter.
- **Internal Design**:
  - Sequential step loop over `WorkflowStep` records ordered by `stepIndex`.
  - Before each step: verifies workflow is not `CANCELLED`, re-checks step permissions (`PermissionEngine`), and ensures any required `WorkflowApproval` is `APPROVED` (transitions to `CONSUMED` inside the step's transaction).
  - Persists `inputJson`, `outputJson`, `checkpointJson`, `startedAt`, `completedAt`, and emits SSE events (`step.started`, `step.succeeded`, etc.).
  - Enforces per-action timeout (`Promise.race` / `AbortController`).
- **Failure Modes**: Step handler error, action timeout, approval missing/stale, cancellation mid-workflow, server restart mid-execution.
- **Security Considerations**: Never executes unregistered actions; re-validates permissions before every consequential step; rejects duplicate `Idempotency-Key` re-runs; restricts SSE streams to workflow owner/`ADMIN`.
- **Testing Strategy**: Integration tests for end-to-end step checkpoint persistence, `Idempotency-Key` deduplication, cancellation at step boundaries, timeout enforcement, and SSE event delivery.
- **Acceptance Criteria**: Read and approved write workflows persist step checkpoints cleanly, emit ordered SSE events, and never mark `COMPLETED` before verification passes.

### Diagram 6 — Workflow Lifecycle State Machine

```mermaid
stateDiagram-v2
  [*] --> CREATED
  CREATED --> INTERPRETING
  INTERPRETING --> AWAITING_CLARIFICATION : "Missing/ambiguous params"
  AWAITING_CLARIFICATION --> PLANNING : "Clarification validated"
  AWAITING_CLARIFICATION --> CANCELLED : "User cancelled"

  INTERPRETING --> PLANNING : "Goal complete"
  INTERPRETING --> FAILED : "Parse/unsupported error"

  PLANNING --> VALIDATING : "Minimum-cost DAG built"
  PLANNING --> BLOCKED : "Missing required permission"
  PLANNING --> FAILED : "No valid plan"

  VALIDATING --> AWAITING_APPROVAL : "Contains approval-gated write"
  VALIDATING --> BLOCKED : "Policy check denied"
  VALIDATING --> EXECUTING : "Read-only / pre-approved"

  AWAITING_APPROVAL --> EXECUTING : "Approved & state revalidated"
  AWAITING_APPROVAL --> CANCELLED : "Rejected / expired / cancelled"

  EXECUTING --> VERIFYING : "All steps SUCCEEDED"
  EXECUTING --> RECOVERING : "Step FAILED"
  EXECUTING --> CANCELLED : "Safe boundary cancel"

  RECOVERING --> EXECUTING : "Safe retry / resume"
  RECOVERING --> FAILED : "Retries exhausted / non-retryable"

  VERIFYING --> COMPLETED : "Independent verification PASSED"
  VERIFYING --> RECOVERING : "Mismatch recoverable"
  VERIFYING --> FAILED : "Verification MISMATCH"

  COMPLETED --> [*]
  FAILED --> [*]
  BLOCKED --> [*]
  CANCELLED --> [*]
```

- **Step States**: `PENDING` → `RUNNING` → `SUCCEEDED` | `RETRYING` → `FAILED` | `SKIPPED` | `CANCELLED`.
- **Forbidden Transitions**: `BLOCKED` may never transition to `EXECUTING`; `AWAITING_APPROVAL` may never execute mutations before approval; `EXECUTING` may never transition directly to `COMPLETED` without passing through `VERIFYING`.
- **Restart Recovery**: On server startup, any workflow stranded in `EXECUTING` or `VERIFYING` is flagged for safe inspection/resumption from the last `SUCCEEDED` `WorkflowStep` checkpoint (never blindly re-running unverified non-idempotent writes).

---

## 5. Engine 5 — Permission Engine (`Layer 5` — `PermissionEngine` Implemented in Phase 03)

- **Purpose**: Centralized server-side authorization for users, roles, actions, and resources.
- **Responsibilities**: Load role permissions from PostgreSQL; evaluate action `requiredPermissions`; enforce resource ownership (`workflow.userId`, `report.createdByUserId`); prevent privilege escalation across multi-step workflows; record `ALLOWED`/`DENIED` audit decisions (AuditEngine integration added in Phase 12).
- **Inputs**: Authenticated `AuthenticatedUser { userId, sessionId, name, email, role, permissions }`, target `requiredPermissions[]`, optional resource ownership metadata (`resourceOwnerId`).
- **Outputs**: `{ allowed: boolean, missingPermissions: string[], reason?: string }`.
- **Dependencies**: PostgreSQL (`User`, `Role`, `RolePermission`, `Permission`), `AuditEngine`.
- **Internal Design**: Evaluates `(userId, role, permissions, action.requiredPermissions, resourceOwnerId, workflowState)`. Guarantees multi-step plans cannot escalate privilege because every action in a path is checked individually. (See Diagram 8 in `docs/SECURITY.md`).
- **Failure Modes**: Inactive user (`UNAUTHENTICATED`), missing role permission (`PERMISSION_DENIED` / workflow `BLOCKED`), ownership mismatch (`403 PERMISSION_DENIED`).
- **Security Considerations**: Never trusts client-submitted role headers or AI-emitted permission claims; enforces parity between conventional REST endpoints and workflow steps.
- **Testing Strategy**: Unit and Supertest authorization matrix tests across all 16 permissions and 3 roles (`ADMIN`, `MANAGER`, `VIEWER`), plus IDOR and multi-step escalation tests.
- **Acceptance Criteria**: `100%` of unauthorized direct API calls, IDOR requests, and unauthorized intent workflows (`Scenario 05`) are blocked and audited.

---

## 6. Engine 6 — Approval Engine (`Layer 5`)

- **Purpose**: Enforce human-in-the-loop sign-off for sensitive writes (`products.update_price`, `purchase_orders.create_draft`, manual bulk mutations).
- **Responsibilities**: Generate read-only before/after previews; compute cryptographic hashes over parameters and record snapshots; persist expiring `WorkflowApproval` records; verify ownership, expiry, RBAC, and snapshot freshness on decision; atomically consume approval inside the execution transaction.
- **Inputs**: Validated mutating step plan, target entity IDs/filters, authenticated `UserContext`, approval decision `{ approvalId, decision, comment }`.
- **Outputs**: `WorkflowApproval` record + `MODIFICATION_PREVIEW` descriptor; `CONSUMED` approval lock or `409 CONFLICT_STALE_STATE` / `410 APPROVAL_EXPIRED`.
- **Dependencies**: Layer 7 read services, PostgreSQL (`WorkflowApproval`, `Product`, `Inventory`), `PermissionEngine`, `AuditEngine`.
- **Internal Design**:
  1. Computes deterministic dry-run preview (`affectedCount`, `before` vs `after` values per record).
  2. Computes `payloadHash` (SHA-256 of canonical action input) and `snapshotHash` (SHA-256 of affected record IDs + current `version`/values).
  3. Persists `WorkflowApproval` (`status = PENDING`, `expiresAt = now + 15m`).
  4. On `POST /workflows/:id/approve`: checks ownership, non-expiration, re-checks RBAC, recomputes `snapshotHash` against current DB state, and atomically marks `CONSUMED` inside the mutation transaction. If records changed since preview, rejects with `409 CONFLICT_STALE_STATE` and regenerates a fresh preview.
- **Failure Modes**: Approval expired (`410`), concurrent DB edit invalidating `snapshotHash` (`409`), duplicate approval submission (`409`), user rejection (`CANCELLED`).
- **Security Considerations**: Zero mutations occur while `PENDING`; approval is strictly bound to `(userId, actionId, payloadHash, snapshotHash)` and single-use `CONSUMED` atomicity.
- **Testing Strategy**: Integration & security tests for Scenarios 02 & 03, concurrent price modification triggering `409`, expired approval `410`, and duplicate replay blocking.
- **Acceptance Criteria**: No consequential write executes without an active, matching, unconsumed human approval.

### Diagram 9 — Human Approval Sequence

```mermaid
sequenceDiagram
  actor U as "Authorized User"
  participant APP as "Approval Engine"
  participant DB as "PostgreSQL"
  participant EXE as "Execution Engine"

  APP->>DB: "Read target records (IDs, prices/stock, versions)"
  APP->>APP: "Compute before/after preview + payloadHash + snapshotHash"
  APP->>DB: "Insert WorkflowApproval (PENDING, expiresAt)"
  APP-->>U: "Show exact affected records & before/after diff"

  U->>APP: "POST /workflows/:id/approve (approvalId + CSRF)"
  APP->>DB: "Verify PENDING, userId == owner, now < expiresAt"
  APP->>DB: "Re-read target versions & recompute snapshotHash"
  alt Snapshot changed or expired
    APP-->>U: "409 CONFLICT / 410 EXPIRED — Re-approval required"
  else Valid & fresh
    APP->>EXE: "Run inside DB transaction: mark CONSUMED + apply mutation"
    EXE-->>U: "Proceed to State Verification"
  end
```

---

## 7. Engine 7 — Clarification Engine (`Layer 3/6`)

- **Purpose**: Handle missing or ambiguous parameters (Scenario 07: *"Change the price of the serum"* matching multiple serums and missing percentage/amount) without guessing mutation parameters.
- **Responsibilities**: Detect unresolved parameters or multi-match entity ambiguity; pause workflow in `AWAITING_CLARIFICATION`; persist candidate options and partial goal; validate user clarification responses via Zod; merge resolved parameters and resume planning.
- **Inputs**: Partial `StructuredGoal`, candidate entity matches from Layer 7 search, user clarification payload `{ answers: Record<string, unknown> }`.
- **Outputs**: Persisted `clarificationPrompt` / `clarificationMetaJson`, `CLARIFICATION` result descriptor, or merged complete `StructuredGoal` ready for `PLANNING`.
- **Dependencies**: `IntentEngine`, `ProductsService` (read-only candidate lookup), `PlannerEngine`, `AuditEngine`.
- **Internal Design**: Persists partial `StructuredGoal` + candidate options in `Workflow.clarificationMetaJson`, sets status `AWAITING_CLARIFICATION`, renders a focused form/prompt in the UI, validates the user's clarification via Zod on `POST /workflows/:id/clarify`, merges resolved values, and transitions to `PLANNING`.
- **Failure Modes**: Invalid clarification answers (`400 VALIDATION_ERROR`), user cancellation (`CANCELLED`), non-owner clarification attempt (`403 PERMISSION_DENIED`).
- **Security Considerations**: Enforces workflow ownership on `/clarify`; validates clarification values strictly with Zod before re-entering planning.
- **Testing Strategy**: Unit and integration tests for Scenario 07 multi-serum disambiguation, missing percentage prompting, invalid answer rejection, and safe resumption into `AWAITING_APPROVAL`.
- **Acceptance Criteria**: Ambiguous mutation requests never guess target IDs or percentages and pause/resume cleanly via `/clarify`.

---

## 8. Engine 8 — Recovery Engine (`Layer 6/8`)

- **Purpose**: Classify failures and apply bounded, idempotency-safe recovery.
- **Responsibilities**: Classify runtime errors into canonical categories; decide retry eligibility based on error category + action idempotency/read-back; execute bounded exponential backoff; preserve prior `SUCCEEDED` steps; govern demo-only controlled failure injection.
- **Inputs**: Thrown error/timeout from `WorkflowStep`, `ActionDefinition.retryPolicy`, current `attemptCount`, `ENABLE_FAILURE_INJECTION` config.
- **Outputs**: Classified `ErrorCategory`, recovery decision (`RETRY | RE_APPROVE | FAIL | BLOCK`), updated `WorkflowStep` status (`RETRYING` or `FAILED`), `AuditLog` event.
- **Dependencies**: `StateVerificationEngine` (read-back check when mutation outcome is uncertain), `AuditEngine`, Prisma ORM.
- **Internal Design**:
  - **Failure Categories & Policies**:
    - `TRANSIENT_NETWORK` / `TIMEOUT` / `SERVICE_UNAVAILABLE`: Retry only if `action.idempotent === true` (or after read-back confirms state wasn't already mutated), up to `maxRetries` (default `2`) with exponential backoff (`500 ms`, `1500 ms`).
    - `DB_CONFLICT` (`version` mismatch): Abort mutation, refresh preview/re-approval rather than blind retry.
    - `VALIDATION_ERROR` / `PERMISSION_DENIED` / `UNSUPPORTED_OPERATION`: Non-retryable; transition immediately to `FAILED` or `BLOCKED`.
    - `VERIFICATION_MISMATCH`: Non-silent failure; record evidence mismatch and expose status.
    - `AI_PROVIDER_FAILURE`: Surface clean degraded notice; conventional UI unaffected.
  - **Controlled Demo Failure Injection**: Controlled strictly by `ENABLE_FAILURE_INJECTION=true` (disabled by default in production) + explicit request flag `simulateFailure: "REPORT_TRANSIENT"` (used for Scenario 06). Injects a single transient failure on `reports.generate` attempt #1, allowing attempt #2 to succeed while preserving earlier `SUCCEEDED` steps (`payments.search`, `payments.analyze_failures`).
- **Failure Modes**: Retry budget exhausted, non-idempotent uncertain write (escalates to `FAILED` after read-back rather than risking duplicate mutation).
- **Security Considerations**: Failure injection disabled by default in production (`ENABLE_FAILURE_INJECTION=false`); error messages sanitized before client exposure.
- **Testing Strategy**: Unit tests for all error classifications and retry budgets; integration test for Scenario 06 verifying step 1–2 reuse and attempt #2 recovery.
- **Acceptance Criteria**: Transient report failure recovers within `maxRetries = 2` with full retry history audited; non-retryable errors fail fast.

### Diagram 10 — Failure Recovery Flowchart

```mermaid
flowchart TD
  FAIL["Step Failure Detected"] --> CLASS["Classify Error Category"]
  CLASS --> RETRYABLE{"Retryable category AND (idempotent OR read-back confirms safe)?"}
  RETRYABLE -->|No| TERM_F["Mark Step FAILED -> Workflow FAILED + AuditLog"]
  RETRYABLE -->|Yes| BUDGET{"attemptCount < maxRetries?"}
  BUDGET -->|No| TERM_F
  BUDGET -->|Yes| BACKOFF["Mark Step RETRYING + Exponential Backoff + Checkpoint"]
  BACKOFF --> REEXEC["Re-execute Step (Reuse Prior SUCCEEDED Steps)"]
```

---

## 9. Engine 9 — State Verification Engine (`Layer 8`)

- **Purpose**: Independently confirm that executed actions achieved their intended real-world DB/report outcome before marking `COMPLETED`.
- **Responsibilities**: Select verification strategy per executed step; execute independent read-back queries or artifact checksum/filter checks; compare actual state against expected post-conditions; block `COMPLETED` on mismatch and persist verification evidence.
- **Inputs**: Executed `Workflow`, `WorkflowStep` outputs, expected post-mutation targets/filters.
- **Outputs**: `VerificationResult { status: "PASSED" | "MISMATCH", evidenceJson: object, checkedAt: Date }`.
- **Dependencies**: Layer 7 read queries / Prisma ORM, `Report` artifact store, `AuditEngine`.
- **Internal Design** (Strategies):
  - `RECORD_READBACK` (writes): Independently query affected `Product.priceInr` or `PurchaseOrder` + `PurchaseOrderItem` rows from PostgreSQL and assert exact equality with expected post-mutation values.
  - `FILTER_SCHEMA_CHECK` (reads): Validate returned dataset conforms to schema, requested filters (e.g., `status = FAILED`, `amountInr > 5000`, IST date range), and non-contradictory aggregates.
  - `REPORT_ARTIFACT_CHECK` (reports): Verify `Report` row exists, `checksumSha256` matches stored CSV content, `rowCount` matches filtered records, and download endpoint is accessible to owner.
- **Failure Modes**: Read-back value mismatch, missing report row/checksum drift, unexpected DB read failure (`VERIFICATION_MISMATCH` → workflow transitions to `FAILED`, never `COMPLETED`).
- **Security Considerations**: Verification queries run independently against PostgreSQL rather than trusting action return payloads or client state.
- **Testing Strategy**: Unit and integration tests covering `PASSED` verification on Scenarios 01–04/06/07 and simulated post-write drift forcing `MISMATCH -> FAILED`.
- **Acceptance Criteria**: `100%` of verification pass/mismatch test cases classified accurately; zero workflows reach `COMPLETED` without `verificationStatus = PASSED`.

### Diagram 11 — State Verification Flowchart

```mermaid
flowchart TD
  EXEC_DONE["All Planned Steps SUCCEEDED"] --> V_TYPE{"Select Verification Strategy"}
  V_TYPE -->|Write Action| READBACK["Independent PostgreSQL Query on Affected IDs"]
  V_TYPE -->|Read/Analytics| FILTER_CHK["Validate Output Schema & Filter Conformance"]
  V_TYPE -->|Report Action| ART_CHK["Verify Report Record, Row Count & SHA-256 Checksum"]
  READBACK --> MATCH{"Actual State == Expected State?"}
  FILTER_CHK --> MATCH
  ART_CHK --> MATCH
  MATCH -->|Yes| PASS["Set verificationStatus=PASSED -> Workflow COMPLETED + Audit"]
  MATCH -->|No| MISMATCH["Set verificationStatus=MISMATCH -> Workflow FAILED + Expose Mismatch"]
```

---

## 10. Engine 10 — Audit Engine (`Layer 9`)

- **Purpose**: Append-only persistence of every significant workflow, security, and verification event.
- **Responsibilities**: Record lifecycle, intent, planning, permission, approval, execution, retry, verification, and terminal events; redact sensitive fields; support role-scoped audit queries (`ADMIN` global, owner per-workflow).
- **Inputs**: `AuditEventInput { workflowId?, userId?, correlationId, eventType, actorRole?, actionId?, targetEntity?, targetId?, outcome, details }`.
- **Outputs**: Persisted immutable `AuditLog` row in PostgreSQL.
- **Dependencies**: Prisma ORM (`AuditLog`), redaction utility.
- **Internal Design**: `AuditEngine.record(...)` writes append-only `AuditLog` rows (both inside mutation transactions for atomic business/audit consistency and as standalone events for denied/blocked attempts). Exposes no `update` or `delete` service methods. Applies strict field allowlisting/redaction so secrets, tokens, passwords, and unnecessary PII are never logged.
- **Failure Modes**: Audit write failure inside a mutation transaction rolls back the entire transaction; standalone security audit write failure logs a high-severity structured error with `correlationId`.
- **Security Considerations**: Enforces strict secret/PII redaction; restricts global `/api/v1/audit-logs` to `ADMIN` (`audit:read_all`).
- **Testing Strategy**: Integration tests verifying audit records exist for Scenarios 01–07 (including `DENIED` on Scenario 05), confirming zero leaked secrets/JWTs, and enforcing `ADMIN`-only global query access.
- **Acceptance Criteria**: Every workflow lifecycle transition, security denial, approval decision, retry, and verification result produces a redacted `AuditLog` entry.
