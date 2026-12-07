#!/usr/bin/env bash
# Full CI in containers: works on any host or Jenkins agent that has only git + docker.
# Steps: build CI image → throwaway Postgres → lint, typecheck, format, tests → secret scan.
set -euo pipefail
cd "$(dirname "$0")/.."

id="sf-ci-${BUILD_TAG:-local-$$}"
id="$(echo "$id" | tr 'A-Z' 'a-z' | tr -c 'a-z0-9-\n' '-')"
image="$id:ci"
net="$id-net"
db="$id-db"

cleanup() {
  docker rm -f "$db" >/dev/null 2>&1 || true
  docker network rm "$net" >/dev/null 2>&1 || true
  docker image rm "$image" >/dev/null 2>&1 || true
}
trap cleanup EXIT

echo "== build CI image"
docker build -q -f ci/Dockerfile -t "$image" . >/dev/null

echo "== start PostgreSQL"
docker network create "$net" >/dev/null
docker run -d --name "$db" --network "$net" \
  -e POSTGRES_USER=factory -e POSTGRES_PASSWORD=factory -e POSTGRES_DB=factory \
  postgres:16-alpine >/dev/null
for _ in $(seq 1 60); do
  docker exec "$db" pg_isready -U factory -d factory >/dev/null 2>&1 && break
  sleep 1
done
docker exec "$db" pg_isready -U factory -d factory >/dev/null

run() {
  docker run --rm --network "$net" \
    -e DATABASE_URL="postgresql://factory:factory@$db:5432/factory?schema=public" \
    -e FACTORY_LIVE_TESTS=0 -e CI=true \
    "$image" bash -c "$1"
}

echo "== migrate, lint, typecheck, format, dashboard build"
run 'npx prisma migrate deploy && npm run -s lint && npm run -s typecheck && npm run -s format:check && npm run -s web:build'
echo "== tests (unit, integration, PostgreSQL)"
run 'npm test'
echo "== dashboard end-to-end (Playwright, Chromium)"
run 'npm run -s test:e2e'
echo "== dependency audit (production, report only)"
run 'npm audit --omit=dev || true'
echo "== secret scan"
run 'gitleaks dir /repo --no-banner --redact'
echo "== CI passed"
