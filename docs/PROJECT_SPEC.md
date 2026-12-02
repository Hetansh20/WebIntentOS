# IntentFlow — Project Specification (`PROJECT_SPEC.md`)

**Owner**: Product Vision, Challenge Alignment, Scope, and System Boundaries  
**Status**: Planned (Phase 00)

---

## 1. Executive Summary

**IntentFlow** (*"From human intent to verified action."*) is an intent-native business operating platform built for **SpectoV National Hackathon 2026 (SNH'26)** under the Web Development track (**Problem Statement ID: `SNH-WD-05` — WebIntentOS: Intent-Based Web Navigation**).

Conventional web software forces humans to translate their business goals into manual UI choreography: opening menus, switching pages, entering filters, exporting intermediate datasets, computing updates, and submitting multiple forms. IntentFlow reverses that paradigm. Users express high-level operational objectives in natural language, and the platform dynamically plans, authorizes, executes, recovers, verifies, and audits the shortest valid workflow across real PostgreSQL-backed application state.

---

## 2. Official Challenge Alignment

> **External Verification Note**: General SNH'26 details (individual participation, online format, Web Development track, `2026-12-01`–`2026-12-06` timeline, originality, and third-party/AI disclosure rules) were verified via web search references to `snh.hiringspectov.com`. The verbatim text of `https://snh.hiringspectov.com/tracks/web-dev/` (`SNH-WD-05`) and `https://snh.hiringspectov.com/rules/` could not be directly retrieved via search index; therefore, the `SNH-WD-05` challenge requirements below reflect the official problem statement requirements summarized in the Phase 00 brief, separated cleanly from IntentFlow's proposed design decisions.

| Challenge Aspect | Official Specification (`SNH-WD-05`) | IntentFlow Design Response |
|---|---|---|
| Core Problem | Users think in goals (compare products, diagnose failed payments, prepare reports), while websites force menu → page → search → filter → navigate → export. | Provide an **Intent Mode** alongside **Conventional Mode** over identical backend business services. |
| Core Constraint | *"The system must not simply be a chatbot overlay. It should manipulate the actual application state."* | Every workflow executes allowlisted backend actions backed by transactional PostgreSQL operations. |
| Optimality | *"Dynamically constructs the shortest valid interaction workflow."* | Deterministic BFS/Dijkstra search over registered actions using explicit step cost & permission constraints within the supported action space (not universal arbitrary-website navigation). |
| Required Capabilities | Intent understanding, executable action conversion, permission validation, workflow construction, authorized execution, failure detection, recovery/clarification, auditable trail. | Dedicated 10-engine backend pipeline with persistent workflow/step checkpoints and `AuditLog`. |
| Expected Output | Functional web app demonstrating interpretation, workflow generation, permission validation, API execution, state verification, failure handling, and action history. | Interactive **Intent Workspace** with live `@xyflow/react` execution graph, before/after approval previews, verification evidence, and audit inspection. |

---

## 3. Target Users & Personas

IntentFlow demonstrates multi-role enterprise governance across three RBAC roles over a synthetic e-commerce and business administration environment:

1. **Administrator (`ADMIN`)**: Full operational oversight—manages products, pricing modifications, inventory, suppliers, orders, payment investigations, purchase order drafts, reports, and system-wide workflow/audit history.
2. **Operations Manager (`MANAGER`)**: Day-to-day fulfillment and stock control—inspects products, orders, inventory, and permitted payments; updates inventory; creates purchase order drafts; generates reports; inspects own workflows. Blocked from bulk price changes and global audit administration.
3. **Business Viewer (`VIEWER`)**: Read-only analyst—views products, inventory, permitted order summaries, aggregate sales analytics, and read-only reports; inspects own workflows. Blocked from restricted payment details and any state-mutating workflows.

---

## 4. Demonstration Environment (Business Domain)

To make intent execution concrete and verifiable, IntentFlow embeds a complete business administration domain:

- **Catalog & Pricing**: Products, categories (including *Premium Skincare*), price updates.
- **Inventory & Supply Chain**: Stock levels, reorder thresholds, supplier resolution, purchase order drafts.
- **Orders & Payments**: Customer orders, order line items, payment statuses (`SUCCEEDED`, `FAILED`, `PENDING`, `REFUNDED`), failure reasons.
- **Analytics & Reporting**: Sales summaries, period comparisons (e.g., October vs. November 2026), CSV report generation and controlled downloads.
- **Governance**: Workflow execution history, approval queues, and append-only audit trail.

All records reside in PostgreSQL and use realistic, deterministic synthetic Indian e-commerce data formatted in INR (`₹`, `Asia/Kolkata` timezone).

---

## 5. Product Principles

1. **Intent-Native Interaction**: Minimize manual multi-page navigation while preserving Conventional Mode as an honest baseline.
2. **Real Execution**: No mocked success responses; business mutations persist in PostgreSQL.
3. **Deterministic Control**: Gemini converts language into structured JSON; deterministic TypeScript engines handle planning, policy, execution, and verification.
4. **Security by Design**: Server-side RBAC, allowlisted actions, parameter validation, and zero trust in LLM outputs.
5. **Explainability**: Expose detected intent, extracted parameters, candidate path costs, selected workflow graph, permission checks, and verification results.
6. **Human-in-the-Loop**: Consequential writes pause for explicit, parameter-bound human approval with before/after previews.
7. **Verifiable Completion**: Never equate HTTP 200 with objective completion; independently re-query/validate target state before marking `COMPLETED`.
8. **Auditability**: Persist an application-level append-only log of all workflow lifecycle, policy, approval, failure, and verification events.
9. **Graceful Degradation**: Conventional Mode and direct REST APIs remain usable even if the Gemini API is unreachable.
10. **Domain Reusability**: Business modules plug into the core engine via the typed Action Registry, laying a foundation for future domains (ERP, CRM, DevOps, university portals) outside MVP scope.

---

## 6. MVP Scope & Prioritization

### P0 — Mandatory MVP Scope

- JWT HttpOnly cookie authentication + CSRF protection + `ADMIN`/`MANAGER`/`VIEWER` RBAC (16 permissions).
- Normalized PostgreSQL database with Prisma migrations and deterministic synthetic seed (~100 products, 10 categories, ~200 customers, ~500 orders/payments, ~15 suppliers).
- Conventional Mode admin UI (12 pages) + Global Intent Command Bar + Intent Workspace.
- 14 typed actions in the Action Registry backed by shared Layer 7 business services.
- Gemini structured intent interpretation + deterministic BFS/Dijkstra workflow planner + topological executor + SSE live progress stream.
- Human approval workflow (with stale-approval protection), interactive clarification loop, classified failure recovery (plus clearly labelled failure-injection demo toggle), independent state verification, and append-only audit logs.
- Support for Demonstration Scenarios 01, 02, 03, 05, 06, 07 (priority) and Scenario 04.
- Automated unit, integration, security, and E2E tests + working cloud/Docker deployment.

### P1 — Competitive Differentiators (Build After P0 Vertical Slice)

- Side-by-side Manual vs. Intent interaction step/time comparison view.
- Explainable workflow optimization breakdown (evaluated paths vs. chosen minimum-cost path).
- Saved and reusable workflow templates (`SavedWorkflow`) and benchmark records (`WorkflowBenchmark`).
- Keyboard-accessible global command palette (`Ctrl+K` / `Cmd+K`) with role-aware suggested objectives.

### P2 — Future Enhancements (Post-Hackathon)

- Voice input, multilingual intents, multi-provider AI routing, external SaaS connectors, multi-tenancy, scheduled workflows, parallel DAG execution, and embeddable IntentFlow SDK.

### Explicitly Out of Scope

- Public customer storefront, real payment gateway integration, real bank/card data, live external supplier EDI ordering, arbitrary cross-site browser automation, unrestricted computer-use agents, AI-generated raw SQL execution, foundation model training, mobile apps, Kubernetes, or microservices.

---

## 7. Definition of Workflow Optimality (Testable)

IntentFlow does **not** claim universal shortest-path optimization across arbitrary external websites. Within IntentFlow's bounded application action space $\mathcal{A}$:

- Each registered action $a \in \mathcal{A}$ has a deterministic positive cost $c(a) > 0$ (representing interaction/compute/mutation overhead) and explicit preconditions/effects.
- A workflow plan $P = (a_1, a_2, \dots, a_k)$ is **valid** for user $u$ and structured goal $G$ if and only if:
  1. Every action $a_i$ is in the allowlisted registry and authorized for $u$.
  2. All preconditions of $a_i$ are satisfied by the initial state plus cumulative effects of preceding steps.
  3. All goal predicates in $G$ are satisfied upon completion.
  4. Mandatory policy controls (permission validation, approval gates for mutations, state verification, and audit logging) remain intact.
- $P^*$ is **optimal** within IntentFlow when it achieves the minimum total action cost $\sum_{a \in P^*} c(a)$ among all valid plans for $(u, G)$, with deterministic lexicographical tie-breaking on equal cost.
