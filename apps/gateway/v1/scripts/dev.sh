#!/usr/bin/env bash
# The whole loop: ApexKit on :8090, the gateway script deployed, and the dashboard on :3100.
#   bash apps/gateway/v1/scripts/dev.sh
#
# ApexKit's first-run admin is admin@apexkit.io / password (see its README); set
# APEXKIT_EMAIL/APEXKIT_PASSWORD or APEXKIT_TOKEN for a deployment that has been provisioned.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../../.." && pwd)"
PORT="${APEXKIT_PORT:-8090}"
BASE="http://127.0.0.1:${PORT}"

mkdir -p "$ROOT/apps/gateway/.data"
bash "$ROOT/apps/gateway/v1/scripts/apexkit-dev.sh" > "$ROOT/apps/gateway/.data/apexkit.dev.log" 2>&1 &
APEXKIT_PID=$!
trap 'kill "$APEXKIT_PID" 2>/dev/null || true' EXIT

for _ in $(seq 1 60); do
  sleep 0.5
  if curl -fsS "$BASE/api/v1/collections" -H 'authorization: Bearer probe' -o /dev/null 2>/dev/null; then break; fi
  if curl -s -o /dev/null "$BASE/_dashboard"; then break; fi
done

export APEXKIT_URL="$BASE"
pnpm -C "$ROOT/apps/gateway" edge:build
node "$ROOT/apps/gateway/v1/scripts/deploy.mjs"

echo
echo "gateway script deployed; dashboard API base is $BASE/api/v1/run/gateway"
echo "handset GATEWAY_URL: $BASE/api/v1/run/gateway/api/workspaces"
exec pnpm -C "$ROOT/apps/gateway" dev:client
