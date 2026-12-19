"""Text-only UI debugging harness for the iOS app, mirroring `tools.android_ui_debug`.

A simulator has no UIAutomator, so the accessibility tree is read from inside an XCUITest
(`apps/ios/UITests/ScenarioRunner.swift`). This CLI owns everything around it: booting the
simulator, building and installing the app, running the scenario, and turning the recorded
snapshots into a report with the failing step's visible tree.

    python3 -m tools.ios_ui_debug list
    python3 -m tools.ios_ui_debug run tools/ios_ui_debug/scenarios/smoke.json \\
        --app apps/ios/build/Build/Products/Debug-iphonesimulator/ApexClient.app
"""

from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path
from typing import Optional

from . import scenario as scenarios
from . import simctl, xcode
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

    simctl.log_show(device, predicate='process == "ApexClient"', target=out_dir / "app.log")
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
    run.set_defaults(func=command_run)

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
