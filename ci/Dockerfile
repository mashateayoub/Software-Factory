# CI image: the repository plus its dependencies. Used by ci/run-ci.sh (Jenkins and local runs).
FROM zricethezav/gitleaks:v8.28.0 AS gitleaks

FROM node:20-bookworm
COPY --from=gitleaks /usr/bin/gitleaks /usr/local/bin/gitleaks
WORKDIR /repo
COPY package.json package-lock.json ./
COPY packages/ packages/
COPY apps/ apps/
RUN npm ci --ignore-scripts --no-audit --no-fund
# Browser for the dashboard end-to-end tests (Playwright's Chromium + system libraries).
RUN npx playwright install --with-deps chromium
COPY . .
RUN npx prisma generate
