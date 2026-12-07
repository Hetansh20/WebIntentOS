# Rollback and Recovery Runbook

---

## 1. Application Rollback

- **Backend Container Rollback**: Redeploy the previous known-good container image tag or Git commit SHA (`9d93452915bd2dc44ae7af4cbe497ec566b98c16` or prior release tag) in your backend host dashboard.
- **Frontend Rollback (Vercel)**: Use Vercel Dashboard → Deployments → **Promote to Production** on the previous verified deployment.
- **Configuration Rollback**: Revert `APP_ORIGIN`, `AI_ENABLED`, or environment variables in the provider dashboard and restart the service.

---

## 2. Database Rollback Limitations

- Reverting application code or container images does **not** automatically undo `prisma migrate deploy` schema changes.
- Always take a managed PostgreSQL snapshot/branch before running `db:migrate`. To roll back a schema change, restore the pre-migration snapshot/branch and redeploy the matching application commit.

---

## 3. Controlled Demo Reset (Owner-Operated Only)

There is **no** public database reset endpoint. To restore synthetic demo data on a dedicated demonstration database, the owner must run `migrator` manually against the isolated demo database with `ALLOW_PROD_SEED=true`.
