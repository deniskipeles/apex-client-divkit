#!/usr/bin/env bash
# Local stack: the prebuilt ApexKit server on :8090 and the gateway on :3100.
#   bash apps/gateway/scripts/dev.sh
# ApexKit's admin login defaults to admin@apexkit.io / password (see the ApexKit README).
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
APEXKIT="${APEXKIT_DIR:-$ROOT/artifacts/apexkit}/apexkit"
PORT="${APEXKIT_PORT:-8090}"
DATA="${APEXKIT_STORAGE:-$ROOT/apps/gateway/.data/apexkit}"

if [[ ! -x "$APEXKIT" ]]; then
  echo "apexkit binary missing; run: pnpm -C apps/gateway apexkit:fetch" >&2
  exit 1
fi

if ! curl -fsS "http://127.0.0.1:${PORT}/api/v1/auth/me" -o /dev/null -H 'authorization: Bearer probe' 2>/dev/null; then
  mkdir -p "$DATA"
  echo "starting apexkit on :${PORT} (data: $DATA)"
  (cd "$DATA" && "$APEXKIT" --port "$PORT" > "$DATA/apexkit.log" 2>&1 &)
  for _ in $(seq 1 40); do
    sleep 0.5
    if curl -s -o /dev/null "http://127.0.0.1:${PORT}/_dashboard"; then break; fi
  done
else
  echo "apexkit already listening on :${PORT}"
fi

export APEXKIT_URL="${APEXKIT_URL:-http://127.0.0.1:${PORT}}"
export PORT="${GATEWAY_PORT:-3100}"
exec pnpm -C "$ROOT/apps/gateway" dev
