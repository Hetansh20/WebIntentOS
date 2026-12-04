# WORKFLOW PLANNER ARCHITECTURE (`Phase 08`)

IntentFlow separates **Intent Interpretation** (Phase 07), **Deterministic Workflow Planning** (Phase 08), and **Workflow Execution** (Phase 09+).

## 1. Core Components (`backend/src/engines/planner/`)

| Module | Responsibility |
|---|---|
| `goal-decomposer.ts` | Decomposes validated `NormalizedIntent` objectives, `subObjectives`, and `requestedOutputs` into scoped `PlanningGoal[]` using `ACTION_FACT_TYPES` and `buildCanonicalScope`. |
| `initial-state.builder.ts` | Constructs initial abstract `PlanningState` strictly from verified interpretation-time entities (`PRODUCTS_RESOLVED`, `SUPPLIERS_RESOLVED`, `REPORT_GENERATED`). Never pre-populates execution or approval facts. |
| `action-grounder.ts` | Grounds registered public action metadata (`registry.list()`) into typed `GroundedActionCandidate`s bound to canonical scopes and Zod-compatible inputs. |
| `action-eligibility.ts` & `precondition-evaluator.ts` | Enforces static + dynamic permissions, data preconditions, no-progress pruning, and treats `SECURITY_APPROVAL` (`BUSINESS_CHANGE_APPROVED`) as a future execution obligation rather than forging approval. |
| `effect-applier.ts` & `state-key.ts` | Pure immutable symbolic state transition and SHA-256 canonical state identity preserving domain, scope, completeness, qualifiers, and approval obligations. |
| `dijkstra-search.ts` & `priority-queue.ts` | Binary min-heap Dijkstra search over the finite abstract planning state graph with deterministic tie-breaking and bounded search limits. |
| `alternative-plans.ts` | Bounded discovery of genuine alternative valid paths (by excluding individual steps from the optimal path and re-running bounded Dijkstra). |
| `dependency-graph.ts` | Builds `PlanStep[]`, `PlanEdge[]`, typed `SymbolicBinding[]`, and validates acyclicity via Kahn's topological sort. |
| `plan-hash.ts` | Deterministic SHA-256 over semantic plan content (`workflowId`, `objectiveType`, `referenceTimestampIso`, `registryVersion`, `goals`, `steps`, `edges`, `totalCost`, `approvalRequirements`). |
| `plan-validator.ts` | Independent `PlanValidator` re-verifying schema, intent compatibility, action versions, Kahn's acyclicity, bindings, permissions, approvals, cost sum, and symbolic goal coverage. |
| `planner.engine.ts` | Orchestrates DB session/ownership/permission revalidation, intent re-validation, search, validation, and returns `PlanWorkflowResult` without ever invoking `registry.execute`. |

## 2. Planning API & Persistence (`backend/src/modules/workflows/`)

- Endpoint: `POST /api/v1/workflows/:workflowId/plan`
- Security: `requireAuth` (`HttpOnly` JWT + `AuthSession`), `requireCsrf` (`X-CSRF-Token`), `requirePermission("workflows:create")`, strict `workflowId` UUID validation, workflow ownership enforcement, and post-search authorization revalidation.
- Persistence: Transactional update (`workflows.repository.ts`) with optimistic concurrency (`version` + `status IN ('PLANNING', 'AWAITING_APPROVAL')`), `Workflow.planJson`, `Workflow.totalPlannedCost`, `PENDING` `WorkflowStep` rows (`outputJson: null`, `startedAt: null`, `completedAt: null`), and `AuditLog` entries.
- State Transitions:
  - Approval-required mutations (`products.update_price`, `purchase_orders.create_draft`) -> `AWAITING_APPROVAL`
  - Read/analysis/report plans -> `VALIDATING` (prepared & validated, awaiting Phase 09 execution)
  - Permission denied -> `BLOCKED`
  - Search exhaustion/truncation -> `FAILED`
