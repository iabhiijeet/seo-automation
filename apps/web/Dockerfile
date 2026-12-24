# syntax=docker/dockerfile:1
# Prompt #28: multi-stage production image for the Next.js standalone server.
# Build context is the repository root (see docker-compose.prod.yml).
# apps/web is UI only: no API secrets, database URL or business logic in this image.

FROM node:20-bookworm-slim AS builder
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
COPY packages/shared/package.json packages/shared/package.json
COPY prisma/schema.prisma prisma/schema.prisma
COPY tsconfig.base.json tsconfig.base.json
RUN npm ci --workspace=apps/web --workspace=packages/shared --include-workspace-root

COPY prisma/ prisma/
COPY packages/shared/ packages/shared/
COPY apps/web/ apps/web/
RUN npm run build -w packages/shared \
 && npm run build -w apps/web

FROM node:20-bookworm-slim AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV HOSTNAME=0.0.0.0
ENV PORT=3000
RUN groupadd --system --gid 1001 nodejs \
 && useradd --system --uid 1001 --gid nodejs --create-home appuser

# Next.js standalone output already contains the traced production node_modules.
COPY --from=builder --chown=appuser:nodejs /app/apps/web/.next/standalone ./
# Static assets are not copied into standalone automatically.
COPY --from=builder --chown=appuser:nodejs /app/apps/web/.next/static ./apps/web/.next/static

USER appuser
EXPOSE 3000
CMD ["node", "apps/web/server.js"]
