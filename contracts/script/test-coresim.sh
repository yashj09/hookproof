#!/bin/sh
set -eu

cd "$(dirname "$0")/.."
if [ -z "${BASE_RPC_URL:-}" ] && [ -f ../.env ]; then
    BASE_RPC_URL=$(sed -nE 's/^[[:space:]]*(export[[:space:]]+)?BASE_RPC_URL[[:space:]]*=[[:space:]]*([^[:space:]]+).*$/\2/p' ../.env | tail -n 1)
    BASE_RPC_URL=${BASE_RPC_URL#\"}
    BASE_RPC_URL=${BASE_RPC_URL%\"}
    BASE_RPC_URL=${BASE_RPC_URL#\'}
    BASE_RPC_URL=${BASE_RPC_URL%\'}
    if [ -n "$BASE_RPC_URL" ]; then export BASE_RPC_URL; fi
fi

exec forge test --root . "$@"
