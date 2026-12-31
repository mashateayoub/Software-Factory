# CI image: the repository plus its dependencies. Used by ci/run-ci.sh (Jenkins and local runs).
# Layers are ordered for caching: dependencies and the browser only rebuild when a manifest changes.
FROM zricethezav/gitleaks:v8.28.0 AS gitleaks
FROM docker:28-cli AS docker-cli

FROM node:20-bookworm
LABEL org.software-factory.ci=1
COPY --from=gitleaks /usr/bin/gitleaks /usr/local/bin/gitleaks
# Docker CLI only: the sandbox tests start gate containers on the host's Docker (socket mounted
# for that one CI step).
COPY --from=docker-cli /usr/local/bin/docker /usr/local/bin/docker
# Browser for the dashboard end-to-end tests (Playwright's Chromium + system libraries); the
# version follows the lockfile, so this layer rebuilds only when dependencies change.
WORKDIR /repo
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
RUN npm ci --ignore-scripts --no-audit --no-fund
RUN npx playwright install --with-deps chromium
COPY . .
# .git is not copied. Tests that check the factory with its own tools need a commit to read.
RUN git init -q -b main && git add -A \
  && git -c user.name=ci -c user.email=ci@localhost commit -q --no-gpg-sign -m ci
RUN npx prisma generate
