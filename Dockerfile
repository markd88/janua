FROM node:26-bookworm-slim AS base
ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
RUN npm install -g pnpm@12.30.1
WORKDIR /app

FROM base AS manifests
RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 make g++ \
  && rm -rf /var/lib/apt/lists/*
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc .pnpmfile.mjs ./
COPY packages/api/package.json packages/api/package.json
COPY packages/widget/package.json packages/widget/package.json
COPY packages/admin/package.json packages/admin/package.json
COPY packages/api-client-generator/package.json packages/api-client-generator/package.json

FROM manifests AS deps
RUN pnpm install --frozen-lockfile

# Only what the server needs to run. The admin and widget are used as built files.
FROM manifests AS prod-deps
RUN pnpm install --frozen-lockfile --prod --filter @janua/api

FROM deps AS build
COPY . .
RUN pnpm build

FROM base AS runtime
ENV NODE_ENV=production
ENV PORT=3000
ENV JANUA_DB_PATH=/app/data/janua.db
ENV JANUA_CONFIG_DIR=/app/config
ENV JANUA_AGENT_CONFIG_PATH=/app/config/agent-config.json
WORKDIR /app
COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=prod-deps /app/packages/api ./packages/api
COPY --from=build /app/packages/api/dist ./packages/api/dist
COPY --from=build /app/packages/api/src/db/migrations ./packages/api/src/db/migrations
COPY --from=build /app/packages/widget/dist ./packages/widget/dist
COPY --from=build /app/packages/admin/dist ./packages/admin/dist
COPY package.json pnpm-workspace.yaml ./
RUN mkdir -p /app/data /app/config
# Only the release workflow sets this. Without it, Janua says that it was built from source.
ARG JANUA_RELEASE=false
ENV JANUA_RELEASE=$JANUA_RELEASE
LABEL org.opencontainers.image.source="https://github.com/markd88/janua" \
  org.opencontainers.image.description="Self-hosted AI lead capture for your website" \
  org.opencontainers.image.licenses="MIT"
EXPOSE 3000
CMD ["node", "packages/api/dist/server.js"]
