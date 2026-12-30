#!/usr/bin/env bash
set -euo pipefail
for file in scripts/*.sh; do bash -n "$file"; done
find src scripts tests -name '*.js' -print0 | xargs -0 -n1 node --check
node --check scripts/load.mjs
node --check jest.config.js
node --check .sequelizerc
if grep -rnE --include='*.js' '^[[:space:]]*(debugger\b|<<<<<<<|>>>>>>>)|\.(test|it)\.only\(|(describe|it|test)\.(only|skip)\(' src scripts tests; then
  echo 'Remove debug statements, merge markers and focused or skipped tests' >&2
  exit 1
fi
