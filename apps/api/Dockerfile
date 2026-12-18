# Build context is the repository root (see docker-compose.build.yml), because
# this is an npm workspace: the api package depends on the root package.json/
# package-lock.json and its workspace siblings' manifests for `npm ci`. The one
# image builds both the API and the Vue SPA and serves the SPA itself.

FROM node:26-alpine AS base
WORKDIR /app

# ---------- Install all workspace deps (incl. dev, for building) ----------
FROM base AS deps
COPY package.json package-lock.json ./
COPY apps/api/package.json ./apps/api/package.json
COPY apps/web/package.json ./apps/web/package.json
COPY packages/shared/package.json ./packages/shared/package.json
RUN npm ci

# ---------- Build the API and the SPA ----------
FROM deps AS build
COPY tsconfig.base.json ./
COPY apps/api ./apps/api
COPY apps/web ./apps/web
COPY packages/shared ./packages/shared
# The shared package first: both apps compile against its declarations, and the
# API imports its compiled output at runtime. The development-only admin
# session (cli/dev-admin-session.ts) is deleted: it stays out of the image.
RUN npm run build --workspace packages/shared \
  && npm run build --workspace apps/api \
  && npm run build --workspace apps/web \
  && rm apps/api/dist/cli/dev-admin-session.*

# ---------- Production-only dependencies (API runtime) ----------
FROM base AS prod-deps
COPY package.json package-lock.json ./
COPY apps/api/package.json ./apps/api/package.json
COPY apps/web/package.json ./apps/web/package.json
COPY packages/shared/package.json ./packages/shared/package.json
# Only what the API itself runs. A plain `npm ci --omit=dev` would install the
# runtime dependencies of every workspace, so vue & co. would ship in an image
# that never executes them — the SPA is a static bundle built above.
# Deliberately without `--include-workspace-root`: the root has no runtime
# dependencies, but its dev tools (tsx, typescript, esbuild) are marked
# "devOptional" in the lockfile — vite names them as optional peers, and Vue
# Router 5 pulls vite in — and `--omit=dev` keeps devOptional packages.
# The web manifest is still copied because npm ci checks the lockfile against
# every workspace; a link it leaves behind would point nowhere here, so it goes.
RUN npm ci --omit=dev -w apps/api \
  && rm -f node_modules/@sevenbowls/web

# ---------- Production image ----------
FROM node:26-alpine AS production
ENV NODE_ENV=production
WORKDIR /app

RUN addgroup -g 1001 -S nodejs && adduser -S sevenbowls -u 1001 -G nodejs

# pg_dump and psql for backup.sh/restore.sh, matching the server's major
# version: pg_dump refuses a server newer than itself.
RUN apk add --no-cache postgresql18-client

COPY --from=prod-deps --chown=sevenbowls:nodejs /app/node_modules ./node_modules
COPY --from=build --chown=sevenbowls:nodejs /app/apps/api/dist ./apps/api/dist
COPY --from=build --chown=sevenbowls:nodejs /app/apps/web/dist ./apps/web/dist
# node_modules/@sevenbowls/shared is a symlink into packages/shared, so the package
# has to be here too — its manifest for the resolver, its dist for the code.
COPY --from=build --chown=sevenbowls:nodejs /app/packages/shared/dist ./packages/shared/dist
COPY --chown=sevenbowls:nodejs packages/shared/package.json ./packages/shared/package.json
COPY --chown=sevenbowls:nodejs apps/api/package.json ./apps/api/package.json
COPY --chown=sevenbowls:nodejs package.json ./package.json
# Run from outside with `docker compose exec` (README, "Backup & restore").
# Owned by root: the app user can run them, not change them.
COPY scripts/backup.sh scripts/restore.sh scripts/backup-files.sh scripts/restore-files.sh scripts/maintenance.sh scripts/admin-create.sh scripts/admin-recover.sh ./scripts/

# The mount point of the files volume (docker-compose.yml). A named volume
# takes over the owner of the directory it is mounted on, so the app user can
# write to it from the first start; a bind mount keeps the host's owner.
RUN mkdir -p /data/files && chown sevenbowls:nodejs /data/files

USER sevenbowls
EXPOSE 3000

# The JSON version endpoint is the liveness target ('/' serves the SPA).
HEALTHCHECK --interval=30s --timeout=3s --start-period=15s --retries=3 \
  CMD node -e "require('http').get('http://localhost:'+(process.env.PORT||3000)+'/api/v1/version', r => process.exit(r.statusCode === 200 ? 0 : 1)).on('error', () => process.exit(1))"

CMD ["node", "apps/api/dist/index.js"]
