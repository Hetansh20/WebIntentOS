# ADR-005: Temporary Scoped `npm` Override for `@prisma/config` -> `effect@3.22.6`

- **Status**: Accepted (Temporary compatibility override until upstream Prisma 7.x updates its `effect` pin)
- **Date**: 2026-12-02

## Context
Prisma `7.10.1` (`@prisma/config@7.10.1`) exact-pins `"effect": "3.20.0"`, which is affected by security advisory `GHSA-7589-6fvf-x4pw` (`CWE-1333`, High — ReDoS in `Schema.TemplateLiteral` compiled regex affecting `effect <=3.22.0`). `npm audit --force` proposed downgrading to `prisma@6.12.0` (breaking change away from Prisma 7 `prisma.config.ts` and `@prisma/adapter-pg@7.10.1`), while `prisma@latest` (`8.0.0-rc.36`) is an unsupported release candidate.

## Decision
Add a narrowly scoped npm override in root `package.json`:

```json
"overrides": {
  "@prisma/config": {
    "effect": "3.22.6"
  }
}
```

## Alternatives Considered
1. **Downgrade to `prisma@6.12.0`**: Rejected; breaks Prisma 7 `prisma.config.ts` and `@prisma/adapter-pg` architecture.
2. **Upgrade to `prisma@8.0.0-rc.36`**: Rejected; unstable release candidate.
3. **Global `"effect": "3.22.6"` override**: Rejected in favor of scoping strictly to `@prisma/config`.

## Rationale
`effect@3.22.6` is a stable patched `3.x` release (`>= 3.22.1`) that resolves `GHSA-7589-6fvf-x4pw`. Isolated compatibility testing against a temporary PostgreSQL database confirmed `prisma validate`, `prisma generate`, `prisma migrate dev`, `prisma migrate status`, and runtime `@prisma/adapter-pg` queries + `$transaction` rollbacks all execute cleanly, while `npm ci`, `npm audit`, and `npm audit --omit=dev` all exit `0` with `0` vulnerabilities.

## Consequences
- `package.json` and `package-lock.json` pin `effect@3.22.6` under `@prisma/config@7.10.1`.
- This override is **not** an upstream Prisma endorsement; re-verify or remove it whenever Prisma `7.x` (or stable `8.x`) updates its own `effect` dependency.

## Known Trade-Offs
- Requires re-validating Prisma CLI compatibility if `@prisma/config` is upgraded later before the override is removed.
