# Database Release Runbook (`IF-116`)

**Scope**: Production schema migrations, synthetic demo seeding, and demo account provisioning using `backend/Dockerfile` (`migrator` target).

---

## 1. Why a Separate `migrator` Target Exists (`IF-116`)

The production `runtime` image installs only production dependencies (`npm ci --omit=dev`). `prisma` CLI and `tsx` are development dependencies. Therefore, all database release operations run in the dedicated `migrator` target (`FROM builder AS migrator`, non-root `USER node`).

---

## 2. Production Migration Procedure

1. **Take a pre-migration backup/snapshot** in your managed PostgreSQL dashboard (e.g., Neon branch/snapshot).
2. **Verify target `DATABASE_URL`** points to the intended production/demo database (never `intentflow` local dev or `intentflow_test`). If the provider supplies separate pooled and direct URLs, use the **direct** connection URL for `prisma migrate deploy`.
3. **Apply migrations (never `migrate dev`, `migrate reset`, or `db push`)**:
   ```powershell
   docker run --rm -e DATABASE_URL="<DIRECT_DATABASE_URL>" intentflow-migrator:release npm run db:migrate --workspace=@intentflow/backend
   docker run --rm -e DATABASE_URL="<DIRECT_DATABASE_URL>" intentflow-migrator:release npm run db:migrate:status --workspace=@intentflow/backend
   ```
4. **Expected result**: All `9` migrations in `backend/prisma/migrations/` applied; `Database schema is up to date!`.

---

## 3. One-Time Synthetic Demo Initialization

Only for a **dedicated hackathon demonstration database** (never on a database holding real user data, and never on every container restart):
```powershell
docker run --rm -e DATABASE_URL="<DIRECT_DATABASE_URL>" -e ALLOW_PROD_SEED="true" intentflow-migrator:release npm run db:seed --workspace=@intentflow/backend
docker run --rm -e DATABASE_URL="<DIRECT_DATABASE_URL>" intentflow-migrator:release npm run db:verify --workspace=@intentflow/backend
```
Note: `prisma/seed.ts` refuses to run when `NODE_ENV=production` unless `ALLOW_PROD_SEED=true` is explicitly set.

---

## 4. Demo Account Provisioning

```powershell
docker run --name intentflow-provision -e DATABASE_URL="<DIRECT_DATABASE_URL>" intentflow-migrator:release npm run auth:provision-demo --workspace=@intentflow/backend
docker cp intentflow-provision:/app/backend/.demo-credentials.local.json ./backend/.demo-credentials.local.json
docker rm intentflow-provision
```
`backend/.demo-credentials.local.json` is gitignored. Transfer judge/demo credentials via an encrypted channel and never commit or log them.

---

## 5. Rollback Limitations

- Reverting application container code does **not** automatically reverse applied Prisma SQL migrations.
- Restore from the pre-migration PostgreSQL snapshot/branch if a schema migration must be rolled back.
