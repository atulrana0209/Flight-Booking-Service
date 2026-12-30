#!/usr/bin/env bash
# Only this random project owns the disposable volumes and credentials below.
set -euo pipefail
cd "$(dirname "$0")/.."
project="flightcheck$(openssl rand -hex 8)"
export COMPOSE_PROJECT_NAME="$project" COMPOSE_FILE="$PWD/docker-compose.yml" COMPOSE_DISABLE_ENV_FILE=1
export APP_IMAGE=flight-local-check:travel API_PORT=0 DB_NAME=flights_demo DB_USER=flightdemo
export PAYMENT_MODE=required PUBLIC_LIMIT=3 SWEEP_INTERVAL_MS=500
for name in MYSQL_ROOT_PASSWORD DB_PASSWORD JWT_SECRET MOCK_WEBHOOK_SECRET SEED_ADMIN_PASSWORD; do
  printf -v "$name" '%s' "$(openssl rand -hex 24)"
  export "$name"
done
if [[ ${1:-} == benchmark ]]; then
  command -v k6 >/dev/null || { echo 'Install k6 first' >&2; exit 1; }
  export PUBLIC_LIMIT=1000000 SEARCH_CACHE_ENABLED=false SWEEP_INTERVAL_MS=30000
fi
docker compose config --quiet
trap 'docker compose down --volumes' EXIT
docker compose up --wait --wait-timeout 180 --no-build || { docker compose logs --tail 15 init api api2 nginx; exit 1; }
export SMOKE_URL="http://$(docker compose port nginx 8080)"
docker compose ps --format '{{.Service}} {{.State}} {{.Health}}'
if [[ ${1:-} == benchmark ]]; then
  node scripts/benchmark.js
else
  node scripts/check-replicas.js
fi
