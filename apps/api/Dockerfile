# syntax=docker/dockerfile:1
# Prompt #28/#28.8: multi-stage production image for the API and the BullMQ worker.
# Build context is `apps/api` (independent backend deploy on Render or Compose).
# No .env or secrets are copied into any layer.

FROM node:20-bookworm-slim AS builder
WORKDIR /app
# Prisma engine detection requires the openssl binary on bookworm-slim.
RUN apt-get update -y && apt-get install -y --no-install-recommends openssl ca-certificates \
 && rm -rf /var/lib/apt/lists/*
# Dependency manifests first for layer caching. NODE_ENV is intentionally not
# "production" here so devDependencies (TypeScript, Prisma CLI) are installed.
COPY package.json package-lock.json ./
COPY prisma/schema.prisma prisma/schema.prisma
RUN npm ci

COPY tsconfig.json ./
COPY prisma/ prisma/
COPY src/ src/
RUN npm run db:generate \
 && npm run build

FROM node:20-bookworm-slim AS prod-deps
WORKDIR /app
ENV NODE_ENV=production
RUN apt-get update -y && apt-get install -y --no-install-recommends openssl ca-certificates \
 && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
COPY prisma/schema.prisma prisma/schema.prisma
RUN npm ci --omit=dev \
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
# Generated Prisma client (contains the debian-openssl-3.0.x query engine).
COPY --from=builder --chown=appuser:nodejs /app/node_modules/.prisma ./node_modules/.prisma
# Prisma CLI + engines + bin link for the one-shot `npx prisma migrate deploy` service.
COPY --from=builder --chown=appuser:nodejs /app/node_modules/prisma ./node_modules/prisma
COPY --from=builder --chown=appuser:nodejs /app/node_modules/@prisma/engines ./node_modules/@prisma/engines
COPY --from=builder --chown=appuser:nodejs /app/node_modules/.bin/prisma ./node_modules/.bin/prisma
COPY --from=builder --chown=appuser:nodejs /app/package.json ./package.json
COPY --from=builder --chown=appuser:nodejs /app/dist ./dist
COPY --from=builder --chown=appuser:nodejs /app/prisma ./prisma

USER appuser
EXPOSE 4000
CMD ["node", "dist/server.js"]
