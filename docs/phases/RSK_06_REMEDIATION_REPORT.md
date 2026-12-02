# RSK-06 Remediation Report (`GHSA-7589-6fvf-x4pw`)

**Risk ID**: `RSK-06`  
**Advisory**: [GHSA-7589-6fvf-x4pw](https://github.com/advisories/GHSA-7589-6fvf-x4pw) (`CVE-2026-121707`, High — ReDoS in `effect` `Schema.TemplateLiteral` `<=3.22.0`)  
**Date**: 2026-12-02  
**Status**: **REMEDIATED** (`0` vulnerabilities in both `npm audit` and `npm audit --omit=dev`)

---

## 1. Root Cause & Baseline

- Baseline `package-lock.json` resolved `prisma@7.10.1` -> `@prisma/config@7.10.1` -> `effect@3.20.0` (exact pin in `@prisma/config@7.10.1`).
- Because `@prisma/client@7.10.1` declares `peerOptional prisma: "*"`, both `npm audit` and `npm audit --omit=dev` exited `1` with `3` `high` advisories (`effect`, `@prisma/config`, `prisma`).
- Verified `effect@3.22.6` on npm (`sha512-9BPRUonaI5QXfm7Ce64XuNtLGuCnOnc/1WtNohCArIPm2MWI9B4X7H4rbcF1hGxRb7pC0l9+7qoftkOfW0zfeg==`), which is `>= 3.22.1` (patched against `GHSA-7589-6fvf-x4pw`).

## 2. Remediation Applied

- Preserved baseline `package.json` / `package-lock.json` backups prior to testing.
- Added narrowly scoped override in root `package.json`: `"overrides": { "@prisma/config": { "effect": "3.22.6" } }`.
- Updated `package-lock.json` via `npm update effect` and verified reproducible install via `npm ci`.

## 3. Compatibility & Regression Verification

| Check | Result | Notes |
|---|---|---|
| `npm ls effect` / `npm explain effect` | **PASS** | `effect@3.22.6 overridden` under `@prisma/config@7.10.1`; `3.20.0` eliminated |
| Isolated Prisma 7 compatibility DB test (`intentflow_override_test`) | **PASS** | `validate=0`, `generate=0`, `migrate=0`, `status=0`, runtime create/read/`$transaction` rollback=`0` |
| `npm ci` | **PASS** | `added 527 packages, found 0 vulnerabilities` |
| `npm audit --omit=dev` & `npm audit` | **PASS** | Both exited `0` (`found 0 vulnerabilities`) |
| `typecheck`, `lint`, `format:check`, `test` (`21/21`), `build`, `prisma:validate`, `docker compose config --quiet` | **PASS** | All exited `0`; live `/health` and `/ready` returned `200` |

## 4. Governance & Disclaimer

This override is a temporary local/repo compatibility measure documented in [ADR-005](file:///d:/WebIntentOS/docs/decisions/ADR-005-scoped-effect-override.md) (not an official upstream Prisma endorsement) and should be removed once an official stable Prisma `7.x` release ships with `effect >= 3.22.1`.
