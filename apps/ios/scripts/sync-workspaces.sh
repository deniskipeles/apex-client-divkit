#!/usr/bin/env bash
# Copies the dev-channel workspace bundles into the app resources.
#
# The dev-server is the single source of truth (`apps/dev-server/workspaces/**` ->
# `client/public/workspaces/**`), so a card edit is a re-run of this script plus a rebuild —
# never a hand-edited copy. Only bundles whose `channels` include `dev` are packaged; the prod
# channel ships the sealed `workspace.bin` containers instead.
#
#   scripts/sync-workspaces.sh            # copy the built bundles
#   scripts/sync-workspaces.sh --build    # regenerate the bundles first (needs pnpm)
set -euo pipefail

repo_root="$(cd "$(dirname "$0")/../../.." && pwd)"
src="$repo_root/apps/dev-server/client/public/workspaces"
dst="$repo_root/apps/ios/Workspaces"

if [[ "${1:-}" == "--build" ]]; then
  (cd "$repo_root" && pnpm workspaces:build)
fi

if [[ ! -f "$src/index.json" ]]; then
  echo "error: no built bundles at $src (run 'pnpm workspaces:build')" >&2
  exit 1
fi

rm -rf "$dst"
mkdir -p "$dst"

python3 - "$src" "$dst" <<'PY'
import json, pathlib, shutil, sys

src, dst = pathlib.Path(sys.argv[1]), pathlib.Path(sys.argv[2])
index = json.loads((src / "index.json").read_text())
slugs = []
for entry in index.get("workspaces", []):
    channels = entry.get("channels") or ["dev", "prod"]
    if "dev" not in channels:
        continue
    slug = entry["slug"]
    folder = src / slug
    if not (folder / "workspace.json").exists():
        print(f"skip {slug}: no workspace.json", file=sys.stderr)
        continue
    shutil.copytree(folder, dst / slug)
    slugs.append(slug)

(dst / "workspaces.json").write_text(json.dumps({"workspaces": slugs}, indent=2) + "\n")
print(f"packaged {len(slugs)} dev workspace(s): {', '.join(slugs)}")
PY
