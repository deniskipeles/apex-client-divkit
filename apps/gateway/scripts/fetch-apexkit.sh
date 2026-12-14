#!/usr/bin/env bash
# Downloads the prebuilt ApexKit server binary (the BaaS the gateway stores data in).
# Nothing is compiled here: the release artefacts are the official HuggingFace builds
# listed in the ApexKit README.
#
#   bash apps/gateway/scripts/fetch-apexkit.sh [--small] [--force]
#
# Override the release with APEXKIT_VERSION=v0.1.0-beta.1.
set -euo pipefail

VERSION="${APEXKIT_VERSION:-v0.1.0-beta.1}"
BASE="https://huggingface.co/datasets/kipeles/apexkit-releases/resolve/main/${VERSION}"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
DEST="${APEXKIT_DIR:-$ROOT/artifacts/apexkit}"
FLAVOUR="perf"
FORCE=""

for arg in "$@"; do
  case "$arg" in
    --small) FLAVOUR="small" ;;
    --force) FORCE="1" ;;
    *) echo "unknown argument: $arg" >&2; exit 2 ;;
  esac
done

os="$(uname -s)"
arch="$(uname -m)"
case "$arch" in
  x86_64|amd64) arch="x86_64" ;;
  aarch64|arm64) arch="aarch64" ;;
  *) echo "unsupported architecture: $arch" >&2; exit 1 ;;
esac

case "$os" in
  Linux)
    # Only x86_64 ships a glibc build; the aarch64 musl binary is static and runs on both.
    if [[ "$arch" == "aarch64" ]]; then
      libc="musl"
    elif ldd --version 2>&1 | grep -qi musl; then
      libc="musl"
    else
      libc="gnu"
    fi
    target="${arch}-unknown-linux-${libc}"
    ;;
  Darwin)
    target="${arch}-apple-darwin"
    ;;
  *) echo "unsupported OS: $os (use the Docker image or fetch on Linux/macOS)" >&2; exit 1 ;;
esac

# Release asset naming, as listed in the ApexKit README.
archive="apexkit-${target}-${FLAVOUR}.tar.gz"

mkdir -p "$DEST"
if [[ -x "$DEST/apexkit" && -z "$FORCE" ]]; then
  echo "apexkit already present: $DEST/apexkit (use --force to re-download)"
  "$DEST/apexkit" --version || true
  exit 0
fi

echo "downloading ${VERSION}/${archive}"
curl -fL --retry 3 -o "$DEST/$archive" "$BASE/$archive"
curl -fsSL -o "$DEST/checksums.txt" "$BASE/checksums.txt" || true

if [[ -s "$DEST/checksums.txt" ]]; then
  expected="$(awk -v name="$archive" '$2 == name || $2 == "*" name { print $1 }' "$DEST/checksums.txt" | head -1)"
  if [[ -n "$expected" ]]; then
    actual="$(sha256sum "$DEST/$archive" | awk '{ print $1 }')"
    if [[ "$expected" != "$actual" ]]; then
      echo "checksum mismatch for $archive (expected $expected, got $actual)" >&2
      exit 1
    fi
    echo "checksum ok"
  else
    echo "warning: $archive not listed in checksums.txt" >&2
  fi
fi

tar -xzf "$DEST/$archive" -C "$DEST"
chmod +x "$DEST/apexkit"
rm -f "$DEST/$archive"
echo "ready: $DEST/apexkit"
"$DEST/apexkit" --version || true
