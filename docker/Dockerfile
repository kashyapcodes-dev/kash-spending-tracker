# syntax=docker/dockerfile:1
# Kash app image: Next.js standalone server plus the migration and config-check helpers.
# Builds for linux/amd64 and linux/arm64 (docker buildx build --platform linux/amd64,linux/arm64).

ARG NODE_VERSION=24
FROM node:${NODE_VERSION}-alpine AS base
RUN corepack enable
WORKDIR /app

# 1. Prune the monorepo to what apps/web needs, so the build context stays small.
FROM base AS pruner
COPY . .
RUN pnpm dlx turbo@2.11.11 prune @kash/web --docker

# 2. Install dependencies from the pruned manifests (cacheable layer).
FROM base AS builder
COPY --from=pruner /app/out/json/ .
COPY --from=pruner /app/out/pnpm-lock.yaml ./pnpm-lock.yaml
COPY --from=pruner /app/pnpm-workspace.yaml ./pnpm-workspace.yaml
RUN --mount=type=cache,id=pnpm,target=/root/.local/share/pnpm/store pnpm install --frozen-lockfile
COPY --from=pruner /app/out/full/ .
ENV NEXT_TELEMETRY_DISABLED=1
RUN pnpm --filter @kash/web build
# Bundle the helpers the entrypoint runs, so the runtime image needs no TypeScript tooling.
RUN pnpm exec esbuild packages/db/src/migrate-cli.ts --bundle --platform=node --format=esm \
      --banner:js="import { createRequire } from 'module'; const require = createRequire(import.meta.url);" \
      --outfile=/helpers/migrate.mjs \
 && pnpm exec esbuild packages/core/src/config/check.ts --bundle --platform=node --format=esm \
      --outfile=/helpers/check-config.mjs

# 3. Runtime image: no source, no dev dependencies, no .env, non-root.
FROM node:${NODE_VERSION}-alpine AS runner
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0
WORKDIR /app
RUN addgroup -S -g 10001 kash && adduser -S -u 10001 -G kash kash
COPY --from=builder --chown=kash:kash /app/apps/web/.next/standalone ./
COPY --from=builder --chown=kash:kash /app/apps/web/.next/static ./apps/web/.next/static
COPY --from=builder --chown=kash:kash /app/apps/web/public ./apps/web/public
COPY --from=builder --chown=kash:kash /helpers/ ./
COPY --from=builder --chown=kash:kash /app/packages/db/drizzle ./drizzle
COPY --chown=kash:kash docker/entrypoint.sh ./entrypoint.sh
RUN chmod +x ./entrypoint.sh
USER kash
EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=5s --start-period=30s --retries=6 \
  CMD wget -qO- http://127.0.0.1:3000/api/v1/health >/dev/null || exit 1
ENTRYPOINT ["./entrypoint.sh"]
