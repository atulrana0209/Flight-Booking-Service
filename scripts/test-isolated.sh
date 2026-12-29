#!/usr/bin/env bash
# One disposable server per run, reachable only on a random loopback port.
set -euo pipefail
cd "$(dirname "$0")/.."

export NODE_ENV=test DB_TEST_HOST=127.0.0.1 DB_TEST_NAME=flightstest DB_TEST_USER=flighttests
DB_TEST_PASSWORD=$(openssl rand -hex 32)
JWT_SECRET=$(openssl rand -hex 32)
export DB_TEST_PASSWORD JWT_SECRET
MYSQL_ROOT_PASSWORD=$(openssl rand -hex 32)
export MYSQL_ROOT_PASSWORD MYSQL_PASSWORD="$DB_TEST_PASSWORD"
cid=$(docker run --rm -d -p 127.0.0.1::3306 \
  -e MYSQL_ROOT_PASSWORD -e MYSQL_PASSWORD \
  -e MYSQL_USER="$DB_TEST_USER" -e MYSQL_DATABASE="$DB_TEST_NAME" mysql:8.0)
trap 'docker stop "$cid" >/dev/null' EXIT
unset MYSQL_ROOT_PASSWORD MYSQL_PASSWORD
DB_TEST_PORT=$(docker port "$cid" 3306/tcp | cut -d: -f2)
export DB_TEST_PORT

ready() {
  docker exec "$cid" sh -c 'MYSQL_PWD="$MYSQL_PASSWORD" mysql -h127.0.0.1 -u"$MYSQL_USER" "$MYSQL_DATABASE" -e "SELECT 1"'
}
for i in {1..90}; do
  if ready >/dev/null 2>&1; then break; fi
  sleep 1
done
ready >/dev/null

npm run db:migrate:test
npm run db:seed:test
npm test
