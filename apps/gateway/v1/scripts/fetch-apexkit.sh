#!/usr/bin/env bash
# Downloads the prebuilt ApexKit server binary (the BaaS the gateway stores data in).
# Nothing is compiled here: the GitHub release ships one archive per target.
#
#   bash apps/gateway/v1/scripts/fetch-apexkit.sh [--small] [--force]
#
# Override the release with APEXKIT_VERSION=v0.1.0-beta.3. `--version` reports the crate
# version, not the tag, so the tag is stamped next to the binary and a bump re-downloads.
set -euo pipefail

VERSION="${APEXKIT_VERSION:-v0.1.0-beta.3}"
BASE="https://github.com/deniskipeles/apexkit/releases/download/${VERSION}"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../../.." && pwd)"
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
    # The glibc build tracks the newest distro (beta.3 wants GLIBC_2.43), so musl is the default:
    # it is static and runs on any glibc host. APEXKIT_LIBC=gnu opts into the dynamic build.
    libc="${APEXKIT_LIBC:-musl}"
    target="${arch}-unknown-linux-${libc}"
    ;;
  Darwin)
    target="${arch}-apple-darwin"
    ;;
  *) echo "unsupported OS: $os (run ApexKit on Linux/macOS, or from the Windows release zip)" >&2; exit 1 ;;
esac

# Release asset naming, as listed in the ApexKit README.
archive="apexkit-${target}-${FLAVOUR}.tar.gz"

mkdir -p "$DEST"
stamp="$DEST/.release"
wanted="${VERSION} ${FLAVOUR}"
if [[ -x "$DEST/apexkit" && -z "$FORCE" && "$(cat "$stamp" 2>/dev/null)" == "$wanted" ]]; then
  echo "apexkit ${VERSION} (${FLAVOUR}) already present: $DEST/apexkit (use --force to re-download)"
  "$DEST/apexkit" --version || true
  exit 0
fi

echo "downloading ${VERSION}/${archive}"
curl -fL --retry 3 -o "$DEST/$archive" "$BASE/$archive"
curl -fsSL --retry 3 -o "$DEST/checksums.txt" "$BASE/checksums.txt"

expected="$(awk -v name="$archive" '$2 == name || $2 == "*" name { print $1 }' "$DEST/checksums.txt" | head -1)"
if [[ -z "$expected" ]]; then
  echo "$archive is not listed in ${VERSION}/checksums.txt" >&2
  exit 1
fi
actual="$(sha256sum "$DEST/$archive" | awk '{ print $1 }')"
if [[ "$expected" != "$actual" ]]; then
  echo "checksum mismatch for $archive (expected $expected, got $actual)" >&2
  exit 1
fi
echo "checksum ok"

tar -xzf "$DEST/$archive" -C "$DEST"
chmod +x "$DEST/apexkit"
rm -f "$DEST/$archive"

if ! "$DEST/apexkit" --version >/dev/null 2>&1; then
  echo "the ${target} build does not run on this host:" >&2
  "$DEST/apexkit" --version 2>&1 | head -3 >&2
  echo "retry with APEXKIT_LIBC=musl (static) or a different APEXKIT_VERSION" >&2
  exit 1
fi

printf '%s\n' "$wanted" > "$stamp"
echo "ready: $DEST/apexkit (${VERSION}, ${FLAVOUR}, ${target})"
"$DEST/apexkit" --version
