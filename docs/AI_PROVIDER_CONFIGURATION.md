# IntentFlow — AI Provider Configuration (`AI_PROVIDER_CONFIGURATION.md`)

**Phase**: `07` — AI Provider Abstraction & Google Gemini Configuration  
**SDK**: `@google/genai` (`^3.7.0`)

---

## 1. Environment Variables (Backend-Only)

All AI settings live exclusively in `backend/.env` (gitignored) and are validated by `parseAiEnv()` in `backend/src/config/env.ts`. **Never** expose `GEMINI_API_KEY` via `VITE_*` variables, shared packages, logs, or frontend bundles.

| Variable | Default | Description |
|---|---|---|
| `AI_ENABLED` | `false` | Master toggle; when `false`, `POST /api/v1/intents` returns `503 AI_DISABLED` while conventional workflows remain operational |
| `AI_PROVIDER` | `gemini` | Active provider identifier |
| `GEMINI_API_KEY` | *(empty)* | Required non-placeholder Google AI Studio / Gemini API key when `AI_ENABLED=true` |
| `GEMINI_MODEL` | `gemini-2.5-flash` | Configured Gemini model supporting `responseMimeType: "application/json"` and `responseJsonSchema` |
| `AI_REQUEST_TIMEOUT_MS` | `20000` | Overall client-side request deadline (`1000..60000` ms) |
| `AI_MAX_OUTPUT_TOKENS` | `2048` | Max structured output tokens (`256..8192`) |
| `AI_MAX_INPUT_CHARS` | `2000` | Max user objective length (`100..5000`) |
| `AI_MAX_RETRIES` | `1` | Bounded transient retries (`0..3`, capped at 1 retry in `GeminiIntentProvider`) |
| `AI_RATE_LIMIT_MAX` | `20` | Per-user `POST /api/v1/intents` requests per window |
| `AI_RATE_LIMIT_WINDOW_MS` | `60000` | Per-user rate-limit window in ms |

---

## 2. Data Privacy & Minimization

Sent to Google Gemini (`generateContent`):
- Trusted `systemInstruction` (`intent-interpreter.v1` + minimal AI-safe action catalogue metadata).
- User's `objective` text (`<= 2000` chars), `referenceTimestampIso`, and `Asia/Kolkata` timezone.
- `PROVIDER_OUTPUT_JSON_SCHEMA`.

**Never sent**: passwords, JWTs, CSRF tokens, `AuthSession` IDs, database credentials, customer PII, payment transaction rows, or full report CSVs.

---

## 3. Running Live Verification

1. Set `AI_ENABLED=true` and `GEMINI_API_KEY=<your-key>` in `backend/.env`.
2. Run `npm run ai:smoke` (uses synthetic read-only objectives; never prints keys or mutates business records).
