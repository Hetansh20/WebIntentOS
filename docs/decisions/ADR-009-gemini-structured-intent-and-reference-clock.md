# ADR-009: Gemini Structured Intent Understanding, Single Reference Clock, and Interpretation Isolation

**Status**: Accepted  
**Date**: 2026-12-03  
**Phase**: `07` — AI Intent Understanding Engine

---

## Decisions

1. **Official `@google/genai` (`^3.7.0`) Behind Provider Abstraction**:
   - `GeminiIntentProvider` implements `IntentProvider`, using `responseMimeType: "application/json"`, `responseJsonSchema: PROVIDER_OUTPUT_JSON_SCHEMA`, `systemInstruction`, and `abortSignal` (client-only HTTP cancellation).
   - When `AI_ENABLED=false` or `GEMINI_API_KEY` is absent, `createIntentProviderFromEnv` returns `DisabledIntentProvider` (`503 AI_DISABLED` / `AI_PROVIDER_NOT_CONFIGURED`) without silent fallback to fake interpretations.
2. **Untrusted AI Output vs. Deterministic Server Validation**:
   - Provider output (`providerIntentOutputSchema`) is strictly separated from `NormalizedIntent` (`normalizedIntentSchema`). Backend normalizers, `IntentEntityResolver`, `PermissionEngine`, and `ActionRegistry` policies determine all resolved entities, permissions, approval flags, and canonical scopes.
3. **Single Reference Clock (`IF-025`)**:
   - `captureReferenceInstant(clock)` captures one timestamp at the start of `IntentEngine.interpretObjective` and persists both `referenceTimestampIso` and resolved UTC `[fromUtcIso, toExclusiveUtcIso)` intervals into `Workflow.interpretedGoalJson`. Future Phase 08 planning consumes the persisted absolute intervals.
4. **RFC-4180 Multiline CSV Verification (`IF-024`)**:
   - Replaced newline-splitting CSV verification in `ReportsService` with `parseCsvRecords()` in `backend/src/business/csv.ts` so quoted fields with embedded newlines, commas, and `""` escapes are counted accurately.
