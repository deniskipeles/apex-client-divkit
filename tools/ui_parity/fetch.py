"""Pull the iOS and Android parity frames out of GitHub Actions.

Both UI workflows run the same `tools/ui_parity/scenarios/*.json` files and upload every
labelled frame, so a comparison is: download the newest artifact of each, flatten
`**/parity/**/<label>.png` into `dump/ios/<label>.png` and `dump/android/<label>.png`, and let
the preview server pair them by name.

    python3 -m tools.ui_parity.fetch            # newest successful run of each workflow
    python3 -m tools.ui_parity.fetch --run 1234 # one specific run (both jobs)

Standard library only: the preview runs in a sandbox with `gh` installed and nothing else.
"""

from __future__ import annotations

import argparse
import json
import shutil
import subprocess
import sys
import tempfile
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Iterable, Optional

SIDES = ("ios", "android")
WORKFLOWS = {
    "ios": "ios-ui-debug.yml",
    "android": "android-ui-debug.yml",
}
DEFAULT_DUMP = Path(".agent_tmp/ui_parity")
BASELINE = Path(__file__).resolve().parent / "baseline" / "android"


@dataclass
class Fetched:
    side: str
    run_id: int
    artifact: str
    head_sha: str = ""
    conclusion: str = ""
    created: str = ""
    frames: list[str] = field(default_factory=list)


def _log(message: str) -> None:
    print(f"[ui-parity] {message}", flush=True)


def run_gh(*args: str, check: bool = True, timeout: Optional[float] = None) -> str:
    proc = subprocess.run(["gh", *args], capture_output=True, text=True, timeout=timeout)
    if check and proc.returncode != 0:
        raise RuntimeError(
            f"gh {' '.join(args)} failed ({proc.returncode}): {proc.stderr.strip() or proc.stdout.strip()}"
        )
    return proc.stdout


def latest_run(workflow: str, branch: Optional[str], run_id: Optional[int]) -> dict:
    if run_id is not None:
        payload = json.loads(run_gh("api", f"repos/{{owner}}/{{repo}}/actions/runs/{run_id}"))
        return {
            "databaseId": payload["id"],
            "headSha": payload.get("head_sha", ""),
            "conclusion": payload.get("conclusion") or "",
            "status": payload.get("status") or "",
            "createdAt": payload.get("created_at") or "",
        }
    args = ["run", "list", "--workflow", workflow, "--limit", "30", "--json",
            "databaseId,headSha,conclusion,status,createdAt,workflowName"]
    if branch:
        args += ["--branch", branch]
    runs = json.loads(run_gh(*args))
    if not runs:
        raise RuntimeError(f"no runs for {workflow} on {branch or 'any branch'}")
    for run in runs:
        if run.get("conclusion") == "success":
            return run
    _log(f"no successful {workflow} run; using the newest one ({runs[0].get('conclusion') or runs[0].get('status')})")
    return runs[0]


def artifacts_for(run_id: int) -> list[dict]:
    payload = json.loads(run_gh("api", f"repos/{{owner}}/{{repo}}/actions/runs/{run_id}/artifacts"))
    return payload.get("artifacts", [])


def pick_artifact(artifacts: list[dict], side: str) -> dict:
    matching = [a for a in artifacts if side in (a.get("name") or "")]
    if not matching:
        names = ", ".join(a.get("name", "?") for a in artifacts) or "none"
        raise RuntimeError(f"run has no {side} artifact (found: {names})")
    matching.sort(key=lambda a: a.get("created_at") or "", reverse=True)
    return matching[0]


def download_artifact(artifact: dict, run_id: int, target: Path) -> Path:
    if target.exists():
        shutil.rmtree(target)
    target.mkdir(parents=True, exist_ok=True)
    run_gh("run", "download", str(run_id), "-n", artifact["name"], "-D", str(target))
    return target


def labelled_frames(root: Path) -> dict[str, Path]:
    """Every `<label>.png` under a `parity/` directory, keyed by its file name."""
    frames: dict[str, Path] = {}
    for path in sorted(root.rglob("*.png")):
        if "parity" not in path.parts:
            continue
        if path.name.startswith("step_") or path.name.startswith("failure_"):
            continue
        frames.setdefault(path.name, path)
    return frames


def copy_frames(frames: dict[str, Path], target: Path) -> list[str]:
    target.mkdir(parents=True, exist_ok=True)
    for stale in target.glob("*.png"):
        stale.unlink()
    for name, source in frames.items():
        shutil.copyfile(source, target / name)
    return sorted(frames)


def baseline_frames(dump: Path) -> list[str]:
    """The committed Android reference: one PNG per label, captured once.

    Android and iOS render the same cards, so a baseline captured once keeps the iOS loop cheap:
    it compares against frames it already has instead of rebuilding an APK and booting an
    emulator for every iOS push. `--capture-android` refreshes it.
    """
    if not BASELINE.is_dir():
        return []
    target = dump / "android"
    target.mkdir(parents=True, exist_ok=True)
    names = []
    for source in sorted(BASELINE.glob("*.png")):
        shutil.copyfile(source, target / source.name)
        names.append(source.name)
    return names


