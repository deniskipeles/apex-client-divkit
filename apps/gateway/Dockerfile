# Build the gateway (Nitro server + dashboard) and ship only the Nitro output.
FROM node:22-slim AS build
RUN corepack enable
WORKDIR /app
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY packages/contract/package.json packages/contract/
COPY packages/workspace-bin packages/workspace-bin
COPY apps/gateway/package.json apps/gateway/
RUN pnpm install --frozen-lockfile --filter @apex/gateway...
COPY apps/gateway apps/gateway
RUN pnpm -C apps/gateway run build

FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production PORT=3000
COPY --from=build /app/apps/gateway/.output ./.output
EXPOSE 3000
CMD ["node", ".output/server/index.mjs"]
