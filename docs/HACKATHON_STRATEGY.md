# IntentFlow — Hackathon Evaluation Strategy (`HACKATHON_STRATEGY.md`)

**Event**: SpectoV National Hackathon 2026 (SNH'26) — Web Development Track (`SNH-WD-05`)  
**Submission Deadline**: December 6, 2026

---

## 1. Alignment With Official SNH'26 Judging Weights

| Judging Criterion | Weight | How IntentFlow Earns Full Marks |
|---|---|---|
| **Technical Implementation** | **25%** | Clean 9-layer TypeScript modular monolith; normalized PostgreSQL + Prisma schema; custom 14-action registry; deterministic Dijkstra planner + topological executor; SSE live streaming; independent state verification; classified failure recovery. |
| **Innovation & Originality** | **20%** | Rather than claiming AI agents are newly invented, IntentFlow contributes a **strictly bounded, verifiable, cost-optimal execution layer** where an LLM interprets intent while deterministic algorithms own planning, RBAC, human-approval hash binding, and post-write verification. |
| **Problem Solving & Impact** | **20%** | Directly eliminates multi-page admin choreography (menu → filter → calculate → export/update) while preventing dangerous unverified AI mutations—quantified honestly via Manual vs. Intent step and time benchmarks. |
| **User Experience** | **15%** | Cohesive dark enterprise dashboard (`#0B1120` / `#6366F1`), Dual Mode (Conventional vs. Intent), `Ctrl+K` command bar, live `@xyflow/react` workflow graph, transparent before/after approval diffs, and accessible typed result cards. |
| **Scalability & Feasibility** | **10%** | Action Registry decouples workflow mechanics from domain services so new domains (ERP/CRM/DevOps) plug in without rewriting the planner; provider abstraction isolates Gemini; clean Docker + Vercel + managed PostgreSQL deployment. |
| **Presentation & Demonstration** | **10%** | Reproducible 6-part live demo script covering: (1) Manual baseline vs. Scenario 01, (2) Scenario 02 PO approval, (3) Scenario 03 price update + verification, (4) Scenario 05 Viewer block + audit, (5) Scenario 06 failure recovery, (6) Scenario 07 clarification. |

---

## 2. Execution Discipline Within 4-Day Build Window (`Dec 2–6`)

1. **Vertical Slice First**: Prioritize completing Phases `01`–`13` (P0 core) cleanly before investing time in P1 polish (`Phase 14`).
2. **Evidence Over Claims**: Every metric in the final presentation and video must come directly from Phase 15 test & benchmark outputs run against live seeded PostgreSQL.
3. **Full Transparency**: Disclose Google Antigravity and Gemini API usage clearly per SNH'26 rules (`THIRD_PARTY_DISCLOSURE.md`).
