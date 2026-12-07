# IntentFlow Backend — Production Multi-Stage Dockerfile
FROM node:22-alpine AS builder
WORKDIR /app

# Copy workspace manifests first for layer caching
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/tsconfig.json ./packages/shared/
COPY backend/package.json backend/tsconfig.json backend/prisma.config.ts ./backend/

RUN npm ci --workspace=@intentflow/shared --workspace=@intentflow/backend --include-workspace-root

# Copy source and build shared + backend (includes Prisma generate and benchmark JSON copy)
COPY packages/shared ./packages/shared
COPY backend ./backend
COPY docs/benchmarks/benchmark-results.json ./docs/benchmarks/benchmark-results.json

RUN npm run build --workspace=@intentflow/shared && npm run build --workspace=@intentflow/backend

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=4000

COPY package.json package-lock.json ./
COPY packages/shared/package.json ./packages/shared/package.json
COPY backend/package.json backend/prisma.config.ts ./backend/

RUN npm ci --omit=dev --workspace=@intentflow/shared --workspace=@intentflow/backend --include-workspace-root && npm cache clean --force

COPY --from=builder /app/packages/shared/dist ./packages/shared/dist
COPY --from=builder /app/backend/dist ./backend/dist
COPY --from=builder /app/backend/prisma ./backend/prisma

USER node
EXPOSE 4000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 4000) + '/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "backend/dist/server.js"]
