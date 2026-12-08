# Phase 16-C — Critical Production AI Reliability Remediation Report

**Date**: 2026-12-08  
**Starting Git Commit**: `1e7c30340566173c975fb71d325cfbc566b98c16` (`fix: remove BOM from vercel.json`, `HEAD == origin/main`)  
**Decision**: **CONDITIONAL GO (Local Verified; Deploy & Verify on Render/Vercel Required for Full Production Acceptance)**

---

## 1. Root Cause Findings

1. **Upstream Provider Transient Overload (`503 UNAVAILABLE`)**: Direct 1-call diagnostic against `@google/genai@3.7.0` (`gemini-2.5-flash`) returned HTTP `503` (`"This model is currently experiencing high demand. Spikes in demand are usually temporary."`, `1885 ms`).
2. **Coarse Error Mapping & Missing Diagnostics (`IF-122`)**: `GeminiIntentProvider` collapsed `400`, `404`, network failures (`fetch failed`, `ECONNRESET`, `ENOTFOUND`), and unknown errors into generic `AI_PROVIDER_UNAVAILABLE` (`"AI provider request failed."`, `retryable: false`) without logging `upstreamStatus`, `errorCategory`, `requestedModel`, `actualModel`, `attempt`, `elapsedMs`, `timeoutMs`, or `providerRequestId`.
3. **Under-Bounded Retries (`IF-123`)**: `GeminiIntentProvider` hard-capped attempts at `1 + Math.min(..., 1) = 2` attempts with `AI_MAX_RETRIES=1` default and no jitter, exhausting retries on transient `503` spikes.
4. **End-to-End Timeout Misalignment (`IF-124`)**: `frontend/src/services/api-client.ts` defaulted `mutateJsonAndValidate` to `10_000 ms`, causing the browser to abort `POST /api/v1/intents` before the backend's `20_000 ms` AI interpretation deadline, while `intents.controller.ts` `res.on("close")` aborted the backend request. In addition, `gemini-2.5-flash` dynamic thinking added latency on structured JSON extraction.
5. **Stale Closure Hiding Errors on Business Overview (`IF-125`)**: `DashboardObjectiveComposer.tsx` and `GlobalIntentComposerModal.tsx` read `coordinator.error` synchronously right after `await coordinator.submit(...)`—which was still `""` in that closure—causing `/app/overview` to appear unchanged on failure without showing error details, correlation ID, failed workflow link, or retry.

---

## 2. `IF-122` – `IF-127` Resolution Matrix

| ID | Change | Status |
|---|---|---|
| `IF-122` | Added `ProviderErrorCategory` (15 allowlisted categories), `redactProviderSecret()`, `ProviderAttemptDiagnostic`, `onDiagnostic`, and secret-safe `AppError.details` (`workflowId`, `errorCategory`, `upstreamStatus`, `attempt`, `maxAttempts`, `elapsedMs`, `requestedModel`, `providerRequestId`) in `gemini.provider.ts`, `intent-provider.ts`, `intent.engine.ts`, and `intents.service.ts`. | **FIXED & VERIFIED** |
| `IF-123` | Kept SDK `httpOptions: { retryOptions: { attempts: 1 } }`; updated `GeminiIntentProvider` to allow up to `3` total attempts (`1 + Math.min(..., 2)`), `AI_MAX_RETRIES` default `2`, jittered exponential backoff (`300 ms`–`2500 ms` + `0..250 ms` jitter), `Retry-After` / `retry-after-ms` honoring, and strict permanent-error non-retry. | **FIXED & VERIFIED** |
| `IF-124` | Aligned `AI_REQUEST_TIMEOUT_MS` default to `30_000 ms` in `backend/src/config/env.ts` and `submitIntent` frontend timeout to `45_000 ms` in `frontend/src/features/intent/intent.api.ts`. | **FIXED & VERIFIED** |
| `IF-125` | Added `WorkflowErrorInfo` (`errorInfo`) + `clearError` in `useWorkflowCoordinator.ts`, `details` on `ApiClientError`, and reactive error banners with `Correlation ID`, `View failed workflow` link, preserved `draft` text, and `Retry` button across `DashboardObjectiveComposer.tsx`, `GlobalIntentComposerModal.tsx`, and `IntentWorkspacePage.tsx`. | **FIXED & VERIFIED** |
| `IF-126` | Verified `@google/genai@3.7.0` `response.modelVersion` (`actualModelId`) and `response.responseId` tracking; added `thinkingConfig: { thinkingBudget: 0 }` for `gemini-2.5-*` models to prevent unrequested thinking latency on structured JSON extraction. | **FIXED & VERIFIED** |
| `IF-127` | Passed 11 deterministic unit tests in `backend/tests/gemini-provider.unit.test.ts`, `IF-125` component test in `frontend/tests/IntentWorkspace.test.tsx`, `test:db`, `test:browser`, and 1 bounded live Gemini browser workflow (`live-gemini-browser.ts`). | **FIXED & VERIFIED (Local)** |

