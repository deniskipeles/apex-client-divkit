"""Text-only UI debugging harness for the iOS app, mirroring `tools.android_ui_debug`.

A simulator has no UIAutomator, so the accessibility tree is read from inside an XCUITest
(`apps/ios/UITests/ScenarioRunner.swift`). This CLI owns everything around it: booting the
simulator, building and installing the app, running the scenario, and turning the recorded
snapshots into a report with the failing step's visible tree.

    python3 -m tools.ios_ui_debug list
    python3 -m tools.ios_ui_debug run tools/ios_ui_debug/scenarios/smoke.json \\
        --app apps/ios/build/Build/Products/Debug-iphonesimulator/ApexClient.app
    python3 -m tools.ios_ui_debug session --base "$SCREENSHOT_BASE" --session run-123
    python3 -m tools.ios_ui_debug upload build/ios-ui-artifacts --base "$SCREENSHOT_BASE" --session run-123

    # the drive: permanent public image URLs, no session to create
    python3 -m tools.ios_ui_debug drive ping --url "$APEX_DRIVE_URL"
    python3 -m tools.ios_ui_debug drive upload build/ios-ui-artifacts \
        --url "$APEX_DRIVE_URL" --ledger build/shots.json
    python3 -m tools.ios_ui_debug drive summary --ledger build/shots.json
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import time
from pathlib import Path
from typing import Optional

from . import scenario as scenarios
from . import drive, screenshots, simctl, xcode
from .scenario import ScenarioError

REPO_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_PROJECT = REPO_ROOT / "apps" / "ios" / "ApexClient.xcodeproj"
DEFAULT_SCENARIO_DIR = Path(__file__).resolve().parent / "scenarios"


def _log(message: str) -> None:
    print(f"[ios-ui] {message}", flush=True)


def command_list(_: argparse.Namespace) -> int:
    simctl.require_tools()
    for device in simctl.list_devices():
        state = "booted" if device.booted else device.state.lower()
        print(f"{device.udid}  {device.name}  ({state})")
    return 0


def command_scenarios(_: argparse.Namespace) -> int:
    for path in sorted(DEFAULT_SCENARIO_DIR.glob("*.json")):
        scenario = scenarios.load(path)
        print(f"{path.name}: {scenario['name']} ({len(scenario['steps'])} steps)")
    return 0


def command_session(args: argparse.Namespace) -> int:
    """Create (or reuse) the run's gallery and print its URLs as JSON."""
    identifier = args.session or screenshots.session_id(args.run_id or str(int(time.time())))
    document = screenshots.create_session(args.base, identifier)
    if not document:
        return 1
    print(json.dumps(document))
    return 0


def command_upload(args: argparse.Namespace) -> int:
    """Bulk-upload images (or a directory tree of them) into one session."""
    document = screenshots.create_session(args.base, args.session)
    if not document:
        return 1
    uploader = screenshots.Uploader(document["upload_url"], document.get("view_url"))
    count = screenshots.upload_paths(uploader, [Path(path) for path in args.paths])
    _log(f"uploaded {count} image(s) to {document.get('view_url')}")
    return 0 if count or not uploader.failed else 1


def _drive_client(args: argparse.Namespace) -> Optional[drive.DriveClient]:
    """A client for the drive named on the command line, or `None` when it is not configured."""
    token = args.drive_token or ""
    if not (args.drive_url and token):
        return None
    client = drive.DriveClient(
        args.drive_url, token, ledger=Path(args.ledger) if args.ledger else None
    )
    account = client.me()
    if account is None:
        _log(f"the drive rejected the token for {args.drive_url}; publishing is off")
        return None
    _log(f"publishing to {args.drive_url} as {account.get('email', 'unknown')}")
    return client


def command_drive_ping(args: argparse.Namespace) -> int:
    """Check the drive URL and token without uploading anything."""
    client = drive.DriveClient(args.url, args.token or "")
    if not client.token:
        _log("no token: set APEX_DRIVE_TOKEN")
        return 1
    account = client.me()
    if account is None:
        return 1
    _log(f"ok: {args.url} as {account.get('email')} ({account.get('role')})")
    print(json.dumps(account))
    return 0


def command_drive_upload(args: argparse.Namespace) -> int:
    """Publish images (or a directory tree) into the drive and record them in the ledger."""
    client = drive.DriveClient(args.url, args.token or "", ledger=Path(args.ledger) if args.ledger else None)
    if client.me() is None:
        return 1
    count = drive.publish(client, [Path(path) for path in args.paths], prefix=args.prefix)
    _log(f"published {count} image(s)")
    if client.failed:
        _log(f"failed: {', '.join(sorted(client.failed))}")
    for entry in client.entries:
        print(entry["url"])
    return 0 if count or not client.failed else 1


