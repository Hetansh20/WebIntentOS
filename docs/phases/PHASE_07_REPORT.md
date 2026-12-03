# PHASE 07 REPORT — AI Intent Understanding Engine

**Phase**: `07` — AI Intent Understanding Engine  
**Status**: `CONDITIONAL COMPLETE` (Local Implementation, Deterministic & Real DB Suites `PASS`; Live Gemini Smoke `NOT RUN` — `GEMINI_API_KEY` not configured in `backend/.env`)  
**Completed Date**: 2026-12-03  
**Authoritative Verification Report**: [PHASE_07_VERIFICATION_REPORT.md](PHASE_07_VERIFICATION_REPORT.md)

---

## 1. Executive Summary

Phase 07 implements IntentFlow's **AI Intent Understanding Engine** using the official `@google/genai` (`^3.7.0`) SDK behind a provider-neutral `IntentProvider` abstraction, paired with deterministic backend normalization, local authorized entity resolution, single reference-clock date resolution (`IF-025`), strict RBAC evaluation, and `Workflow` persistence via `POST /api/v1/intents`.

---

## 2. Implemented Deliverables

- **Shared Intent Contracts (`packages/shared/src/intents/*`)**:
  - `intent-identifiers.ts`: 17 `INTENT_OBJECTIVE_TYPES`, 11 `INTENT_ENTITY_TYPES`, 12 `INTENT_OUTPUT_TYPES`, 7 `INTENT_INTERPRETATION_STATUSES`, and 11 `INTENT_ERROR_CODES`.
  - `intent.schema.ts`: Strict `providerIntentOutputSchema` (untrusted AI JSON boundary) and `normalizedIntentSchema` (trusted Phase 08 planner handoff boundary).
  - `clarification.schema.ts` & `intent-result.schema.ts`: `ClarificationQuestion`, `interpretIntentRequestSchema` (`.strict()`), and `interpretIntentResponseSchema`.
- **Intent Engine & Gemini Adapter (`backend/src/engines/intent/*`)**:
  - `providers/intent-provider.ts`, `providers/gemini.provider.ts`, `providers/provider.factory.ts`: Official `@google/genai` `3.7.0` integration with `responseMimeType: "application/json"`, `responseJsonSchema`, `systemInstruction`, client-only `abortSignal`, bounded transient retries (`<= 1`), and fail-closed `DisabledIntentProvider` when `AI_ENABLED=false`.
  - `reference-clock.ts` (`IF-025`): `ReferenceClock`, `SystemReferenceClock`, `FixedReferenceClock`, and `captureReferenceInstant`.
  - `intent.normalizer.ts`: Integer-paise INR shorthand (`₹5,000`, `5k`, `1 lakh`, `2 crore`), strict operators (`GT`, `GTE`, `LT`, `LTE`, `EQ`, `BETWEEN`), percentage bounds (`<= 95%`), and `Asia/Kolkata` half-open UTC date intervals.
  - `entity-resolver.ts`, `clarification.service.ts`, `intent-policy.ts`, `intent.validator.ts`, `intent.engine.ts`, `prompts/intent-interpreter.v1.ts`.
  - `verify-intents.ts` (`npm run intents:verify`) & `ai-smoke.ts` (`npm run ai:smoke`).
- **Authenticated API & Persistence (`backend/src/modules/intents/*`, `app.ts`, `openapi.spec.ts`)**:
  - `POST /api/v1/intents` protected by `requireAuth`, `requirePermission("workflows:create")`, `requireCsrf`, `16kb` limit, per-user AI rate limiter, and `Workflow` persistence (`INTERPRETING -> PLANNING / AWAITING_CLARIFICATION / BLOCKED / FAILED`).
- **Independent Review Follow-Up**:
  - **`IF-025` (`FIXED`)**: Single reference clock captured once per request and persisted with resolved UTC intervals.
  - **`IF-024` (`FIXED`)**: Replaced newline-splitting CSV verification in `ReportsService` with RFC-4180 `parseCsvRecords()` (`backend/src/business/csv.ts`).
  - **`IF-010` (`DEFERRED WITH JUSTIFICATION` to Phase 09/11)**: `reports.generate` keeps `retryable: false, maxAttempts: 1`.
  - **`IF-026` (`DEFERRED WITH JUSTIFICATION` to Phase 09/11)**: Post-side-effect output validation classification belongs to Phase 09 execution & Phase 11 recovery.

---

## 3. Deferred / Future-Phase Boundaries

- Dijkstra/BFS workflow planner (`Phase 08`), persistent step execution & SSE (`Phase 09`), clarification-resumption & `WorkflowApproval` engine (`Phase 10`), `RecoveryEngine` & `StateVerificationEngine` (`Phase 11`), `AuditLog` (`Phase 12`), and Intent Workspace UI (`Phase 13`) remain `NOT STARTED`.
