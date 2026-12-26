# syntax=docker/dockerfile:1
# Prompt #28/#28.8: multi-stage production image for the Next.js standalone server.
# Build context is `apps/web` (independent frontend deploy).
# web is UI only: no API secrets, database URL or business logic in this image.

FROM node:20-bookworm-slim AS builder
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:20-bookworm-slim AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV HOSTNAME=0.0.0.0
ENV PORT=3000
RUN groupadd --system --gid 1001 nodejs \
 && useradd --system --uid 1001 --gid nodejs --create-home appuser

# Next.js standalone output already contains the traced production node_modules.
COPY --from=builder --chown=appuser:nodejs /app/.next/standalone ./
# Static assets are not copied into standalone automatically.
COPY --from=builder --chown=appuser:nodejs /app/.next/static ./.next/static

USER appuser
EXPOSE 3000
CMD ["node", "server.js"]
