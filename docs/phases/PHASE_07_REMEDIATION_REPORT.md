# PHASE 07 REMEDIATION REPORT (`07-V`)

**Date**: 2026-12-04  
**Phase**: `07-V` — AI Intent Engine Remediation, Security Hardening, Live Gemini Integration & Final Acceptance  
**Status**: `COMPLETE` (`GO` for Phase 08 — All `IF-027` through `IF-033` findings remediated, real PostgreSQL suite passing, and live Gemini `ai:smoke` + `ai:smoke:e2e` verified `8/8` each)

---

## 1. Summary of Remediated Findings (`IF-027` through `IF-033`)

| Finding | Priority | Status | Implementation / Evidence |
|---|---|---|---|
| `IF-027` | P0 | Verified | Typed evaluation harness (`backend/src/engines/intent/evaluation.ts`, `backend/tests/fixtures/intent-evaluation/cases.json`) and strict semantic smoke runner (`backend/src/engines/intent/ai-smoke.ts`, `backend/src/engines/intent/live-evaluation.ts`) with non-zero exit on semantic mismatch or missing `AI_ENABLED=true` / `GEMINI_API_KEY`. |
| `IF-028` | P0 | Verified | Separated `npm run ai:smoke` (provider-only semantic check) from `npm run ai:smoke:e2e` (`backend/src/engines/intent/ai-smoke-e2e.ts`) which boots `createApp`, authenticates real `AuthSession` cookies + CSRF tokens for `ADMIN`/`MANAGER`/`VIEWER`, calls `POST /api/v1/intents`, and verifies `Workflow` & `AuditLog` persistence in `intentflow_test`. |
| `IF-029` | P0 | Verified | `IntentEngine.resolveAuthorizedContext` (`backend/src/engines/intent/intent.engine.ts`) re-validates session, active user status, role, and `workflows:create` permission both before and after `provider.interpret(...)` before proceeding to validation, entity resolution, or persistence. |
| `IF-030` | P0 | Verified | `normalizeInrMoneyExpression` & `normalizePercentageValue` (`backend/src/engines/intent/intent.normalizer.ts`) use `BigInt` integer-paise arithmetic with strict Indian/international digit grouping, `NUMERIC(12,2)` bounds, and strict decimal percentage regex. |
| `IF-031` | P0 | Verified | Objective-specific parameter/output contracts (`backend/src/engines/intent/objective-contracts.ts`) and `validateAndNormalizeIntent` (`backend/src/engines/intent/intent.validator.ts`) enforce required inputs, operators, cardinalities, and enums across all 17 `INTENT_OBJECTIVE_TYPES`. |
| `IF-032` | P0 | Verified | Bounded compound objective integrity enforced in `intent.validator.ts` & `intent-policy.ts`, preserving secondary parameters and rejecting unauthorized/unsupported sub-objectives without silent drops. |
| `IF-033` | P0 | Verified | `mapObjectiveToCandidateActions` (`backend/src/engines/intent/intent-policy.ts`) separates `INVENTORY_REPLENISHMENT` (`inventory.calculate_reorder`) from `PURCHASE_ORDER_DRAFT` (`purchase_orders.create_draft`) so `groupBySupplier` no longer implies PO draft mutation. |

---

## 2. Live Gemini & Prompt Disambiguation Refinements

- Updated `backend/src/engines/intent/prompts/intent-interpreter.v1.ts` (`intent-interpreter.v2`) to:
  - Prefer primary domain `objectiveType` with `subObjectives` over `MULTI_OBJECTIVE` for supported compounds.
  - Disambiguate rolling `RELATIVE_DAYS` (`days: 7`) vs calendar `LAST_WEEK`, `PAYMENT_SEARCH` vs `PAYMENT_INVESTIGATION`, default `INR` currency, single-bound `amountFilter.amount`, and `productQueries` preservation for vague product references.
- Both live verification modes passed `8/8` (`verified: true`) — see [PHASE_07_LIVE_GEMINI_VERIFICATION.md](PHASE_07_LIVE_GEMINI_VERIFICATION.md).

---

## 3. Gate Decision

**DECISION: `GO`** — Phase `07-V` exit criteria are satisfied across static analysis, unit/security suites, real PostgreSQL integration (`intentflow_test`), canonical DB integrity (`intentflow`), and live Gemini `ai:smoke` + `ai:smoke:e2e`.
