# Build from the repo root: docker build -f deploy/site.Dockerfile .
# One image for every hospital. The site pack and data are mounted, not baked in.
FROM node:22-slim
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/contracts packages/contracts
COPY apps/site apps/site
RUN pnpm install --frozen-lockfile --prod --filter @fbs/site...
RUN mkdir /store /link && chown node /store /link
USER node
CMD ["node", "apps/site/src/main.ts", "serve"]
