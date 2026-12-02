# ADR-003: Server-Side Structured AI Output via Provider Abstraction

- **Status**: Accepted (Planned for Phase 07)
- **Date**: 2026-12-02

## Context
IntentFlow uses the Google Gemini API to interpret natural-language objectives, but LLM outputs can hallucinate fields, violate schema, or be influenced by prompt injection. Meanwhile, Conventional Mode must keep working if Gemini is unavailable.

## Decision
Isolate Google Gemini behind a server-side **`AiIntentProvider` interface** configured via environment variables (`GEMINI_API_KEY`, `GEMINI_MODEL`), request **structured JSON output** conforming to `StructuredGoalSchema`, treat all returned JSON as untrusted input validated by Zod, and never send wholesale business records or credentials to the model.

## Alternatives Considered
1. **Free-form Text + Regex Parsing**: Brittle and prone to prompt injection or formatting failures.
2. **LLM Function/Tool Calling Executing Directly**: Blurs the trust boundary between language understanding and authorization/execution.
3. **Frontend Direct Gemini SDK Calls**: Exposes API keys and enables client-side tampering.

## Rationale
- Separates **probabilistic language understanding** (`Layer 3`) from **deterministic planning, authorization, and execution** (`Layers 4–8`).
- Enables deterministic mock/fixture testing (`Vitest`) without burning live API quota during CI.

## Consequences
- Only minimal non-sensitive metadata (allowed intent types, category list) accompanies the user prompt to Gemini.
- If Gemini fails or times out, Intent Mode returns a clean `503 AI_PROVIDER_UNAVAILABLE` error while Conventional Mode stays 100% functional.

## Known Trade-Offs
- Gemini's structured interpretation still depends on prompt/schema quality for edge-case phrasing, mitigated by `AWAITING_CLARIFICATION` when parameters are missing or ambiguous.
