"""Scenario loading, verification and reporting for the iOS UI debug harness.

A scenario is the same JSON document the Android harness consumes: a name, the app bundle id
and a list of steps. The XCUITest runner performs the steps and records a snapshot after each
one; this module re-reads those snapshots so a failure names the step, the selector and the
visible elements instead of only an XCTest assertion line.
"""

from __future__ import annotations

import json
import re
import time
from dataclasses import asdict, dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Optional

from .ui import UiNode, describe_selector, load_snapshot, matches, summarize

ACTIONS = {
    "launch",
    "terminate",
    "relaunch",
    "tap",
    "type",
    "clear",
    "swipe",
    "scroll_to",
    "wait",
    "wait_gone",
    "assert",
    "assert_gone",
    "assert_value",
    "screenshot",
    "sleep",
    "back",
}

SELECTOR_ACTIONS = {
    "tap",
    "type",
    "clear",
    "scroll_to",
    "wait",
    "wait_gone",
    "assert",
    "assert_gone",
    "assert_value",
}


class ScenarioError(RuntimeError):
    def __init__(self, message: str, *, step: Optional[dict[str, Any]] = None, artifacts: Optional[Path] = None):
        super().__init__(message)
        self.step = step
        self.artifacts = artifacts


@dataclass
class StepResult:
    index: int
    action: str
    status: str
    detail: str = ""
    verified: Optional[bool] = None


@dataclass
class ScenarioReport:
    scenario: str
    app: str
    device: str
    started: str
    ok: bool
    steps: list[StepResult] = field(default_factory=list)
    failure: str = ""
    warnings: list[str] = field(default_factory=list)

    def as_dict(self) -> dict[str, Any]:
        payload = asdict(self)
        payload["steps"] = [asdict(step) for step in self.steps]
        return payload


def load(path: Path) -> dict[str, Any]:
    try:
        scenario = json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError as exc:
        raise ScenarioError(f"scenario not found: {path}") from exc
    except json.JSONDecodeError as exc:
        raise ScenarioError(f"scenario is not valid JSON: {path}: {exc}") from exc
    validate(scenario, path)
    return scenario


def validate(scenario: dict[str, Any], path: Optional[Path] = None) -> None:
    where = f" ({path})" if path else ""
    if not isinstance(scenario, dict):
        raise ScenarioError(f"scenario must be a JSON object{where}")
    if not scenario.get("name"):
        raise ScenarioError(f"scenario needs a 'name'{where}")
    steps = scenario.get("steps")
    if not isinstance(steps, list) or not steps:
        raise ScenarioError(f"scenario needs a non-empty 'steps' list{where}")
    for index, step in enumerate(steps):
        if not isinstance(step, dict):
            raise ScenarioError(f"step {index} must be an object{where}")
        action = step.get("action")
        if action not in ACTIONS:
            raise ScenarioError(f"step {index} has unknown action {action!r}{where}")
        if action in SELECTOR_ACTIONS and not any(
            key in step for key in ("id", "text", "contains", "regex", "label")
        ):
            raise ScenarioError(
                f"step {index} ({action}) needs a selector (id/text/contains/regex/label){where}"
            )


def artifact_name(scenario: dict[str, Any]) -> str:
    stamp = datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S")
    slug = re.sub(r"[^a-zA-Z0-9_.-]+", "_", str(scenario.get("name", "scenario")))
    return f"{slug}-{stamp}"


def export_labels(scenario: dict[str, Any], out_dir: Path) -> list[Path]:
    """Copies the frame of each labelled `screenshot` step to `<label>.png`.

    The XCUITest runner records every step as `step_NN.png`; the parity harness pairs an iOS
    frame with the Android one by label, so the copy is the file the comparison reads.
    """
    written: list[Path] = []
    for index, step in enumerate(scenario.get("steps", [])):
        if str(step.get("action", "")).lower() not in ("screenshot", "shot", "capture"):
            continue
        label = str(step.get("label") or f"shot_{index:02d}")
        label = re.sub(r"[^A-Za-z0-9_.-]+", "-", label)
        source = out_dir / f"step_{index:02d}.png"
        if not source.is_file():
            continue
        target = out_dir / f"{label}.png"
        try:
            target.write_bytes(source.read_bytes())
        except OSError:
            continue
        written.append(target)
    return written


