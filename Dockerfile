# One image for app and worker (DEL-4): multi-stage, Next.js standalone output, non-root.
# Node 26 ships without corepack, so pnpm is installed at the version pinned in package.json.
ARG NODE_IMAGE=node:26.13.0-bookworm-slim

FROM ${NODE_IMAGE} AS deps
WORKDIR /app
# Keep in step with package.json "packageManager" (pnpm refuses a mismatch).
RUN npm install -g pnpm@12.15.0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile

FROM deps AS build
# Explicit copies (and .dockerignore): .env*, host node_modules and research stay out.
COPY next.config.ts tsconfig.json tsconfig.worker.json ./
COPY src ./src
ENV NEXT_TELEMETRY_DISABLED=1
RUN pnpm build && pnpm exec tsc -p tsconfig.worker.json

# Production dependencies only, for the migration runner (the Next.js standalone trace
# does not include drizzle-orm's migrator).
FROM deps AS prod-deps
RUN pnpm install --frozen-lockfile --prod --offline

FROM ${NODE_IMAGE} AS runtime
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build --chown=node:node /app/.next/static ./.next/static
# Add `COPY --from=build --chown=node:node /app/public ./public` when public/ is created.
# Migrations: `docker run <image> node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON
# /app/migrate/src/db/migrate.ts` with DATABASE_URL set to the migration role.
# Root-owned and read-only for the runtime user. lazy: the full production node_modules
# is copied (~duplicates the standalone trace); bundle the runner if image size matters.
COPY --from=prod-deps /app/node_modules ./migrate/node_modules
COPY package.json ./migrate/package.json
COPY src/db/migrate.ts ./migrate/src/db/migrate.ts
# First platform owner (DEC-036), once per server, from the server terminal:
#   cd /app/migrate && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON src/db/vendor-bootstrap.ts \
#     --email ... --nama "..." --cidr ... --label "..."   (DATABASE_URL = migration role; password prompted)
COPY src/db/vendor-bootstrap.ts ./migrate/src/db/vendor-bootstrap.ts
# Emergency console address while IP enforcement is on (HYG-012, 0179), from the server terminal:
#   cd /app/migrate && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON src/db/vendor-allow-address.ts \
#     <ip/cidr> --operator "<name>" --reason "..."   (DATABASE_URL = migration role)
COPY src/db/vendor-allow-address.ts ./migrate/src/db/vendor-allow-address.ts
# Event receipts that failed too often, back in the queue once the cause is repaired (OBSERVABILITY.md, worker-stalled):
#   cd /app/migrate && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON src/db/receipt-retry.ts <consumer> [<receipt id>... \
#     --operator "<name>" --reason "..."]   (DATABASE_URL = migration role)
COPY src/db/receipt-retry.ts ./migrate/src/db/receipt-retry.ts
COPY src/auth/policy.ts ./migrate/src/auth/policy.ts
COPY drizzle ./migrate/drizzle
# Compiled background worker scheduler (DEL-4, OBS-3): runs from this same image via
#   node /app/migrate/worker/workers/runner.js  (APP_DATABASE_URL = clinic_app role)
# Storage location confirmation (`pnpm storage:confirm`, ARCH-10): runs from this same image via
#   node /app/migrate/worker/db/storage-confirm.js  (DATABASE_URL = migration role)
COPY --from=build /app/build/worker ./migrate/worker
USER node
EXPOSE 3000
CMD ["node", "server.js"]
