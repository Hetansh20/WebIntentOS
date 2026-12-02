# ADR-002: Custom Deterministic Workflow Engine Over LangChain / LangGraph

- **Status**: Accepted (Planned for Phases 06–11)
- **Date**: 2026-12-02

## Context
The official `SNH-WD-05` problem statement requires dynamic shortest-valid-workflow construction, permission validation, failure recovery, state verification, and an auditable trail, without behaving like a generic chatbot wrapper.

## Decision
Implement a **custom TypeScript Action Registry (`14` actions), bounded BFS/Dijkstra Workflow Planner, Topological Executor, Approval Engine, Recovery Engine, and State Verification Engine**, explicitly excluding LangChain, LangGraph, and autonomous open-ended agent loops.

## Alternatives Considered
1. **LangChain / LangGraph Agent Loop**: Heavy abstraction, non-deterministic tool-calling loops, harder to prove minimum-cost optimality and strict RBAC/verification guarantees during judging.
2. **Hardcoded Intent-to-Switch-Case Mapping**: Deterministic, but fails to demonstrate genuine graph planning, dependency resolution, cost optimization, and reusable extensibility.

## Rationale
- State-space search (Dijkstra/BFS) over explicit preconditions, effects, and integer costs gives a **testable definition of optimality** (`WorkflowSpec` / `PROJECT_SPEC.md`).
- Full ownership over every transition (`CREATED -> ... -> VERIFYING -> COMPLETED`) makes security, checkpoints, and recovery completely transparent and explainable.

## Consequences
- Engineering team writes and tests all 10 engines directly in TypeScript (`Phases 06–12`).
- Every new capability must explicitly declare Zod schemas, preconditions, effects, permissions, and verification strategy.

## Known Trade-Offs
- Planning operates strictly within the bounded registered action space rather than performing open-ended web browsing or arbitrary multi-tool reasoning.
