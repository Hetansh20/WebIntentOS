# Production Environment Reference

All environment variables are validated fail-closed at startup by `backend/src/config/env.ts` (`parseEnv`, `parseAuthEnv`, `parseAiEnv`, `parseFailureInjectionEnv`). Never store secrets in `frontend/` or `VITE_*` variables.

---

## 1. Backend Required & Supported Variables

| Variable | Required in Prod | Description / Constraint |
|---|---:|---|
| `NODE_ENV` | Yes | Must be `production`. Enforces `COOKIE_SECURE=true`, disables `DEMO_FAILURE_INJECTION_ENABLED`, disables Swagger `/api-docs` by default, and enables `app.set("trust proxy", 1)`. |
| `PORT` | Yes | Listening port (default `4000`, or provider-assigned `PORT`). |
| `APP_ORIGIN` | Yes | Exact comma-separated HTTPS frontend origin allowlist (e.g., `https://intentflow.vercel.app`). Wildcard `*` is rejected. |
| `DATABASE_URL` | Yes | Private PostgreSQL 16 connection URI (`postgresql://...` or `postgres://...`, TLS enabled as required by host). |
| `JWT_SECRET` | Yes | Independent high-entropy secret (`>= 32` chars; placeholder strings rejected). |
| `CSRF_SECRET` | Yes | Independent high-entropy secret (`>= 32` chars; must differ from `JWT_SECRET`; placeholder strings rejected). |
| `COOKIE_SECURE` | Auto | `"auto"` (resolves to `true` when `NODE_ENV=production`). `"false"` is rejected in production. |
| `AI_ENABLED` | Yes | `"true"` to enable server-side Gemini, `"false"` to disable AI interpretation. |
| `AI_PROVIDER` | Yes | `"gemini"` (only supported production provider). |
| `GEMINI_MODEL` | Yes | `"gemini-2.5-flash"` (default). |
| `GEMINI_API_KEY` | Conditional | Required non-placeholder key when `AI_ENABLED=true`. |
| `AI_REQUEST_TIMEOUT_MS` | Optional | Default `20000` (`1000`–`60000`). |
| `AI_MAX_OUTPUT_TOKENS` | Optional | Default `2048` (`256`–`8192`). |
| `AI_MAX_INPUT_CHARS` | Optional | Default `2000` (`100`–`5000`). |
| `AI_MAX_RETRIES` | Optional | Default `1` (`0`–`3`). |
| `AI_RATE_LIMIT_MAX` | Optional | Default `20` (`1`–`1000`). |
| `AI_RATE_LIMIT_WINDOW_MS` | Optional | Default `60000` (`1000`–`3600000`). |
| `DEMO_FAILURE_INJECTION_ENABLED` | Yes | Must be `"false"` in production (`env.ts` throws if `"true"` when `NODE_ENV=production`). |
| `LOG_LEVEL` | Optional | `"info"` (recommended in production). |
| `ALLOW_PROD_SEED` | Release-only | Set `"true"` **only** during controlled one-time demo DB initialization via `migrator` target; omit in `runtime`. |

---

## 2. Frontend Build Variable

| Variable | Scope | Value |
|---|---|---|
| `VITE_API_BASE_URL` | Public build-time | `/api/v1` (relative same-origin path proxied by `vercel.json`). |
