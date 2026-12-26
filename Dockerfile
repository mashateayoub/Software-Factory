# syntax=docker/dockerfile:1
# Software Factory: API + job worker + dashboard (served at /ui) + CLI, in one image.
# The API starts throwaway containers through the Docker guard, which runs from this image too (ADR 0027).

ARG NODE_IMAGE=node:20-bookworm-slim

FROM docker:28-cli AS docker-cli

FROM ${NODE_IMAGE} AS base
RUN apt-get update \
 && apt-get install -y --no-install-recommends git ca-certificates curl bubblewrap \
 && rm -rf /var/lib/apt/lists/*
# Docker CLI only (no daemon): gate sandboxes run on the host's Docker.
COPY --from=docker-cli /usr/local/bin/docker /usr/local/bin/docker

# ---- build: dependencies, Prisma client, dashboard ----
FROM base AS build
WORKDIR /app
# Manifests first, so the dependency layer is reused until a manifest or the lockfile changes.
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/cli/package.json apps/cli/
COPY apps/web/package.json apps/web/
COPY packages/claude-provider/package.json packages/claude-provider/
COPY packages/code-index/package.json packages/code-index/
COPY packages/codex-provider/package.json packages/codex-provider/
COPY packages/contracts/package.json packages/contracts/
COPY packages/db/package.json packages/db/
COPY packages/domain/package.json packages/domain/
COPY packages/evaluation/package.json packages/evaluation/
COPY packages/mock-provider/package.json packages/mock-provider/
COPY packages/orchestration/package.json packages/orchestration/
COPY packages/policy-engine/package.json packages/policy-engine/
COPY packages/provider-sdk/package.json packages/provider-sdk/
COPY packages/quality-gates/package.json packages/quality-gates/
COPY packages/workspace-manager/package.json packages/workspace-manager/
RUN npm ci --no-audit --no-fund
COPY . .
RUN npx prisma generate && npm run -s web:build

# ---- runtime ----
FROM base AS runtime
# Agent CLIs (pinned to the versions the adapters were validated against). Set to false for a
# smaller image that only runs the mock provider.
ARG INSTALL_AGENT_CLIS=true
ARG CODEX_VERSION=0.174.0
ARG CLAUDE_CODE_VERSION=2.1.339
ARG GH_VERSION=2.63.2
ARG TARGETARCH
RUN if [ "$INSTALL_AGENT_CLIS" = "true" ]; then \
      npm install -g --no-audit --no-fund "@openai/codex@${CODEX_VERSION}" "@anthropic-ai/claude-code@${CLAUDE_CODE_VERSION}" \
      && curl -fsSL "https://github.com/cli/cli/releases/download/v${GH_VERSION}/gh_${GH_VERSION}_linux_${TARGETARCH:-amd64}.tar.gz" \
         | tar -xz -C /tmp \
      && mv "/tmp/gh_${GH_VERSION}_linux_${TARGETARCH:-amd64}/bin/gh" /usr/local/bin/gh \
      && rm -rf /tmp/gh_* ; \
    fi
WORKDIR /app
COPY --from=build --chown=node:node /app /app
ENV NODE_ENV=production \
    FACTORY_API_HOST=0.0.0.0 \
    FACTORY_API_PORT=3100 \
    HOME=/home/node
USER node
EXPOSE 3100
HEALTHCHECK --interval=10s --timeout=5s --start-period=20s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:3100/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node_modules/.bin/tsx", "apps/api/src/main.ts"]
