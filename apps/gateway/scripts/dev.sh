#!/usr/bin/env bash
# Preview the dashboard against a live gateway: ApexKit on :8090, a deployed script, Vite on :3100.
#
#   bash apps/gateway/scripts/dev.sh                    # v2 (default)
#   GATEWAY_GENERATION=v1 bash apps/gateway/scripts/dev.sh
#   APEXKIT_PORT=8095 bash apps/gateway/scripts/dev.sh   # a different ApexKit port
#
# Vite serves `apps/gateway/client/` with HMR and forwards `/api` to ApexKit, so the dashboard
# talks to the real function instead of a mock. Editing a component reloads; editing `gateway.ts`
# needs a redeploy (rerun this script, or `pnpm -C apps/gateway v2:deploy`).
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
GATEWAY="$ROOT/apps/gateway"
PORT="${APEXKIT_PORT:-8090}"
BASE="http://127.0.0.1:${PORT}"
GENERATION="${GATEWAY_GENERATION:-v2}"

mkdir -p "$GATEWAY/.data"
bash "$GATEWAY/v1/scripts/apexkit-dev.sh" > "$GATEWAY/.data/apexkit.dev.log" 2>&1 &
APEXKIT_PID=$!
trap 'kill "$APEXKIT_PID" 2>/dev/null || true' EXIT

for _ in $(seq 1 60); do
  sleep 0.5
  if curl -s -o /dev/null "$BASE/"; then break; fi
done

export APEXKIT_URL="$BASE"
case "$GENERATION" in
  v1) node "$GATEWAY/v1/scripts/build-edge.mjs" && node "$GATEWAY/v1/scripts/deploy.mjs" ;;
  v2) node "$GATEWAY/v2/deploy.mjs" ;;
  *) echo "GATEWAY_GENERATION must be v1 or v2 (got '$GENERATION')" >&2; exit 1 ;;
esac

echo
echo "dashboard   : http://127.0.0.1:3100/   (${GENERATION}, HMR; Vite moves to the next free port)"
echo "gateway API : $BASE/api/v1/run/gateway"
echo "handset URL : $BASE/api/v1/run/gateway/api/workspaces"
echo

VITE="$GATEWAY/node_modules/.bin/vite"
if [[ -x "$VITE" ]]; then
  exec "$VITE" --config "$GATEWAY/vite.config.ts"
fi
exec npx --yes vite --config "$GATEWAY/vite.config.ts"
