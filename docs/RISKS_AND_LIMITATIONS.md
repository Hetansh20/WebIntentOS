# IntentFlow — Risks, Assumptions, and Limitations (`RISKS_AND_LIMITATIONS.md`)

**Owner**: Honest Risk Register, Unverified Assumptions, and System Boundaries  
**Status**: Phases 00–04 Verified Baseline (`ADR-007` Confirmation & DB-Report Boundaries Added)

---

## 1. Technical & Schedule Risks

| ID | Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|---|
| `RSK-01` | **Compressed 4-day timeline (`Dec 2–6`)** across 18 phases | High | High | Execute P0 vertical slice cleanly (`01`–`13`, `15`–`17`); defer `Phase 14` (P1) if schedule tightens; keep Action Registry at 14 well-tested actions. |
| `RSK-02` | **Gemini API latency, quota, or schema drift** during live judging | Medium | High | Provider abstraction with deterministic fixture mode for automated tests, strict Zod validation, `15s` timeout, and fully functional Conventional Mode fallback. |
| `RSK-03` | **Cross-origin cookie blocking (`Vercel` → backend host)** in strict browsers | Medium | High | Prefer same-site Vercel `/api/*` proxy rewrite in Phase 16, or `SameSite=None; Secure` HTTPS with explicit CORS + CSRF header verification. |
| `RSK-04` | **SSE buffering by reverse proxies** in cloud deployment | Medium | Medium | Emit `X-Accel-Buffering: no`, `Cache-Control: no-cache`, `15s` heartbeats, and initial state snapshot on connect + `Last-Event-ID` support. |
| `RSK-05` | **Stale approvals or duplicate mutations** during demo clicks | Low | High | `Idempotency-Key` uniqueness, `snapshotHash` + `version` optimistic lock, atomic `APPROVED -> CONSUMED` transition inside `$transaction`. |
| `RSK-06` | **Dev-CLI transitive advisory `GHSA-7589-6fvf-x4pw` (`effect <=3.22.0`)** under `@prisma/config@7.10.1` | **Mitigated (Closed via Override)** | Low | Remediated via scoped root `package.json` override (`"@prisma/config": { "effect": "3.22.6" }`, verified by `npm ci`, isolated Prisma 7 migration/client tests, and `0` audit vulnerabilities; see `ADR-005` and `RSK_06_REMEDIATION_REPORT.md`). Remove override once Prisma updates upstream. |

---

## 2. Explicit Assumptions

1. A PostgreSQL 15+ database (local Docker Compose during dev, managed cloud PostgreSQL in Phase 16) and a valid `GEMINI_API_KEY` will be available starting Phases 01/07.
2. Evaluators will access the deployed web app over modern HTTPS browsers with cookies enabled.
3. Business datasets are synthetic; `Asia/Kolkata` (`IST`) and `INR (₹)` are fixed as the demo operational locale.

---

## 3. Honest Architectural Limitations

1. **Bounded Action Space (Not Universal Web Navigation)**: IntentFlow plans optimal workflows over its registered application actions (`14` actions in MVP), not arbitrary third-party websites.
2. **Sequential Execution Priority**: MVP executes steps sequentially in topological order rather than distributed parallel worker queues.
3. **No Cryptographic Audit Immutability**: `AuditLog` uses application-level append-only rules in PostgreSQL rather than external WORM storage or cryptographic hash chaining.
4. **Prompt Injection Boundary**: Strict schemas and RBAC prevent prompt injection from executing unregistered actions or unauthorized writes, but an adversarial prompt could still misdirect a user's own permitted read query.
5. **Simulated External Side Effects**: Purchase orders remain local `DRAFT` records and payments are synthetic historical records—no external ERP/payment APIs are called.
6. **DB-Backed Report Payload Bound (`<= 5,000` rows)**: Synchronously generated CSV reports are persisted in PostgreSQL `reports.content_bytes` with SHA-256 verification and `5,000`-row export caps (`ADR-007`); migrating high-volume exports to object storage is straightforward post-MVP.
7. **Procurement Unit Cost Availability**: Because catalog `Product` records model retail selling price (`priceInr`) rather than supplier wholesale cost, replenishment previews and PO drafts report `estimatedCostAvailable: false` / `null` rather than substituting retail selling price.
8. **Scoped Confirmation Gate & Deferred Stock Endpoint**: Price and PO draft public writes use `OperationConfirmation`; public inventory stock mutation HTTP endpoint remains intentionally deferred beyond Phase 04 while the protected service `InventoryService.adjustInventoryStock` exists for verified future action handlers.
