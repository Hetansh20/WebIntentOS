# IntentFlow — AI Intent Understanding Engine (`INTENT_ENGINE.md`)

**Phase**: `07` — AI Intent Understanding Engine  
**Status**: Implemented & Verified (Local + Mocked-Provider DB Suites Passing; Live Gemini Smoke `NOT RUN` — `GEMINI_API_KEY` not configured)  
**Source Modules**: `packages/shared/src/intents/*`, `backend/src/engines/intent/*`, `backend/src/modules/intents/*`

---

## 1. Architecture & Trust Boundaries

The **Intent Understanding Engine** converts natural-language user objectives into validated, permission-aware, normalized structured intents (`NormalizedIntent`) persisted on `Workflow` (`PLANNING`, `AWAITING_CLARIFICATION`, `BLOCKED`, or `FAILED`). **Gemini never executes operations, generates SQL/code, assigns roles/permissions/approvals, or mutates business state.**

### Pipeline Sequence
1. **HTTP Perimeter (`POST /api/v1/intents`)**: `requireAuth`, `requirePermission("workflows:create")`, `requireCsrf`, `16kb` JSON limit, per-user AI rate limiter, strict `interpretIntentRequestSchema` (`.strict()`).
2. **DB-Backed Execution Context (`ExecutionContextResolver`)**: Reloads current `User`, `Role`, `RolePermission`, and `AuthSession` from PostgreSQL.
3. **Single Reference Clock (`IF-025`)**: `captureReferenceInstant(clock)` captures **one** UTC timestamp + `Asia/Kolkata` timezone per request, used for prompt context, date normalization, persistence, and canonical scope fingerprints.
4. **AI-Safe Catalogue & Versioned Prompt**: Projects `ActionRegistry.getAiSafeCatalogueForActor(actor, { includeUnavailable: true })` into `intent-interpreter.v1` system instructions, strictly separated from untrusted user text.
5. **Structured Provider Call**: `GeminiIntentProvider` (`@google/genai` `3.7.0`) requests `application/json` conforming to `PROVIDER_OUTPUT_JSON_SCHEMA`, parses JSON, rejects prototype keys, and validates against `providerIntentOutputSchema`.
6. **Deterministic Normalization, Entity Resolution & Policy**:
   - Money (`₹5,000`, `5k`, `1 lakh`, `2 crore`) -> exact integer-paise INR strings; non-INR currencies trigger clarification.
   - Dates (`RELATIVE_DAYS`, `TODAY`, `YESTERDAY`, `THIS_WEEK`, `LAST_WEEK`, `THIS_MONTH`, `LAST_MONTH`, `YEAR_MONTH`, `EXPLICIT_RANGE`) -> UTC half-open intervals `[fromUtcIso, toExclusiveUtcIso)`.
   - Entities resolved locally via `IntentEntityResolver` using the actor's current permissions; multiple matches produce bounded `ENTITY_SELECTION` clarifications.
   - `evaluateIntentPermissions` enforces `PermissionEngine` + `ActionRegistry` requirements and flags `requiresHumanApproval` / `autonomousExecutionBlockedByPhase`.

---

## 2. Phase 08 Planner Handoff Contract

Persisted `Workflow.interpretedGoalJson` conforms to `normalizedIntentSchema` (`schemaVersion: "1.0"`), providing:
- `workflowId`, `interpretationId`, `referenceTimestampIso`, `businessTimezone` (`Asia/Kolkata`)
- `objectiveType`, `entity`, `subObjectives`
- Persisted absolute `resolvedDateRange`, `resolvedComparisonPeriodA`, `resolvedComparisonPeriodB` (Phase 08 must NOT re-evaluate relative dates against a later clock)
- `normalizedMoneyFilter`, `normalizedPriceAdjustment`, `normalizedStockTarget`, `normalizedFilters`
- `resolvedEntities` (`productIds`, `categoryId`, `categorySlug`, `supplierIds`, `reportId`)
- `canonicalScopeFingerprint`, `requestedOutputs`, `requiredPermissions`, `requiresHumanApproval`, `autonomousExecutionBlockedByPhase`, `candidateActionIds`
