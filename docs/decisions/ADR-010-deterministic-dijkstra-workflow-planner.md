# ADR-010: Deterministic Dijkstra Workflow Planner & Scoped State-Space Search

**Date**: 2026-12-04  
**Status**: Accepted  
**Phase**: `08` — Workflow Planning and Optimization

## Context

Phase 07 produces a server-validated `NormalizedIntent` (`READY_FOR_PLANNING`). Phase 08 must convert that intent into a validated, cost-optimal, auditable execution plan without calling Gemini, without mutating business data, and without bypassing RBAC or approval gates.

## Decision

1. **Custom Bounded Dijkstra over Scoped Abstract States**: Implement `runDijkstraSearch` (`backend/src/engines/planner/dijkstra-search.ts`) using a binary min-heap (`MinPriorityQueue`) over canonical SHA-256 state keys (`state-key.ts`) encoding `(facts, approvalObligations)` with domain/scope/completeness distinctions.
2. **Action Registry Metadata Reuse**: Ground candidates directly from `registry.list()` (`PublicActionMetadata`) and `ActionCost.totalCost`, never exposing private handlers or calling `registry.execute`.
3. **Separate Approval & Execution Obligations**: `SECURITY_APPROVAL` preconditions (`BUSINESS_CHANGE_APPROVED`) are preserved as `requiresFutureApproval: true` and `approvalRequirements`, transitioning approval-required workflows to `AWAITING_APPROVAL` and non-mutating plans to `VALIDATING` (never `EXECUTING` or `COMPLETED`).
4. **Independent Plan Validation & Optimistic Persistence**: `PlanValidator` (`plan-validator.ts`) independently verifies schema, Kahn's topological sort acyclicity, bindings, permissions, cost sum, and symbolic goal coverage before `WorkflowsRepository` persists `planJson` and `PENDING` `WorkflowStep` rows transactionally with optimistic `version` locking.

## Consequences

- Planning is 100% deterministic, reproducible, and testable offline without AI calls.
- Optimality is accurately classified as `PROVEN_WITHIN_SUPPORTED_GRAPH` only when no search bound truncated transitions.
- Phase 09 (execution) and Phase 10 (approval consumption) remain cleanly isolated.