def command_drive_summary(args: argparse.Namespace) -> int:
    """Render the ledger as the job-summary gallery block."""
    block = drive.markdown(
        drive.load_ledger(Path(args.ledger)),
        thumb=args.thumb,
        drive_url=args.drive_app,
        title=args.title,
    )
    if not block:
        _log("nothing has been published yet")
        return 0
    if args.out:
        Path(args.out).write_text(block)
        _log(f"summary written to {args.out}")
    else:
        print(block, end="")
    return 0


def command_run(args: argparse.Namespace) -> int:
    simctl.require_tools()
    started = time.time()
    scenario_path = Path(args.scenario)
    scenario = scenarios.load(scenario_path)

    device = simctl.resolve_device(name=args.device, udid=args.udid)
    simctl.boot(device)
    _log(f"simulator {device.name} ({device.udid})")

    build_settings = dict(setting.split("=", 1) for setting in args.build_setting or [])
    app_bundle: Optional[Path] = Path(args.app) if args.app else None
    if app_bundle is None:
        _log("no --app given: building the app for the simulator")
        app_bundle = xcode.build_app(
            project=Path(args.project),
            scheme=args.scheme,
            udid=device.udid,
            derived_data=Path(args.derived_data),
            log_path=Path(args.artifacts) / "xcodebuild-build.log",
            build_settings=build_settings,
        )
    bundle_id = scenario.get("app") or "io.apexkit.client.terminal"
    simctl.uninstall(device, bundle_id)
    simctl.install(device, app_bundle)
    _log(f"installed {app_bundle.name}")

    out_dir = Path(args.artifacts) / scenarios.artifact_name(scenario)
    out_dir.mkdir(parents=True, exist_ok=True)
    log_path = out_dir / "xcodebuild-test.log"

    watcher: Optional[screenshots.DirectoryWatcher] = None
    publisher: Optional[object] = None
    if args.upload_url:
        publisher = screenshots.Uploader(args.upload_url, args.upload_view_url)
        _log(f"publishing screenshots to {args.upload_view_url or args.upload_url}")
    else:
        publisher = _drive_client(args)
    if publisher is not None:
        watcher = screenshots.DirectoryWatcher(
            out_dir, publisher, interval=args.upload_interval, prefix=out_dir.name
        )
        watcher.start()

    _log(f"running scenario {scenario['name']}")
    run = xcode.run_ui_scenario(
        project=Path(args.project),
        scheme=args.scheme,
        udid=device.udid,
        scenario=scenario_path,
        out_dir=out_dir,
        derived_data=Path(args.derived_data),
        log_path=log_path,
        build_settings=build_settings,
    )

    if watcher is not None:
        watcher.stop()
    simctl.log_show(device, predicate='process == "ApexClient"', target=out_dir / "app.log")
    labelled = scenarios.export_labels(scenario, out_dir)
    if labelled:
        _log("labelled frames: " + ", ".join(path.name for path in labelled))
    report = scenarios.verify(scenario, out_dir)
    if not run.ok:
        # The runner's own failure first, then whatever xcodebuild said: a test bundle that
        # never started leaves no report, and the compile errors are the only clue.
        summary = xcode.failure_summary(run.log)
        report.failure = f"{report.failure}\n\nxcodebuild:\n{summary}" if report.failure else summary
        report.ok = False
    report_file = scenarios.write_report(report, out_dir)

    if not report.ok:
        simctl.screenshot(device, out_dir / "final-state.png")
        if watcher is not None:
            watcher.sweep()
        _log(f"FAILED after {scenarios.elapsed(started)}: {report.failure or 'see report'}")
        _log(f"artifacts: {out_dir}")
        for step in report.steps:
            _log(f"  step {step.index} {step.action}: {step.status}")
        if args.print_report:
            print(json.dumps(report.as_dict(), indent=2))
        return 1

    _log(f"PASSED in {scenarios.elapsed(started)} ({len(report.steps)} steps)")
    _log(f"report: {report_file}")
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="ios_ui_debug", description=__doc__)
    subparsers = parser.add_subparsers(dest="command", required=True)

    listing = subparsers.add_parser("list", help="list simulators")
    listing.set_defaults(func=command_list)

    catalog = subparsers.add_parser("scenarios", help="list the bundled scenarios")
    catalog.set_defaults(func=command_scenarios)

    run = subparsers.add_parser("run", help="run a scenario against a simulator")
    run.add_argument("scenario", help="path to the scenario JSON")
    run.add_argument("--app", help="path to the built .app (built from source when omitted)")
    run.add_argument("--udid", help="simulator udid")
    run.add_argument("--device", help="simulator name, e.g. 'iPhone 16 Pro'")
    run.add_argument("--project", default=str(DEFAULT_PROJECT), help="Xcode project")
    run.add_argument("--scheme", default="ApexClient", help="Xcode scheme")
    run.add_argument("--derived-data", default=str(REPO_ROOT / "apps" / "ios" / "build"), help="DerivedData")
    run.add_argument("--artifacts", default=str(REPO_ROOT / "build" / "ios-ui-artifacts"), help="artifact root")
    run.add_argument(
        "--build-setting",
        action="append",
        metavar="KEY=VALUE",
        help="xcodebuild setting, e.g. APEX_CHANNEL=dev (repeatable)",
    )
    run.add_argument("--print-report", action="store_true", help="print the report JSON")
    run.add_argument(
        "--upload-url",
        help="screenshot session's upload URL; every step PNG is published as it appears",
    )
    run.add_argument("--upload-view-url", help="gallery URL, logged with each upload")
    run.add_argument(
        "--drive-url", help="ApexKit drive base URL; every step PNG is published as it appears"
    )
    run.add_argument(
        "--drive-token",
        default=os.environ.get("APEX_DRIVE_TOKEN"),
        help="drive bearer token (default: $APEX_DRIVE_TOKEN)",
    )
    run.add_argument("--ledger", help="JSON file recording what was published, for the summary")
    run.add_argument("--upload-interval", type=float, default=1.0, help="poll interval (seconds)")
    run.set_defaults(func=command_run)

    session = subparsers.add_parser("session", help="create the screenshot gallery for a run")
    session.add_argument("--base", required=True, help="screenshot service base URL")
    session.add_argument("--session", help="session id (default: run-<run-id>)")
    session.add_argument("--run-id", help="CI run id, used to derive the session id")
    session.set_defaults(func=command_session)

    upload = subparsers.add_parser("upload", help="upload images into a session")
    upload.add_argument("paths", nargs="+", help="files or directories of images")
    upload.add_argument("--base", required=True, help="screenshot service base URL")
    upload.add_argument("--session", required=True, help="session id")
    upload.set_defaults(func=command_upload)

    drive_parser = subparsers.add_parser("drive", help="publish screenshots into an ApexKit drive")
    drive_sub = drive_parser.add_subparsers(dest="drive_command", required=True)

    drive_ping = drive_sub.add_parser("ping", help="check the drive URL and token")
    drive_ping.add_argument("--url", required=True, help="drive base URL")
    drive_ping.add_argument("--token", default=os.environ.get("APEX_DRIVE_TOKEN"), help="bearer token (default: $APEX_DRIVE_TOKEN)")
    drive_ping.set_defaults(func=command_drive_ping)

    drive_upload = drive_sub.add_parser("upload", help="publish images into the drive")
    drive_upload.add_argument("paths", nargs="+", help="files or directories of images")
    drive_upload.add_argument("--url", required=True, help="drive base URL")
    drive_upload.add_argument(
        "--token",
        default=os.environ.get("APEX_DRIVE_TOKEN"),
        help="bearer token (default: $APEX_DRIVE_TOKEN)",
    )
    drive_upload.add_argument("--prefix", help="published-name prefix, e.g. the scenario folder")
    drive_upload.add_argument("--ledger", help="JSON file recording what was published")
    drive_upload.set_defaults(func=command_drive_upload)

    drive_summary = drive_sub.add_parser("summary", help="render the ledger as a gallery block")
    drive_summary.add_argument("--ledger", required=True, help="JSON file written by upload/run")
    drive_summary.add_argument("--out", help="write the block here instead of stdout")
    drive_summary.add_argument("--thumb", default=drive.DEFAULT_THUMB, help="server-side thumbnail")
    drive_summary.add_argument("--drive-app", help="drive UI URL to link, e.g. the pages.dev app")
    drive_summary.add_argument("--title", default="### 📸 Screenshots", help="heading")
    drive_summary.set_defaults(func=command_drive_summary)

    return parser


def main(argv: Optional[list[str]] = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    try:
        return int(args.func(args))
    except (ScenarioError, simctl.SimctlError, xcode.XcodeError) as exc:
        print(f"[ios-ui] error: {exc}", file=sys.stderr)
        return 2


if __name__ == "__main__":  # pragma: no cover
    raise SystemExit(main())
