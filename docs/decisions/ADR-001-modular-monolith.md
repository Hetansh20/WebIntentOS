# ADR-001: Modular Monolith Architecture Over Microservices

- **Status**: Accepted (Planned for Phase 01+)
- **Date**: 2026-12-02

## Context
IntentFlow must deliver a full-stack business application, RBAC security, deterministic workflow orchestration, ACID financial updates, live progress streaming, and deployment within a 4-day individual hackathon (`Dec 2–6, 2026`).

## Decision
Build IntentFlow as a **9-layer Modular Monolith** in TypeScript (`frontend/`, `backend/`, `packages/shared/`) backed by a single PostgreSQL database and Express HTTP/SSE runtime, without Redis, Kafka, Kubernetes, or separate microservices.

## Alternatives Considered
1. **Microservices + Message Broker (Kafka/RabbitMQ + Redis)**: High operational overhead, distributed transaction complexity, and fragile deployment within 4 days.
2. **Serverless Functions Only**: Poor fit for persistent long-lived SSE workflow streams and cold-start latency during live demonstrations.

## Rationale
- Enables single-database ACID `prisma.$transaction` across business writes, `WorkflowApproval` consumption, `WorkflowStep` checkpoints, and `AuditLog` persistence.
- Enforces clean architectural boundaries through TypeScript module isolation rather than network hops.
- Simplifies local Docker Compose setup and cloud deployment.

## Consequences
- Single Express process handles REST APIs, planning, sequential execution, and SSE streams.
- Shared `packages/shared` contracts eliminate schema drift between frontend and backend.

## Known Trade-Offs
- In-memory rate limiting and single-process SSE fan-out assume one backend instance for the MVP; multi-instance horizontal scaling post-MVP would require a shared pub/sub and rate-limit store.
