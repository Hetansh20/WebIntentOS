# CI/CD Runbook (`IF-119`)

**Workflow File**: `.github/workflows/ci.yml`  
**Triggers**: `push` and `pull_request` on `main`  
**Permissions**: `contents: read` (least privilege)

---

## 1. CI Jobs

1. **`verify`** (Node `24`, PostgreSQL `16-alpine` service on `5433`):
   - Checks that no `.env` or `.demo-credentials.local.json` files are tracked in Git.
   - Runs `npm ci`, `npm run format:check`, `npm run typecheck`, `npm run lint` (`0` errors, `0` warnings).
   - Runs `npm run test` (`215/215`), `npm run test:security` (`12/12`), and `npm run build`.
   - Runs all `9/9` engine CLI verifiers (`actions:verify` .. `audit:verify`).
   - Runs `npx prisma validate --schema=backend/prisma/schema.prisma` and `npm run test:db` (`14/14` files, `60/60` tests against `intentflow_test`).
   - Runs `npm audit --omit=dev`.
2. **`browser-acceptance`** (`needs: verify`, Node `24`, PostgreSQL `16-alpine` service):
   - Installs Playwright `msedge` and runs `npm run test:browser` against the built frontend and guarded `intentflow_test`.
3. **`docker-build`** (`needs: verify`):
   - Verifies both `migrator` and `runtime` targets of `backend/Dockerfile` build cleanly.

---

## 2. Continuous Deployment Safety

- Ordinary PRs and CI runs use `AI_ENABLED="false"` and `DEMO_FAILURE_INJECTION_ENABLED="false"` (no live Gemini secrets required).
- Production deployment is gated on passing CI and explicit owner release authorization—uncommitted working trees are never deployed.
- **Remote CI Status**: `UNVERIFIED` locally (pending `git push` and GitHub Actions run inspection on the repository Actions tab).
