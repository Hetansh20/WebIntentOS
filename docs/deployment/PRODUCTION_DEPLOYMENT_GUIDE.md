# Production Deployment Guide

**Project**: IntentFlow (`SNH-WD-05`)  
**Target Topology**: Vercel (Frontend SPA + Same-Origin `/api/*` Proxy) → Dockerized Node 24 Backend (`backend/Dockerfile` `runtime` target) → Managed PostgreSQL 16 (e.g., Neon)

---

## 1. Prerequisites & Accounts

1. **GitHub** (`https://github.com/Hetansh20/WebIntentOS`) — repository access and GitHub Actions enabled.
2. **Managed PostgreSQL 16** (e.g., Neon free/starter project, TLS required).
3. **Container Backend Host** (e.g., Render Web Service or Railway Docker Service, supporting HTTPS, `PORT`, and SSE streaming).
4. **Vercel** — frontend hosting for `frontend/dist` with `/api/(.*)` reverse-proxy rewrite.
5. **Google AI Studio** — `GEMINI_API_KEY` for server-side Gemini (`gemini-2.5-flash`).

---

## 2. Step-by-Step Deployment Procedure

### Step 1: Provision Managed PostgreSQL 16
1. Create a dedicated PostgreSQL 16 database (e.g., `intentflow_demo`) in your chosen provider (e.g., Neon).
2. Obtain the direct PostgreSQL connection string (`sslmode=require` as required by the provider). Never commit it to Git.

### Step 2: Run Controlled Migrations & Synthetic Demo Initialization (`IF-116`)
Use the `migrator` target of `backend/Dockerfile` (which contains `prisma` CLI and `tsx`):
```powershell
docker build -f backend/Dockerfile --target migrator -t intentflow-migrator:release .
docker run --rm -e DATABASE_URL="<PRIVATE_DIRECT_DATABASE_URL>" -e ALLOW_PROD_SEED="true" intentflow-migrator:release sh -c "npm run db:migrate --workspace=@intentflow/backend && npm run db:migrate:status --workspace=@intentflow/backend && npm run db:seed --workspace=@intentflow/backend && npm run auth:provision-demo --workspace=@intentflow/backend && npm run db:verify --workspace=@intentflow/backend"
```
Capture the generated demo credentials securely in your password manager (never commit `.demo-credentials.local.json` or print passwords to CI logs).

### Step 3: Deploy Backend (`backend/Dockerfile`, `runtime` target)
1. Configure the backend service with **Repository Root** as the Docker build context and `backend/Dockerfile` (`--target runtime`).
2. Configure all required environment variables from [PRODUCTION_ENVIRONMENT_REFERENCE.md](./PRODUCTION_ENVIRONMENT_REFERENCE.md) privately in the provider dashboard.
3. Verify `GET https://<BACKEND_HOST>/health` returns `200` and `GET https://<BACKEND_HOST>/ready` returns `200` with PostgreSQL connected.

### Step 4: Configure & Deploy Vercel Frontend
1. Update `/api/(.*)` in `vercel.json` from the placeholder `https://api.intentflow.example.com/api/$1` to `https://<BACKEND_HOST>/api/$1`.
2. Commit and push `vercel.json` to `main`.
3. Import `Hetansh20/WebIntentOS` in Vercel with:
   - **Root Directory**: `.` (monorepo root)
   - **Build Command**: `npm run build --workspace=@intentflow/shared && npm run build --workspace=@intentflow/frontend`
   - **Output Directory**: `frontend/dist`
   - **Node.js Version**: `24.x`
   - **Environment Variables**: `VITE_API_BASE_URL=/api/v1` (non-secret)
4. Set `APP_ORIGIN=https://<ACTUAL_VERCEL_DOMAIN>` on the backend service and restart/redeploy.

### Step 5: Post-Deployment Verification
1. `GET https://<VERCEL_DOMAIN>/api/v1/health` → `200 OK`
2. `GET https://<VERCEL_DOMAIN>/api/v1/ready` → `200 OK`
3. Sign in via browser on `https://<VERCEL_DOMAIN>/login`, verify `HttpOnly; Secure; SameSite=Lax` cookie, run Scenario 01 (read-only) and Scenario 05 (Viewer denial `403`/`BLOCKED`).
