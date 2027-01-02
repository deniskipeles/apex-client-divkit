"""Render a workspace in the dev-server preview and compare it with the Android baseline.

The preview is the browser port of the device renderer (`@apex/pos-ui/android-runtime`), so a
parity question is "does this card draw the same pixels". This module is the cheap half of
`tools/ui_parity`: it drives a headless Chromium at the dev-server's `?bare=1` route — a card at
exactly the viewport size, no playground chrome — and lays the capture beside the committed
Android frame, plus a diff heatmap so a regression is a picture rather than a description.

    python3 -m tools.ui_parity.devserver capture --ws owner-pos        # -> .agent_tmp/ui_parity/devserver
    python3 -m tools.ui_parity.devserver sweep                        # every bundled workspace
    python3 -m tools.ui_parity.devserver compare --label 04-hub-owner --ws owner-pos

A card is drawn at `411x815` CSS px (the Pixel-6 frames in `baseline/android` are 1080x2400 at
2.625x, with a 126 px status bar and the system navigation bar at the bottom), so the capture and
the baseline crop line up without scaling either one.
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import sys
import urllib.request
from pathlib import Path

from PIL import Image, ImageChops

REPO = Path(__file__).resolve().parents[2]
BASELINE = Path(__file__).resolve().parent / "baseline" / "android"
OUT = Path(os.environ.get("APEX_PARITY_OUT", REPO / ".agent_tmp" / "ui_parity" / "devserver"))

# A Pixel-6 frame: 1080x2400 at 2.625x, card between the status bar and the system nav bar.
FRAME = (1080, 2400)
DPR = 2.625
CARD_CROP = (0, 126, 1080, 2266)
VIEWPORT = (round(CARD_CROP[2] / DPR), round((CARD_CROP[3] - CARD_CROP[1]) / DPR))

# The scenario labels the Android side writes; the dev-server slug it corresponds to.
WORKSPACES = {
    "02-hub-apex-pos": "acme-pos",
    "04-hub-owner": "owner-pos",
    "06-hub-customer": "customer-pos",
    "08-hub-motorbike": "motorbike",
    "10-hub-client1": "client-1-pos",
    "12-hub-chama": "chama-ledger",
    "14-hub-kinyozi": "kinyozi-management",
}


def chromium() -> str:
    for name in (os.environ.get("CHROMIUM"), "chromium", "chromium-browser", "google-chrome"):
        if name and shutil.which(name):
            return name
    raise SystemExit("no chromium on PATH (set CHROMIUM=/path/to/chromium)")


def wait_for_server(base: str, timeout: float = 30.0) -> None:
    deadline = __import__("time").monotonic() + timeout
    while __import__("time").monotonic() < deadline:
        try:
            with urllib.request.urlopen(f"{base}/api/health", timeout=2) as response:
                if response.status == 200:
                    return
        except Exception:
            __import__("time").sleep(0.5)
    raise SystemExit(f"the dev-server did not answer at {base} (run `pnpm dev:dev-server`)")


def capture(slug: str, out: Path, base: str, budget_ms: int = 25000, card: str | None = None) -> Path:
    out.parent.mkdir(parents=True, exist_ok=True)
    # A failed page load writes nothing, so a leftover file from an earlier run would be compared
    # as if it were this run's frame.
    out.unlink(missing_ok=True)
    # `card=` opens a tool card directly, which is where most modals live.
    url = f"{base}/#/workspace?ws={slug}" + (f"&card={card}" if card else "") + "&bare=1"
    command = [
        chromium(),
        "--headless=new",
        "--disable-gpu",
        "--no-sandbox",
        "--hide-scrollbars",
        f"--window-size={VIEWPORT[0]},{VIEWPORT[1]}",
        f"--force-device-scale-factor={DPR}",
        f"--virtual-time-budget={budget_ms}",
        f"--screenshot={out}",
        url,
    ]
    finished = subprocess.run(command, capture_output=True, text=True)
    if not out.exists():
        raise SystemExit(
            f"chromium wrote no screenshot for {slug}: {finished.stderr.strip()[-400:]}"
        )
    return out


def android_card(label: str) -> Image.Image:
    frame = Image.open(BASELINE / f"{label}.png").convert("RGB")
    return frame.crop(CARD_CROP)


def compare(label: str, capture_path: Path, out_dir: Path) -> dict:
    """Write `side-<label>.png` and `diff-<label>.png`, and score the two frames."""
    render = Image.open(capture_path).convert("RGB")
    reference = android_card(label).resize(render.size, Image.LANCZOS)
    width, height = render.size

    side = Image.new("RGB", (width * 2 + 20, height), (24, 24, 27))
    side.paste(reference, (0, 0))
    side.paste(render, (width + 20, 0))
    out_dir.mkdir(parents=True, exist_ok=True)
    side.save(out_dir / f"side-{label}.png")

    difference = ImageChops.difference(reference, render).convert("L")
    difference.point(lambda value: min(255, value * 3)).save(out_dir / f"diff-{label}.png")

    # A coarse score: the share of pixels that moved by more than a JPEG-ish tolerance.
    hist = difference.histogram()
    moved = sum(hist[24:])
    total = difference.width * difference.height
    return {"label": label, "moved": moved, "total": total, "score": round(100.0 * moved / total, 2)}


def sweep(base: str, out_dir: Path, only: list[str] | None = None) -> list[dict]:
    wait_for_server(base)
    results = []
    for label, slug in WORKSPACES.items():
        if only and label not in only and slug not in only:
            continue
        shot = capture(slug, out_dir / f"devserver-{label}.png", base)
        results.append(compare(label, shot, out_dir))
    (out_dir / "report.json").write_text(json.dumps(results, indent=2) + "\n")
    return results


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="tools.ui_parity.devserver")
    parser.add_argument("command", choices=["capture", "compare", "sweep"])
    parser.add_argument("--ws", help="dev-server slug (capture)")
    parser.add_argument("--card", help="tool card id to open instead of the hub (capture)")
    parser.add_argument("--label", help="baseline label, e.g. 04-hub-owner (compare)")
    parser.add_argument("--out", type=Path, default=OUT)
    parser.add_argument("--base", default=os.environ.get("APEX_DEVSERVER", "http://127.0.0.1:3000"))
    parser.add_argument("--only", nargs="*", help="sweep only these labels or slugs")
    args = parser.parse_args(argv)

    if args.command == "capture":
        if not args.ws:
            parser.error("capture needs --ws")
        wait_for_server(args.base)
        print(capture(args.ws, args.out / f"devserver-{args.ws}.png", args.base, card=args.card))
        return 0

    if args.command == "compare":
        if not args.label:
            parser.error("compare needs --label")
        slug = args.ws or WORKSPACES.get(args.label)
        shot = args.out / f"devserver-{args.label}.png"
        if not shot.exists() and slug:
            wait_for_server(args.base)
            shot = capture(slug, shot, args.base, card=args.card)
        result = compare(args.label, shot, args.out)
        print(json.dumps(result))
        return 0

    for result in sweep(args.base, args.out, args.only):
        print(f"{result['label']:18s} {result['score']:6.2f}%  moved px")
    print(f"report: {args.out / 'report.json'}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