---

## 3. Verification Results

- `npm run format:check`, `npm run typecheck`, `npm run lint`: **PASS** (`0` errors, `0` warnings)
- `npm run test`: **PASS** (`227/227`: `10/10` `@intentflow/shared`, `182/182` `@intentflow/backend` including `11/11` `gemini-provider.unit.test.ts` and `51/51` `intent-engine.unit.test.ts`, `35/35` `@intentflow/frontend` including `15/15` `IntentWorkspace.test.tsx`)
- `npm run test:security`: **PASS** (`12/12`)
- `npm run build`: **PASS**
- `npm run test:db` (`intentflow_test`): **PASS** (`14/14` files, `60/60` tests)
- `npm run test:browser`: **PASS** (`8/8` scenarios, `0` pageErrors, `0` consoleErrors, `0` server5xx, `0` overflowIssues)
- `npm run db:verify`: **PASS** (canonical `intentflow` untouched: `purchaseOrders: 0`, `workflows: 0`)
- **Live Gemini Browser Check (`live-gemini-browser.ts`)**: **PASS** (`providerId: "gemini"`, `modelId: "gemini-2.5-flash"`, `latencyMs: 8465`, `totalTokens: 2439` (`2035` prompt, `404` output), `COMPLETED`, `PASSED`, `salesOraclePassed: true`, `auditCount: 6`).

---

## 4. Required Render Environment Changes & Deployment Steps

1. **Render Environment Variables** (`intentflow-backend-wwv1.onrender.com`):
   - `NODE_ENV=production`
   - `APP_ORIGIN=https://intentflow-sage.vercel.app`
   - `AI_ENABLED=true`
   - `AI_PROVIDER=gemini`
   - `GEMINI_MODEL=gemini-2.5-flash` (or `gemini-2.5-flash-lite` / `gemini-3.5-flash-lite` if desired)
   - `GEMINI_API_KEY=<private key>`
   - `AI_REQUEST_TIMEOUT_MS=30000`
   - `AI_MAX_RETRIES=2`
   - `DEMO_FAILURE_INJECTION_ENABLED=false`
2. **Vercel** (`intentflow-sage.vercel.app`): Preserve `vercel.json` rewrite to `https://intentflow-backend-wwv1.onrender.com/api/:path*`.
3. **Deploy & Verify**: Commit and push `main`, trigger Render + Vercel redeploys, and run Scenario 04 (`Compare November 2026 sales with October 2026 and show the five best-selling products.`) on `https://intentflow-sage.vercel.app` to confirm `COMPLETED` / `PASSED`.
4. **Rollback**: Redeploy previous commit `1e7c30340566173c975fb71d325cfbc566b98c16` on Render and promote the previous Vercel deployment.

---

## 5. Remaining Limitations & Gate Decision

- **Live Production Verification**: Local tests and 1 local live Gemini browser workflow passed; deployed Render + Vercel end-to-end execution must be verified after pushing and redeploying.
- **Multi-Call Quota Resilience**: Unverified under free-tier burst traffic.
- **`NFR-012` (`47.62%` vs `70%`)**: Remains **NOT MET** (previously documented MVP limitation).
- **Explicit Decision**: **CONDITIONAL GO** for pushing & redeploying to Render/Vercel; full production acceptance awaits live verification on `https://intentflow-sage.vercel.app`.
