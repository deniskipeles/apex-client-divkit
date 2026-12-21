#!/usr/bin/env bash
# Runs the prebuilt ApexKit server on :8090 with the gateway's data directory.
#   bash apps/gateway/v1/scripts/apexkit-dev.sh
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../../.." && pwd)"
APEXKIT="${APEXKIT_DIR:-$ROOT/artifacts/apexkit}/apexkit"
PORT="${APEXKIT_PORT:-8090}"
DATA="${APEXKIT_STORAGE:-$ROOT/apps/gateway/.data/apexkit}"

if [[ ! -x "$APEXKIT" ]]; then
  echo "apexkit binary missing; run: pnpm -C apps/gateway apexkit:fetch" >&2
  exit 1
fi

mkdir -p "$DATA"
echo "apexkit on :${PORT} (data: $DATA)"
cd "$DATA"
exec "$APEXKIT" --port "$PORT"
