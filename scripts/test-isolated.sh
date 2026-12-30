#!/usr/bin/env bash
# One disposable server per run, reachable only on a random loopback port.
set -euo pipefail
cd "$(dirname "$0")/.."

export NODE_ENV=test PAYMENT_MODE=legacy DB_TEST_HOST=127.0.0.1 DB_TEST_NAME=flightstest DB_TEST_USER=flighttests
DB_TEST_PASSWORD=$(openssl rand -hex 32)
JWT_SECRET=$(openssl rand -hex 32)
export DB_TEST_PASSWORD JWT_SECRET
MYSQL_ROOT_PASSWORD=$(openssl rand -hex 32)
export MYSQL_ROOT_PASSWORD MYSQL_PASSWORD="$DB_TEST_PASSWORD"
cid=$(docker run --rm -d -p 127.0.0.1::3306 \
  -e MYSQL_ROOT_PASSWORD -e MYSQL_PASSWORD \
  -e MYSQL_USER="$DB_TEST_USER" -e MYSQL_DATABASE="$DB_TEST_NAME" mysql:8.0)
trap 'docker stop "$cid" >/dev/null' EXIT
rid=$(docker run --rm -d -p 127.0.0.1::6379 redis:7-alpine)
trap 'docker stop "$rid" "$cid" >/dev/null' EXIT
REDIS_TEST_URL="redis://127.0.0.1:$(docker port "$rid" 6379/tcp | cut -d: -f2)"
export REDIS_TEST_URL
unset MYSQL_ROOT_PASSWORD MYSQL_PASSWORD
port=$(node -e "const s=require('net').createServer().listen(0,'127.0.0.1',()=>{console.log(s.address().port);s.close()})")
export KAFKA_TEST_BROKER=127.0.0.1:$port
kid=$(docker run --rm -d -p "127.0.0.1:$port:9092" \
  -e KAFKA_NODE_ID=1 -e KAFKA_PROCESS_ROLES=broker,controller \
  -e KAFKA_LISTENERS=PLAINTEXT://:9092,CONTROLLER://:9093 \
  -e KAFKA_ADVERTISED_LISTENERS=PLAINTEXT://$KAFKA_TEST_BROKER \
  -e KAFKA_CONTROLLER_LISTENER_NAMES=CONTROLLER \
  -e KAFKA_CONTROLLER_QUORUM_VOTERS=1@localhost:9093 \
  -e KAFKA_LISTENER_SECURITY_PROTOCOL_MAP=CONTROLLER:PLAINTEXT,PLAINTEXT:PLAINTEXT \
  -e KAFKA_OFFSETS_TOPIC_REPLICATION_FACTOR=1 -e KAFKA_GROUP_INITIAL_REBALANCE_DELAY_MS=0 \
  apache/kafka:4.1.1)
trap 'docker stop "$kid" "$rid" "$cid" >/dev/null' EXIT
MOCK_WEBHOOK_SECRET=$(openssl rand -hex 32)
export MOCK_WEBHOOK_SECRET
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
DB_TEST_SERVER_KEY=$(docker exec "$cid" cat /var/lib/mysql/public_key.pem | openssl pkey -pubin -pubout)
export DB_TEST_SERVER_KEY

npm run db:migrate:test
unset SEED_ADMIN_PASSWORD
seed_counts() {
  docker exec "$cid" sh -c 'MYSQL_PWD="$MYSQL_PASSWORD" mysql -u"$MYSQL_USER" "$MYSQL_DATABASE" -N -e "
    SELECT (SELECT COUNT(*) FROM Airplanes), (SELECT COUNT(*) FROM Seats),
           (SELECT COUNT(*) FROM Airports), (SELECT COUNT(*) FROM Cities),
           (SELECT COUNT(*) FROM Flights), (SELECT COUNT(*) FROM Users)"'
}
npm run db:seed:test
initial=$(seed_counts)
npm run db:seed:test
[[ "$initial" == "$(seed_counts)" ]] || { echo 'Repeated seed changed counts' >&2; exit 1; }
NODE_OPTIONS=--experimental-vm-modules npm test -- "$@"
