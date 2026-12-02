# ADR-006: Authentication Sessions, JWT Verification, and Signed Double-Submit CSRF

**Date**: 2026-12-02  
**Status**: Accepted (Implemented in Phase 03)  
**Deciders**: IntentFlow Solo Developer (`SNH-WD-05`)

---

## 1. Context

Phase 03 implements server-side authentication, session management, CSRF protection, and database-backed RBAC (`ADMIN`, `MANAGER`, `VIEWER` across 16 permissions). Earlier Phase 00 planning identified either `jsonwebtoken` or `jose` for JWT signing, paired with `HttpOnly` cookies (`intentflow_token`) and double-submit CSRF tokens (`intentflow_csrf`).

Three security and reliability requirements shaped the concrete design:

1. **Immediate Revocation & Replay Prevention**: Stateless JWTs alone remain valid until `exp` even after a user clicks **Sign out** or an account is deactivated.
2. **Scoped CSRF Binding**: Accepting a static or pre-login CSRF token across login boundaries increases fixation risk, and storing readable tokens in JS cookies vs `HttpOnly` cookies determines exposure surface.
3. **Strict Modern Cryptography & ESM Compatibility**: Node 24 ESM (`module: "NodeNext"`) requires clean TypeScript types and zero transitive security advisories.

---

## 2. Decisions

### Decision A — Single JWT Library (`jose@^6.2.19`, `HS256`)

- Selected **`jose`** (`SignJWT`, `jwtVerify`) rather than `jsonwebtoken` because `jose` provides strict TypeScript ESM support, zero legacy native dependencies, and explicit header/claim checks (`algorithms: ["HS256"]`, `iss`, `aud`, `sub`, `jti`, `sid`, `sv`).

### Decision B — Stateful PostgreSQL `AuthSession` Revocation (`auth_sessions`)

- Added additive Prisma model **`AuthSession`** (`auth_sessions` table, migration `20261202171810_add_auth_sessions`) linked via `onDelete: Restrict` to `User`.
- Raw JWTs are **never** stored in PostgreSQL; only the opaque UUID session ID (`sid`/`jti`), `sessionVersion` (`>= 1`), `expiresAt` (`> createdAt`), `revokedAt`, and `lastSeenAt` heartbeat are persisted.
- `requireAuth` validates both the signed `HttpOnly` JWT cookie **and** active unrevoked, non-expired `AuthSession` + `user.isActive` state from PostgreSQL on every protected request. Logout revokes `revokedAt` immediately, rejecting subsequent cookie replay with `401 SESSION_REVOKED`.

### Decision C — Signed Scope-Bound Double-Submit CSRF

- The `intentflow_csrf` cookie stores a random 32-byte hex nonce marked **`HttpOnly`, `SameSite=Lax`, `Path=/`** (`secure` configurable via `COOKIE_SECURE`).
- `GET /api/v1/auth/csrf` returns `{ csrfToken }` (`Cache-Control: no-store`) formatted as `v1.<nonce>.<scopeId>.<expiresAtMs>.<hmacSha256Hex>`, where `scopeId` is `"preauth"` before login and `sessionId` once authenticated.
- `csrfMiddleware` validates:
  1. Browser `Origin` (or `Referer` origin / `Sec-Fetch-Site`) against allowlisted `APP_ORIGIN`, returning `403 CORS_FORBIDDEN` or `403 ORIGIN_FORBIDDEN` on mismatch.
  2. Matching cookie nonce + `X-CSRF-Token` nonce, valid expiry, constant-time HMAC-SHA256 verification against `CSRF_SECRET`, and exact `scopeId` match (`preauth` tokens are rejected after login).
- The SPA caches the CSRF token in module memory only (zero `localStorage` or `sessionStorage`).

### Decision D — Non-Destructive Cryptographic Demo Provisioning

- Seed script `backend/prisma/seed.ts` preserves Phase 02 behavior (does not embed shared/weak passwords).
- `npm run auth:provision-demo` (`backend/prisma/provision-demo.ts`) generates unique high-entropy random passwords per synthetic role, hashes them with `bcrypt@^6.0.0`, writes local gitignored `backend/.demo-credentials.local.json`, and preserves existing hashes unless `--rotate` is specified.

---

## 3. Consequences

- **Positive**: Immediate logout revocation, deactivated-account invalidation, CSRF scope rotation across login boundaries, zero secret/JWT persistence in database or Web Storage, and zero vulnerable dependencies.
- **Tradeoff**: `requireAuth` performs a primary-key indexed join query on `auth_sessions` -> `users` -> `roles` -> `role_permissions` -> `permissions` per authenticated request, which is fast for single-region PostgreSQL MVP workloads and ensures live DB permission accuracy.
