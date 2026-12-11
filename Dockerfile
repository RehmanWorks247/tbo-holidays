FROM node:24-bookworm-slim AS base
WORKDIR /app
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates openssl \
 && rm -rf /var/lib/apt/lists/*

FROM base AS dependencies
ENV CI=true NEXT_TELEMETRY_DISABLED=1
RUN npm install -g pnpm@11.9.0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/contracts/package.json packages/contracts/
COPY packages/typescript-config/package.json packages/typescript-config/
COPY packages/eslint-config/package.json packages/eslint-config/
RUN pnpm install --frozen-lockfile

FROM dependencies AS build
COPY packages/ packages/
RUN pnpm --filter @hotel/contracts build

FROM build AS api-build
COPY apps/api/ apps/api/
RUN pnpm --filter @hotel/api db:generate \
 && pnpm --filter @hotel/api build \
 && cd apps/api \
 && node -e "const { dirname, resolve } = require('node:path'); require('node:fs').cpSync(resolve(dirname(require.resolve('@prisma/client/package.json')), '../../.prisma/client'), '/generated-client', { recursive: true })"

# Keep pnpm's workspace links and the locked peer graph in the runtime image.
FROM dependencies AS api-dependencies
RUN rm -rf node_modules apps/*/node_modules packages/*/node_modules \
 && pnpm --filter-prod @hotel/api... install --offline --prod --frozen-lockfile
COPY --from=api-build /generated-client /generated-client
RUN cd apps/api \
 && node -e "const { dirname, resolve } = require('node:path'); require('node:fs').cpSync('/generated-client', resolve(dirname(require.resolve('@prisma/client/package.json')), '../../.prisma/client'), { recursive: true })"

FROM base AS api
ENV NODE_ENV=production HOST=0.0.0.0 PORT=4000
COPY --from=api-dependencies --chown=node:node /app/node_modules ./node_modules
COPY --from=api-dependencies --chown=node:node /app/apps/api/node_modules ./apps/api/node_modules
COPY --from=api-dependencies --chown=node:node /app/packages/contracts/node_modules ./packages/contracts/node_modules
COPY --from=build --chown=node:node /app/packages/contracts/package.json ./packages/contracts/
COPY --from=build --chown=node:node /app/packages/contracts/data ./packages/contracts/data
COPY --from=build --chown=node:node /app/packages/contracts/dist ./packages/contracts/dist
COPY --from=api-build --chown=node:node /app/apps/api/dist ./apps/api/dist
USER node
WORKDIR /app/apps/api
RUN node -e "if (!require('@prisma/client').Prisma.dmmf.datamodel.models.length) process.exit(1); require('@hotel/contracts')"
EXPOSE 4000
CMD ["node", "dist/main.js"]

FROM api AS migrate
COPY --from=api-build --chown=node:node /app/apps/api/prisma ./prisma
# The locked Prisma client peer supplies the CLI and the target-native schema engine.
RUN node -e "const { dirname, resolve } = require('node:path'); const manifest = require('node:module').createRequire(require.resolve('@prisma/client')).resolve('prisma/package.json'); require('node:fs').symlinkSync(resolve(dirname(manifest), require(manifest).bin.prisma), 'node_modules/prisma-migrate.cjs')"
CMD ["node", "node_modules/prisma-migrate.cjs", "migrate", "deploy", "--schema", "prisma/schema.prisma"]

FROM build AS web-build
COPY apps/web/ apps/web/
ARG NEXT_PUBLIC_API_URL
ARG NEXT_PUBLIC_SITE_URL
ARG NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY
ARG NEXT_PUBLIC_MAX_STAY_NIGHTS=30
ARG NEXT_PUBLIC_HOTEL_SUPPLIER_ENVIRONMENT=production
ARG NEXT_PUBLIC_HOTEL_RATE_CURRENCY
ARG NEXT_PUBLIC_HOTEL_STAGING_CHECKOUT=false
ENV NEXT_OUTPUT_STANDALONE=true
RUN test -n "$NEXT_PUBLIC_API_URL" && test -n "$NEXT_PUBLIC_SITE_URL" \
 && pnpm --filter @hotel/web build

FROM base AS web
ENV NODE_ENV=production HOSTNAME=0.0.0.0 PORT=3000 NEXT_TELEMETRY_DISABLED=1
COPY --from=web-build --chown=node:node /app/apps/web/.next/standalone ./
COPY --from=web-build --chown=node:node /app/apps/web/.next/static ./apps/web/.next/static
COPY --from=web-build --chown=node:node /app/apps/web/public ./apps/web/public
USER node
EXPOSE 3000
CMD ["node", "apps/web/server.js"]