def read_runner_report(out_dir: Path) -> Optional[dict[str, Any]]:
    report = out_dir / "report.json"
    if not report.is_file():
        return None
    try:
        return json.loads(report.read_text(encoding="utf-8"))
    except json.JSONDecodeError:
        return None


def verify(scenario: dict[str, Any], out_dir: Path) -> ScenarioReport:
    """Builds the report from the runner's report plus the recorded snapshots."""
    runner = read_runner_report(out_dir)
    steps: list[StepResult] = []
    warnings: list[str] = []
    failure = ""

    if runner is None:
        return ScenarioReport(
            scenario=str(scenario.get("name")),
            app=str(scenario.get("app", "")),
            device="simulator",
            started=datetime.now(timezone.utc).isoformat(),
            ok=False,
            failure="the XCUITest runner wrote no report.json (the test bundle did not start)",
        )

    for entry in runner.get("steps", []):
        step = StepResult(
            index=int(entry.get("index", -1)),
            action=str(entry.get("action", "?")),
            status=str(entry.get("status", "?")),
            detail=str(entry.get("detail", "")),
        )
        steps.append(step)

    # Re-read the snapshots so the report carries the tree a failure was decided against, and
    # so an assertion that passed on the device is confirmed from the recorded pixels' tree.
    scenario_steps = scenario.get("steps", [])
    for result in steps:
        if result.index < 0 or result.index >= len(scenario_steps):
            continue
        step = scenario_steps[result.index]
        snapshot_path = out_dir / f"step_{result.index:02d}.json"
        if not snapshot_path.is_file():
            snapshot_path = out_dir / f"failure_{result.index:02d}.json"
        if not snapshot_path.is_file():
            continue
        nodes: list[UiNode] = load_snapshot(snapshot_path)
        if result.status == "ok" and step.get("action") == "assert":
            found = matches(nodes, step)
            result.verified = bool(found)
            if not found:
                warnings.append(
                    f"step {result.index}: the runner reported {describe_selector(step)} present but the "
                    f"recorded tree does not contain it (the snapshot was taken after the step)"
                )
        if result.status != "ok" and step.get("action") in SELECTOR_ACTIONS:
            result.detail = (
                f"{result.detail}\n  selector: {describe_selector(step)}\n"
                f"  recorded tree:\n{summarize(nodes)}"
            )

    failure = str(runner.get("failure", ""))
    ok = bool(runner.get("ok", False)) and not failure
    return ScenarioReport(
        scenario=str(runner.get("scenario", scenario.get("name"))),
        app=str(runner.get("app", scenario.get("app", ""))),
        device=str(runner.get("device", "simulator")),
        started=str(runner.get("started", datetime.now(timezone.utc).isoformat())),
        ok=ok,
        steps=steps,
        failure=failure,
        warnings=warnings,
    )


def write_report(report: ScenarioReport, artifacts: Path) -> Path:
    artifacts.mkdir(parents=True, exist_ok=True)
    target = artifacts / "report.json"
    target.write_text(json.dumps(report.as_dict(), indent=2), encoding="utf-8")

    lines = [
        f"# iOS UI scenario: {report.scenario}",
        "",
        f"- app: `{report.app}`",
        f"- device: `{report.device}`",
        f"- started: {report.started}",
        f"- result: {'PASS' if report.ok else 'FAIL'}",
        "",
        "| # | action | status | detail |",
        "| - | ------ | ------ | ------ |",
    ]
    for step in report.steps:
        detail = step.detail.replace("\n", "<br>").replace("|", "\\|")
        lines.append(f"| {step.index} | {step.action} | {step.status} | {detail} |")
    if report.failure:
        lines += ["", "## Failure", "", "```", report.failure, "```"]
    for warning in report.warnings:
        lines += ["", f"> warning: {warning}"]
    summary = artifacts / "summary.md"
    summary.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return target


def elapsed(started: float) -> str:
    return f"{time.time() - started:.1f}s"
