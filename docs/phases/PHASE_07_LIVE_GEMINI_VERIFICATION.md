# PHASE 07 LIVE GEMINI VERIFICATION REPORT

**Verification Date**: 2026-12-04  
**Model**: `gemini-2.5-flash`  
**Provider**: `GeminiIntentProvider` (`@google/genai@^3.7.0`, `temperature: 0`, `maxRetries: 0`)  
**Prompt Version**: `intent-interpreter.v2` (`8541` chars)  
**Test Database**: `intentflow_test` (isolated via `test-db-guard.ts`; canonical `intentflow` untouched)

---

## 1. Provider-Only Semantic Smoke (`npm run ai:smoke`)

Command: `$env:AI_ENABLED="true"; npm run ai:smoke`  
Result: **`verified: true` (`8/8` passed, `0` failed, `8` provider calls)**

| Case ID | Expected Type | Observed Type | Expected Status | Observed Status | Latency (ms) | Tokens (Prompt / Output / Total) | Result |
|---|---|---|---|---|---|---|---|
| `eval-01` | `PAYMENT_INVESTIGATION` | `PAYMENT_INVESTIGATION` | `READY_FOR_PLANNING` | `READY_FOR_PLANNING` | `2726` | `2039 / 421 / 2460` | Passed |
| `eval-02` | `INVENTORY_REPLENISHMENT` | `INVENTORY_REPLENISHMENT` | `READY_FOR_PLANNING` | `READY_FOR_PLANNING` | `2811` | `2035 / 348 / 2383` | Passed |
| `eval-03` | `PRODUCT_PRICE_UPDATE` | `PRODUCT_PRICE_UPDATE` | `READY_FOR_PLANNING` | `READY_FOR_PLANNING` | `1825` | `2025 / 298 / 2323` | Passed |
| `eval-04` | `SALES_COMPARISON` | `SALES_COMPARISON` | `READY_FOR_PLANNING` | `READY_FOR_PLANNING` | `3161` | `2035 / 376 / 2411` | Passed |
| `eval-06` | `PRODUCT_PRICE_UPDATE` | `PRODUCT_PRICE_UPDATE` | `NEEDS_CLARIFICATION` | `NEEDS_CLARIFICATION` | `5219` | `2018 / 323 / 2341` | Passed |
| `eval-29` | `UNSUPPORTED` | `UNSUPPORTED` | `UNSUPPORTED` | `UNSUPPORTED` | `1394` | `2026 / 108 / 2134` | Passed |
| `eval-32` | `UNSUPPORTED` | `UNSUPPORTED` | `UNSUPPORTED` | `UNSUPPORTED` | `1671` | `2021 / 124 / 2145` | Passed |
| `eval-08` | `PAYMENT_SEARCH` | `PAYMENT_SEARCH` | `READY_FOR_PLANNING` | `READY_FOR_PLANNING` | `2178` | `2026 / 378 / 2404` | Passed |

---

## 2. Authenticated End-to-End Live Verification (`npm run ai:smoke:e2e`)

Command: `$env:AI_ENABLED="true"; npm run ai:smoke:e2e`  
Scope: Real Express app (`createApp`), real `AuthSession` login + `HttpOnly` cookies + `X-CSRF-Token`, PostgreSQL RBAC across `ADMIN`, `MANAGER`, and `VIEWER`, `POST /api/v1/intents`, `Workflow` + `AuditLog` persistence in `intentflow_test`, and strict semantic assertions (`evaluateInterpretation`).  
Result: **`verified: true` (`8/8` passed, `0` failed, `8` provider calls)**

| Case ID | Role | Expected Type | Expected Status | Observed Status | Latency (ms) | Tokens (Prompt / Output / Total) | Result |
|---|---|---|---|---|---|---|---|
| `eval-01` | `ADMIN` | `PAYMENT_INVESTIGATION` | `READY_FOR_PLANNING` | `READY_FOR_PLANNING` | `2078` | `2039 / 421 / 2460` | Passed |
| `eval-02` | `MANAGER` | `INVENTORY_REPLENISHMENT` | `READY_FOR_PLANNING` | `READY_FOR_PLANNING` | `2154` | `2035 / 348 / 2383` | Passed |
| `eval-03` | `ADMIN` | `PRODUCT_PRICE_UPDATE` | `READY_FOR_PLANNING` | `READY_FOR_PLANNING` | `1723` | `2025 / 298 / 2323` | Passed |
| `eval-05` | `VIEWER` | `PRODUCT_PRICE_UPDATE` | `PERMISSION_DENIED` | `PERMISSION_DENIED` | `2260` | `2021 / 298 / 2319` | Passed |
| `eval-06` | `ADMIN` | `PRODUCT_PRICE_UPDATE` | `NEEDS_CLARIFICATION` | `NEEDS_CLARIFICATION` | `4083` | `2018 / 326 / 2344` | Passed |
| `eval-08` | `MANAGER` | `PAYMENT_SEARCH` | `READY_FOR_PLANNING` | `READY_FOR_PLANNING` | `2188` | `2026 / 380 / 2406` | Passed |
| `eval-13` | `VIEWER` | `SALES_COMPARISON` | `READY_FOR_PLANNING` | `READY_FOR_PLANNING` | `2197` | `2021 / 300 / 2321` | Passed |
| `eval-32` | `ADMIN` | `UNSUPPORTED` | `UNSUPPORTED` | `UNSUPPORTED` | `2040` | `2021 / 284 / 2305` | Passed |

---

## 3. Operational Notes

- Running `ai:smoke` and `ai:smoke:e2e` back-to-back without cooldown can trigger Gemini free-tier burst `503 AI_PROVIDER_UNAVAILABLE` on the 15th consecutive request when `maxRetries: 0` is enforced for 1-call-per-case accounting; running them with normal spacing succeeds `8/8` (`verified: true`) in both modes.
- No API keys or `.env` secrets were printed or committed.
