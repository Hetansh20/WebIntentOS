# Production Security Acceptance

**Date**: 2026-12-07

---

## 1. Local Production-Equivalent Container Verification (`IF-116`, `IF-117`)

Verified against `intentflow-backend:phase16b` (`node:24-alpine`, `NODE_ENV=production`, `DEMO_FAILURE_INJECTION_ENABLED=false`, non-root `USER node`) connected to isolated `intentflow_phase16b_smoke` (PostgreSQL 16):

- **`GET /health`**: `200 OK` (liveness).
- **`GET /ready` (healthy DB)**: `200 OK`.
- **`GET /ready` (unreachable DB)**: `503 Service Unavailable`, zero database password/URI leakage (`badReadyNoSecretLeak: true`).
- **`Set-Cookie` on `POST /api/v1/auth/login`**: Confirmed `HttpOnly`, `Secure`, `SameSite=Lax` (`hasHttpOnlySecureLax: true`).
- **Authenticated API**: `GET /api/v1/auth/me` (`200`), `GET /api/v1/products?limit=5` (`200`, `5` items).
- **Unauthenticated Protection**: `GET /api/v1/benchmarks` unauthenticated returned `401`.
- **Reverse-Proxy Readiness (`IF-118`)**: `app.set("trust proxy", 1)` enabled only when `NODE_ENV=production`.
- **Same-Origin Proxy (`vercel.json`)**: `/api/(.*)` rewrite preserves same-origin cookies and double-submit `X-CSRF-Token` without `SameSite=None` or wildcard CORS (`APP_ORIGIN` strict allowlist).

---

## 2. Pending Live Cloud Security Checks

The following checks remain `NOT RUN` until public cloud hosting is provisioned and deployed:
- Live HTTPS `Set-Cookie` + CSRF round-trip through Vercel `/api/*` rewrite.
- Live SSE `/api/v1/workflows/:id/events` progressive streaming and bounded polling fallback through the public reverse proxy.
- Live Viewer denial and rate-limiting verification on the public hostname.
