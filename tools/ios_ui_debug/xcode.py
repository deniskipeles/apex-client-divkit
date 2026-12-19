"""`xcodebuild` invocation for the UI scenario runner.

The runner is an ordinary XCUITest target; the harness only has to hand it a scenario path and
an output directory. Xcode forwards ``TEST_RUNNER_<NAME>`` environment variables into the test
process, which is how the scenario and the artifact directory reach the simulator.
"""

from __future__ import annotations

import os
import subprocess
from dataclasses import dataclass
from pathlib import Path
from typing import Optional


class XcodeError(RuntimeError):
    pass


@dataclass
class TestRun:
    returncode: int
    log: str

    @property
    def ok(self) -> bool:
        return self.returncode == 0


def _tail(text: str, limit: int = 80) -> str:
    lines = [line for line in text.splitlines() if line.strip()]
    return "\n".join(lines[-limit:])


def run_ui_scenario(
    *,
    project: Path,
    scheme: str,
    udid: str,
    scenario: Path,
    out_dir: Path,
    derived_data: Path,
    test_target: str = "ApexClientUITests/ScenarioRunner",
    log_path: Optional[Path] = None,
    extra_env: Optional[dict[str, str]] = None,
    build_settings: Optional[dict[str, str]] = None,
) -> TestRun:
    """Runs `xcodebuild test` for the scenario and returns the captured log."""
    out_dir.mkdir(parents=True, exist_ok=True)
    derived_data.mkdir(parents=True, exist_ok=True)

    environment = dict(os.environ)
    environment["TEST_RUNNER_IOS_UI_DEBUG_SCENARIO"] = str(scenario.resolve())
    environment["TEST_RUNNER_IOS_UI_DEBUG_OUT"] = str(out_dir.resolve())
    for key, value in (extra_env or {}).items():
        environment[key] = value

    command = [
        "xcodebuild",
        "test",
        "-project",
        str(project),
        "-scheme",
        scheme,
        "-destination",
        f"platform=iOS Simulator,id={udid}",
        "-derivedDataPath",
        str(derived_data),
        "-only-testing:" + test_target,
        "-resultBundlePath",
        str(out_dir / "result.xcresult"),
    ]
    # The same build settings the app was built with, so `xcodebuild test` reuses the products
    # instead of rebuilding the target with a different identity/channel.
    command += [f"{key}={value}" for key, value in (build_settings or {}).items()]

    process = subprocess.run(
        command,
        capture_output=True,
        text=True,
        env=environment,
    )
    log = process.stdout + "\n" + process.stderr
    if log_path is not None:
        log_path.parent.mkdir(parents=True, exist_ok=True)
        log_path.write_text(log, encoding="utf-8")
    return TestRun(returncode=process.returncode, log=log)


def build_app(
    *,
    project: Path,
    scheme: str,
    udid: str,
    derived_data: Path,
    configuration: str = "Debug",
    log_path: Optional[Path] = None,
    build_settings: Optional[dict[str, str]] = None,
) -> Path:
    """Builds the app for the simulator and returns the .app bundle path."""
    derived_data.mkdir(parents=True, exist_ok=True)
    command = [
        "xcodebuild",
        "build",
        "-project",
        str(project),
        "-scheme",
        scheme,
        "-configuration",
        configuration,
        "-destination",
        f"platform=iOS Simulator,id={udid}",
        "-derivedDataPath",
        str(derived_data),
    ]
    command += [f"{key}={value}" for key, value in (build_settings or {}).items()]
    process = subprocess.run(command, capture_output=True, text=True)
    log = process.stdout + "\n" + process.stderr
    if log_path is not None:
        log_path.parent.mkdir(parents=True, exist_ok=True)
        log_path.write_text(log, encoding="utf-8")
    if process.returncode != 0:
        raise XcodeError(f"xcodebuild build failed:\n{_tail(log)}")

    products = derived_data / "Build" / "Products" / f"{configuration}-iphonesimulator"
    candidates = sorted(products.glob("*.app"))
    if not candidates:
        raise XcodeError(f"xcodebuild produced no .app under {products}")
    return candidates[0]


def failure_summary(log: str) -> str:
    """The lines that explain an xcodebuild failure, for a CI annotation."""
    interesting = [
        line
        for line in log.splitlines()
        if "error:" in line or "failed" in line.lower() or "Testing failed" in line
    ]
    return _tail("\n".join(interesting), limit=30) or _tail(log, limit=30)
