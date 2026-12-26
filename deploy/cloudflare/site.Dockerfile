# The site image with its pack and fake data baked in, because a Cloudflare
# container has no volumes to mount. Real hospitals use ../site.Dockerfile.
# Build from the repo root with --build-arg SITE_ID=<id>.
FROM node:22-slim AS base
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/contracts packages/contracts
COPY apps/site apps/site

FROM base AS store
ARG SITE_ID
COPY tools/dev tools/dev
RUN pnpm install --frozen-lockfile --prod --filter @fbs/site... --filter @fbs/dev...
COPY sites/${SITE_ID} sites/${SITE_ID}
RUN node tools/dev/data.ts ${SITE_ID} \
 && PACK_DIR=sites/${SITE_ID} NATIVE_DIR=data/${SITE_ID}/native STORE_PATH=/store.duckdb LINK_PATH=/link.duckdb node apps/site/src/main.ts build

FROM base
ARG SITE_ID
RUN pnpm install --frozen-lockfile --prod --filter @fbs/site...
COPY sites/${SITE_ID}/site.json /pack/site.json
# Only the de-identified store. Native data and the link back to it stay in the stage above.
COPY --from=store /store.duckdb /store/store.duckdb
RUN chown -R node /store
USER node
ENV PACK_DIR=/pack STORE_PATH=/store/store.duckdb AUDIT_URL=http://audit/
CMD ["node", "apps/site/src/main.ts", "serve"]
