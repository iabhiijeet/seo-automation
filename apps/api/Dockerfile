# syntax=docker/dockerfile:1
# Prompt #28: multi-stage production image for the API and the BullMQ worker.
# Build context is the repository root (see docker-compose.prod.yml).
# No .env or secrets are copied into any layer.

FROM node:20-bookworm-slim AS builder
WORKDIR /app
# Prisma engine detection requires the openssl binary on bookworm-slim.
RUN apt-get update -y && apt-get install -y --no-install-recommends openssl ca-certificates \
 && rm -rf /var/lib/apt/lists/*
# Dependency manifests first for layer caching. NODE_ENV is intentionally not
# "production" here so devDependencies (TypeScript, Prisma CLI) are installed.
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
COPY packages/shared/package.json packages/shared/package.json
COPY apps/api/prisma/schema.prisma apps/api/prisma/schema.prisma
COPY tsconfig.base.json tsconfig.base.json
RUN npm ci --workspace=apps/api --workspace=packages/shared --include-workspace-root

COPY apps/api/prisma/ apps/api/prisma/
COPY packages/shared/ packages/shared/
COPY apps/api/ apps/api/
RUN npm run build -w packages/shared \
 && npm run db:generate -w apps/api \
 && npm run build -w apps/api

FROM node:20-bookworm-slim AS prod-deps
WORKDIR /app
ENV NODE_ENV=production
RUN apt-get update -y && apt-get install -y --no-install-recommends openssl ca-certificates \
 && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
COPY packages/shared/package.json packages/shared/package.json
COPY apps/api/prisma/schema.prisma apps/api/prisma/schema.prisma
COPY tsconfig.base.json tsconfig.base.json
RUN npm ci --omit=dev --workspace=apps/api --workspace=packages/shared --include-workspace-root \
 && npm cache clean --force

FROM node:20-bookworm-slim AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=4000
RUN apt-get update -y && apt-get install -y --no-install-recommends openssl ca-certificates \
 && rm -rf /var/lib/apt/lists/* \
 && groupadd --system --gid 1001 nodejs \
 && useradd --system --uid 1001 --gid nodejs --create-home appuser

COPY --from=prod-deps --chown=appuser:nodejs /app/node_modules ./node_modules
COPY --from=prod-deps --chown=appuser:nodejs /app/apps/api/node_modules ./apps/api/node_modules
# Generated Prisma client (contains the debian-openssl-3.0.x query engine).
COPY --from=builder --chown=appuser:nodejs /app/node_modules/.prisma ./node_modules/.prisma
# Prisma CLI + engines + bin link for the one-shot `npx prisma migrate deploy` service.
COPY --from=builder --chown=appuser:nodejs /app/node_modules/prisma ./node_modules/prisma
COPY --from=builder --chown=appuser:nodejs /app/node_modules/@prisma/engines ./node_modules/@prisma/engines
COPY --from=builder --chown=appuser:nodejs /app/node_modules/.bin/prisma ./node_modules/.bin/prisma
COPY --from=builder --chown=appuser:nodejs /app/apps/api/package.json ./apps/api/package.json
COPY --from=builder --chown=appuser:nodejs /app/apps/api/dist ./apps/api/dist
COPY --from=builder --chown=appuser:nodejs /app/packages/shared/package.json ./packages/shared/package.json
COPY --from=builder --chown=appuser:nodejs /app/packages/shared/dist ./packages/shared/dist
COPY --from=builder --chown=appuser:nodejs /app/apps/api/prisma ./apps/api/prisma

USER appuser
WORKDIR /app/apps/api
EXPOSE 4000
CMD ["node", "dist/server.js"]
