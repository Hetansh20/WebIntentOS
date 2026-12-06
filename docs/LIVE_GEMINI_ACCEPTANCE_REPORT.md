# Live Gemini Acceptance Report

## Environment Configuration
- `AI_PROVIDER`: `gemini`
- `GEMINI_MODEL`: `gemini-2.5-flash`
- `GEMINI_API_KEY`: Configured privately in `backend/.env` (never logged or exposed).
- Default `.env` state: `AI_ENABLED=false` (override `AI_ENABLED=true` passed in process environment only for bounded live tests).

## Observed Live Provider Results

1. **Bounded Live Provider Smoke (`npm run ai:smoke` with `AI_ENABLED=true`)**:
   - **Model**: `gemini-2.5-flash`
   - **Provider Calls**: `8`
   - **Result**: `1/8` passed (`eval-02` `INVENTORY_REPLENISHMENT`: `READY_FOR_PLANNING`, `latencyMs: 1651`, `promptTokens: 2035`, `outputTokens: 352`, `totalTokens: 2387`).
   - **Quota/Rate-Limit Observation**: Remaining `7/8` rapid consecutive calls returned `AI_PROVIDER_UNAVAILABLE` due to free-tier RPM/quota limits.

2. **Genuine Live Gemini Browser Workflow (`backend/tests/live-gemini-browser.ts` with `AI_ENABLED=true`)**:
   - **Scenario**: Scenario 04 (`"Compare November 2026 sales with October 2026 and show the top five products."`)
   - **External Provider Calls**: `1` (`providerId: "gemini"`, `modelId: "gemini-2.5-flash"`, `promptVersion: "intent-interpreter.v2"`, `latencyMs: 3009`, `tokenUsage: { promptTokens: 2033, outputTokens: 404, totalTokens: 2437 }`).
   - **Execution & Verification**: Planned (`totalCost: 8`), executed, and independently verified (`status: "COMPLETED"`, `verificationStatus: "PASSED"`, `auditCount: 6`).
   - **Screenshot Evidence**: `docs/evidence/phase15/live-gemini-scenario04.png`.

3. **Live E2E Multi-Call Smoke (`npm run ai:smoke:e2e`)**:
   - **Status**: `NOT RUN` (skipped after `ai:smoke` hit free-tier RPM limits and `live-gemini-browser.ts` succeeded end-to-end, to preserve free-tier quota).

## Live AI Readiness Classification
- **Live AI Demonstration Ready**: `CONDITIONAL` — Single-workflow live Gemini interpretation, planning, execution, and verification succeeded end-to-end; rapid multi-call bursts are subject to free-tier Gemini API RPM/quota limits.
