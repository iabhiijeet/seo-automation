# syntax=docker/dockerfile:1
# Prompt #28: multi-stage production image for the Next.js standalone server.
# Build context is `apps/` (the project root; see docker-compose.prod.yml).
# web is UI only: no API secrets, database URL or business logic in this image.

FROM node:20-bookworm-slim AS builder
WORKDIR /app
COPY package.json package-lock.json ./
COPY api/package.json api/package.json
COPY web/package.json web/package.json
COPY packages/shared/package.json packages/shared/package.json
COPY tsconfig.base.json tsconfig.base.json
RUN npm ci --workspace=web --workspace=packages/shared --include-workspace-root

COPY packages/shared/ packages/shared/
COPY web/ web/
RUN npm run build -w packages/shared \
 && npm run build -w web

FROM node:20-bookworm-slim AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV HOSTNAME=0.0.0.0
ENV PORT=3000
RUN groupadd --system --gid 1001 nodejs \
 && useradd --system --uid 1001 --gid nodejs --create-home appuser

# Next.js standalone output already contains the traced production node_modules.
COPY --from=builder --chown=appuser:nodejs /app/web/.next/standalone ./
# Static assets are not copied into standalone automatically.
COPY --from=builder --chown=appuser:nodejs /app/web/.next/static ./web/.next/static

USER appuser
EXPOSE 3000
CMD ["node", "web/server.js"]
