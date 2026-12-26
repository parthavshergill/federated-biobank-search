# Build from the repo root: docker build -f deploy/hub.Dockerfile .
FROM node:22-slim
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/contracts packages/contracts
COPY apps/hub apps/hub
RUN pnpm install --frozen-lockfile --prod --filter @fbs/hub...
USER node
EXPOSE 8080
CMD ["node", "apps/hub/src/main.ts"]