def save_baseline(dump: Path) -> list[str]:
    """Copy the fetched Android frames into the committed baseline."""
    source = dump / "android"
    frames = sorted(source.glob("*.png")) if source.is_dir() else []
    if not frames:
        raise RuntimeError(f"no Android frames in {source} to save as the baseline")
    BASELINE.mkdir(parents=True, exist_ok=True)
    for stale in BASELINE.glob("*.png"):
        stale.unlink()
    for frame in frames:
        shutil.copyfile(frame, BASELINE / frame.name)
    (BASELINE / "README.md").write_text(
        "\n".join(
            [
                "# Parity frames",
                "",
                "`android/` is the reference: one PNG per parity label, captured from",
                "`android-ui-debug.yml` and committed so the iOS loop compares against a fixed",
                "reference instead of rebuilding an APK every push.",
                "",
                "Refresh with `python3 -m tools.ui_parity.fetch --capture-android --save-baseline`.",
                "",
                "`ios/` is the last `ios-ui-debug.yml` capture of the same labels, committed so",
                "`python3 -m tools.ui_parity.preview --baseline` renders both sides on a fresh clone.",
                "It is a snapshot, not a reference: a new iOS run replaces it.",
                "",
                "| frame | scenario |",
                "| --- | --- |",
                *[f"| `{frame.name}` | `{frame.stem.split('-', 1)[1]}` |" for frame in frames],
                "",
            ]
        ),
        encoding="utf-8",
    )
    return [frame.name for frame in frames]


def fetch_side(side: str, *, branch: Optional[str], run_id: Optional[int], dump: Path) -> Fetched:
    workflow = WORKFLOWS[side]
    run = latest_run(workflow, branch, run_id)
    number = int(run["databaseId"])
    artifacts = artifacts_for(number)
    artifact = pick_artifact(artifacts, side)
    with tempfile.TemporaryDirectory() as tmp:
        root = download_artifact(artifact, number, Path(tmp) / "artifact")
        frames = labelled_frames(root)
        if not frames:
            raise RuntimeError(f"{side} artifact {artifact['name']} carries no parity frames")
        names = copy_frames(frames, dump / side)
    return Fetched(
        side=side,
        run_id=number,
        artifact=artifact["name"],
        head_sha=run.get("headSha", ""),
        conclusion=run.get("conclusion", ""),
        created=run.get("createdAt", ""),
        frames=names,
    )


def fetch(
    *,
    branch: Optional[str] = None,
    run_id: Optional[int] = None,
    dump: Path = DEFAULT_DUMP,
    only: Optional[str] = None,
    use_baseline: bool = True,
) -> dict:
    dump.mkdir(parents=True, exist_ok=True)
    sides: dict[str, dict] = {}
    errors: dict[str, str] = {}
    # The baseline is local, so it is always in the dump: `--only ios` must still pair.
    baseline = baseline_frames(dump) if use_baseline else []
    if baseline:
        sides["android"] = {"side": "android", "source": "baseline", "frames": baseline}
        _log(f"android: {len(baseline)} frames from the committed baseline")
    for side in SIDES:
        if only and side != only:
            continue
        # The committed baseline is the default Android reference; `--capture-android` downloads
        # the run's own frames instead, which is the only way a new scenario's frames arrive.
        if side == "android" and use_baseline:
            continue
        try:
            result = fetch_side(side, branch=branch, run_id=run_id, dump=dump)
            sides[side] = result.__dict__
            _log(f"{side}: {len(result.frames)} frames from {result.artifact} (run {result.run_id})")
        except Exception as exc:  # noqa: BLE001 - one side failing still shows the other
            errors[side] = str(exc)
            _log(f"{side}: {exc}")
    meta = {
        "fetchedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "branch": branch or "",
        "sides": sides,
        "errors": errors,
    }
    (dump / "meta.json").write_text(json.dumps(meta, indent=2), encoding="utf-8")
    return meta


def main(argv: Optional[Iterable[str]] = None) -> int:
    parser = argparse.ArgumentParser(prog="ui_parity.fetch", description=__doc__)
    parser.add_argument("--branch", default="main", help="branch to read (blank = any)")
    parser.add_argument("--run", type=int, default=None, help="a specific workflow run id")
    parser.add_argument("--dump", default=str(DEFAULT_DUMP), help="where the frames land")
    parser.add_argument(
        "--only",
        choices=SIDES,
        default=None,
        help="fetch one side only (the other side keeps whatever is in the dump)",
    )
    parser.add_argument(
        "--capture-android",
        action="store_true",
        help="download the newest Android artifact instead of using the committed baseline",
    )
    parser.add_argument(
        "--save-baseline",
        action="store_true",
        help="copy the fetched Android frames into tools/ui_parity/baseline/android",
    )
    args = parser.parse_args(list(argv) if argv is not None else None)
    dump = Path(args.dump)
    meta = fetch(
        branch=args.branch or None,
        run_id=args.run,
        dump=dump,
        only=args.only,
        # Saving a baseline means copying real Android frames, never the previous baseline.
        use_baseline=not (args.capture_android or args.save_baseline),
    )
    if args.save_baseline:
        saved = save_baseline(dump)
        meta["baseline"] = saved
        _log(f"baseline saved: {len(saved)} frames")
    print(json.dumps(meta, indent=2))
    return 0 if meta["sides"] else 1


if __name__ == "__main__":  # pragma: no cover - CLI
    sys.exit(main())
