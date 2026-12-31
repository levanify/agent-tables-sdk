# By digest, so the same commit always builds on the same base. For security fixes, take the new digest
# of node:26-alpine from https://hub.docker.com/_/node/tags now and then.
FROM node:26-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33 AS base

FROM base AS build
WORKDIR /app
COPY package.json ./
RUN npm install --global "$(node -p 'require("./package.json").packageManager')"
COPY . .
RUN pnpm install --frozen-lockfile \
 && pnpm build \
 && rm -rf node_modules app/node_modules packages/*/node_modules \
 && pnpm install --frozen-lockfile --prod

FROM base
ENV NODE_ENV=production HOST=0.0.0.0 PORT=4500 DATABASE=/data/tables.db
WORKDIR /app
COPY --from=build /app ./
# Only this folder is written to, and nothing is with DATABASE_URL and LINK_SECRET. The rest can be read-only.
RUN mkdir /data && chown node:node /data
USER node
EXPOSE 4500
HEALTHCHECK --interval=30s --timeout=3s --start-period=30s --start-interval=1s \
  CMD wget -q -O /dev/null "http://127.0.0.1:${PORT}/healthz" || exit 1
CMD ["node", "app/src/main.ts"]
