#!/usr/bin/env bash
# Full CI in containers: works on any host or Jenkins agent that has only git + docker.
# Steps: build CI image → throwaway Postgres → lint, typecheck, format, tests → secret scan.
set -euo pipefail
cd "$(dirname "$0")/.."

id="sf-ci-${BUILD_TAG:-local-$$}"
id="$(echo "$id" | tr 'A-Z' 'a-z' | tr -c 'a-z0-9-\n' '-')"
image="$id:ci"
cache="software-factory-ci:latest" # kept between builds so unchanged layers are reused
net="$id-net"
db="$id-db"
# Scratch space for the sandbox tests, at the same path on the host and in the test container:
# gate containers are started on the host's Docker and bind-mount paths the tests create here.
shared="/tmp/$id-sandbox"

cleanup() {
  docker run --rm -v /tmp:/host-tmp --entrypoint rm "$image" -rf "/host-tmp/$id-sandbox" >/dev/null 2>&1 || true
  docker rm -f "$db" >/dev/null 2>&1 || true
  docker network rm "$net" >/dev/null 2>&1 || true
  docker image rm "$image" >/dev/null 2>&1 || true # the cache tag keeps the layers
  docker image prune -f --filter label=org.software-factory.ci=1 >/dev/null 2>&1 || true
}
trap cleanup EXIT

echo "== build CI image"
docker build -q -f ci/Dockerfile -t "$image" -t "$cache" . >/dev/null

echo "== start PostgreSQL"
docker network create "$net" >/dev/null
docker run -d --name "$db" --network "$net" \
  -e POSTGRES_USER=factory -e POSTGRES_PASSWORD=factory -e POSTGRES_DB=factory \
  postgres:16-alpine >/dev/null
# Over TCP: during first-time init PostgreSQL runs a temporary server on the Unix socket only, then
# restarts, so a socket check can pass just before the database goes away again.
for _ in $(seq 1 60); do
  docker exec "$db" pg_isready -h 127.0.0.1 -U factory -d factory >/dev/null 2>&1 && break
  sleep 1
done
docker exec "$db" pg_isready -h 127.0.0.1 -U factory -d factory >/dev/null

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
echo "== sandbox and secret-scan tests (gate containers on the host's Docker)"
# The only step with the Docker socket. FACTORY_REQUIRE_SANDBOX_TESTS turns "Docker unavailable"
# into a failure, so CI can never pass with the security tests silently skipped.
# Runs as uid 1001, a user the node image does not have, with private (0700) worktrees: gate
# containers must follow the factory's own user rather than assume the image's.
sock_gid="$(docker run --rm -v /var/run/docker.sock:/s --entrypoint stat "$image" -c %g /s)"
docker run --rm -v /tmp:/host-tmp --entrypoint install "$image" -d -o 1001 -g 1001 -m 700 "/host-tmp/$id-sandbox"
docker run --rm --network "$net" --user 1001:1001 --group-add "$sock_gid" \
  -v /var/run/docker.sock:/var/run/docker.sock -v "$shared:$shared" -e TMPDIR="$shared" -e HOME="$shared" \
  -e DATABASE_URL="postgresql://factory:factory@$db:5432/factory?schema=public" \
  -e FACTORY_LIVE_TESTS=0 -e CI=true -e FACTORY_REQUIRE_SANDBOX_TESTS=1 \
  "$image" bash -c 'npx vitest run --configLoader runner packages/quality-gates/test/sandbox.test.ts tests/integration/sandboxed-gates.test.ts tests/integration/sandboxed-checks.test.ts tests/integration/agent-sandbox.test.ts tests/integration/docker-guard.test.ts tests/integration/dependency-lock.test.ts tests/integration/cli-package.test.ts'
echo "== dashboard end-to-end (Playwright, Chromium)"
run 'npm run -s test:e2e'
echo "== dependency audit (production, report only)"
run 'npm audit --omit=dev || true'
echo "== secret scan"
run 'gitleaks dir /repo --no-banner --redact'
echo "== CI passed"
