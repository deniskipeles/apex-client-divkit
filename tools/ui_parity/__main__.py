"""UI parity harness: one scenario set, two platforms, a side-by-side gallery.

    python3 -m tools.ui_parity --help
"""

from __future__ import annotations

import argparse
import os
import sys
from pathlib import Path

USAGE = """ui_parity — capture the same screens on iOS and Android and compare them

  preview   Serve the side-by-side gallery (WebP) from a dump directory
  fetch     Download the newest parity artifacts from GitHub Actions
  remote    Find, stop or restart the live-device runs (the tunnels `/live` proxies)
  scenarios List the shared scenario files both platforms run
"""


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="ui_parity", usage=USAGE)
    sub = parser.add_subparsers(dest="command")

    preview = sub.add_parser("preview", help="serve the comparison gallery")
    preview.add_argument("--host", default="0.0.0.0")
    preview.add_argument("--port", type=int, default=12000)
    preview.add_argument("--dump", default=".agent_tmp/ui_parity")
    preview.add_argument("--refresh", action="store_true")
    preview.add_argument(
        "--platform",
        choices=("android", "ios"),
        default="android",
        help="which device /live drives: an Android device over adb, or an iOS simulator over the portal",
    )
    preview.add_argument(
        "--portal-url",
        default=os.environ.get("APEX_IOS_PORTAL_URL", "http://127.0.0.1:6643"),
        help="droidrun/ios-portal base URL for --platform ios",
    )
    preview.add_argument(
        "--remote",
        action="store_true",
        help="/live proxies both GitHub Actions runners' tunnels instead of a local device",
    )
    preview.add_argument("--remote-minutes", type=int, default=None)
    preview.add_argument(
        "--remote-ref",
        default=None,
        help="branch whose live runs to follow and dispatch (default: the default branch)",
    )

    remote = sub.add_parser("remote", help="find, stop or restart the live-device runs")
    remote.add_argument("action", choices=("status", "stop", "restart"))
    remote.add_argument("--side", default="all", choices=("all", "ios", "android"))
    remote.add_argument("--minutes", type=int, default=None)
    remote.add_argument("--ref", default=None, help="branch whose live runs to follow / dispatch")
    remote.add_argument("--json", action="store_true")

    fetch = sub.add_parser("fetch", help="download the newest artifacts")
    fetch.add_argument("--branch", default="main")
    fetch.add_argument("--run", type=int, default=None)
    fetch.add_argument("--dump", default=".agent_tmp/ui_parity")

    sub.add_parser("scenarios", help="list the shared scenarios")

    args = parser.parse_args(argv)
    root = Path(__file__).resolve().parents[2]

    if args.command == "scenarios" or args.command is None:
        for path in sorted((root / "tools/ui_parity/scenarios").glob("*.json")):
            print(path.relative_to(root))
        return 0

    if args.command == "remote":
        from . import remote as remote_mod

        forwarded = [args.action, "--side", args.side]
        if args.ref:
            forwarded += ["--ref", args.ref]
        if args.minutes:
            forwarded += ["--minutes", str(args.minutes)]
        if args.json:
            forwarded.append("--json")
        return remote_mod.main(forwarded)

    if args.command == "fetch":
        from . import fetch as fetch_mod

        meta = fetch_mod.fetch(branch=args.branch or None, run_id=args.run, dump=Path(args.dump))
        print(f"ios={bool(meta['sides'].get('ios'))} android={bool(meta['sides'].get('android'))}")
        return 0 if meta["sides"] else 1

    if args.command == "preview":
        from . import preview as preview_mod

        return preview_mod.main([
            "--host", args.host,
            "--port", str(args.port),
            "--dump", args.dump,
            "--platform", args.platform,
            "--portal-url", args.portal_url,
            *(["--remote"] if args.remote else []),
            *(["--remote-minutes", str(args.remote_minutes)] if args.remote_minutes else []),
            *(["--remote-ref", args.remote_ref] if args.remote_ref else []),
            *(["--refresh"] if args.refresh else []),
        ])

    parser.print_help()
    return 2


if __name__ == "__main__":  # pragma: no cover - CLI
    sys.exit(main())
