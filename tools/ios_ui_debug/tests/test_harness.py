"""Offline tests for the iOS UI debug harness.

The simulator parts need macOS, but everything that decides pass/fail — selector matching,
snapshot parsing, scenario validation and the report — is plain Python and runs here:

    python3 -m unittest discover -s tools/ios_ui_debug/tests -t .
"""

from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path

from tools.ios_ui_debug import scenario as scenarios
from tools.ios_ui_debug.ui import describe_selector, find_nodes, matches, parse_nodes, summarize


def node(**overrides):
    base = {
        "type": "StaticText",
        "identifier": "",
        "label": "",
        "value": "",
        "frame": {"x": 0, "y": 0, "width": 10, "height": 10},
        "enabled": True,
    }
    base.update(overrides)
    return base


class UiNodeTests(unittest.TestCase):
    def test_parse_nodes_reads_frames_and_flags(self):
        nodes = parse_nodes([node(label="Apex POS Terminal", identifier="launcher_cell_acme_pos")])
        self.assertEqual(len(nodes), 1)
        self.assertEqual(nodes[0].label, "Apex POS Terminal")
        self.assertEqual(nodes[0].identifier, "launcher_cell_acme_pos")
        self.assertEqual(nodes[0].center, (5, 5))

    def test_selector_matches_label_and_value(self):
        nodes = parse_nodes([node(label="Mode: HYBRID"), node(value="3 tools")])
        self.assertEqual(len(find_nodes(nodes, contains="HYBRID")), 1)
        self.assertEqual(len(find_nodes(nodes, contains="tools")), 1)

    def test_identifier_match_is_exact(self):
        nodes = parse_nodes([node(identifier="launcher_cell_acme_pos")])
        self.assertEqual(len(find_nodes(nodes, id="launcher_cell_acme_pos")), 1)
        self.assertEqual(len(find_nodes(nodes, id="launcher_cell")), 0)

    def test_text_match_is_exact_but_contains_is_not(self):
        nodes = parse_nodes([node(label="Apex POS Terminal")])
        self.assertEqual(len(find_nodes(nodes, text="Apex POS")), 0)
        self.assertEqual(len(find_nodes(nodes, text="Apex POS Terminal")), 1)
        self.assertEqual(len(find_nodes(nodes, contains="Apex POS")), 1)

    def test_regex_selector(self):
        nodes = parse_nodes([node(label="Row #42")])
        self.assertEqual(len(find_nodes(nodes, regex=r"Row #\d+")), 1)
        self.assertEqual(len(find_nodes(nodes, regex=r"Row #\d\d\d")), 0)

    def test_matches_requires_a_selector(self):
        nodes = parse_nodes([node(label="anything")])
        self.assertEqual(matches(nodes, {"action": "assert"}), [])

    def test_summarize_lists_labelled_nodes_only(self):
        nodes = parse_nodes([node(label="A"), node(), node(identifier="b")])
        summary = summarize(nodes)
        self.assertIn("label='A'", summary)
        self.assertIn("id=b", summary)
        self.assertEqual(summary.count("\n"), 1)

    def test_describe_selector(self):
        self.assertEqual(describe_selector({"contains": "Scanner"}), "contains='Scanner'")
        self.assertEqual(describe_selector({"action": "launch"}), "<no selector>")


class ScenarioValidationTests(unittest.TestCase):
    def test_valid_scenario_loads(self):
        payload = {
            "name": "smoke",
            "app": "io.apexkit.client.terminal",
            "steps": [{"action": "launch"}, {"action": "assert", "contains": "Apex"}],
        }
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "scenario.json"
            path.write_text(json.dumps(payload), encoding="utf-8")
            self.assertEqual(scenarios.load(path)["name"], "smoke")

    def test_unknown_action_is_rejected(self):
        with self.assertRaises(scenarios.ScenarioError):
            scenarios.validate({"name": "x", "steps": [{"action": "explode"}]})

    def test_selector_actions_need_a_selector(self):
        with self.assertRaises(scenarios.ScenarioError):
            scenarios.validate({"name": "x", "steps": [{"action": "tap"}]})

    def test_empty_steps_are_rejected(self):
        with self.assertRaises(scenarios.ScenarioError):
            scenarios.validate({"name": "x", "steps": []})

    def test_missing_file_is_reported(self):
        with self.assertRaises(scenarios.ScenarioError):
            scenarios.load(Path("/nonexistent/scenario.json"))

    def test_bundled_scenarios_are_valid(self):
        root = Path(__file__).resolve().parents[1] / "scenarios"
        for path in root.glob("*.json"):
            with self.subTest(scenario=path.name):
                scenarios.validate(scenarios.load(path), path)


class ReportTests(unittest.TestCase):
    def _out_dir(self, directory: str, report: dict, nodes: list[dict]) -> Path:
        out = Path(directory)
        (out / "report.json").write_text(json.dumps(report), encoding="utf-8")
        (out / "step_02.json").write_text(json.dumps({"nodes": nodes}), encoding="utf-8")
        return out

    def test_passing_run_is_verified_against_the_snapshot(self):
        scenario = {
            "name": "smoke",
            "app": "io.apexkit.client.terminal",
            "steps": [{"action": "launch"}, {"action": "tap", "contains": "Apex"}, {"action": "assert", "contains": "Mode"}],
        }
        report = {
            "scenario": "smoke",
            "app": "io.apexkit.client.terminal",
            "device": "iPhone 16 Pro",
            "started": "2026-01-01T00:00:00Z",
            "ok": True,
            "failure": "",
            "steps": [
                {"index": 0, "action": "launch", "status": "ok", "detail": ""},
                {"index": 1, "action": "tap", "status": "ok", "detail": ""},
                {"index": 2, "action": "assert", "status": "ok", "detail": ""},
            ],
        }
        with tempfile.TemporaryDirectory() as directory:
            out = self._out_dir(directory, report, [node(label="Mode: HYBRID")])
            verified = scenarios.verify(scenario, out)
            self.assertTrue(verified.ok)
            self.assertEqual(verified.steps[2].verified, True)
            self.assertEqual(verified.warnings, [])

    def test_a_failure_carries_the_recorded_tree(self):
        scenario = {
            "name": "smoke",
            "app": "io.apexkit.client.terminal",
            "steps": [{"action": "launch"}, {"action": "tap", "contains": "Apex"}, {"action": "assert", "contains": "Mode"}],
        }
        report = {
            "scenario": "smoke",
            "app": "io.apexkit.client.terminal",
            "device": "iPhone 16 Pro",
            "started": "2026-01-01T00:00:00Z",
            "ok": False,
            "failure": "step 2 (assert) failed: could not find Mode",
            "steps": [
                {"index": 0, "action": "launch", "status": "ok", "detail": ""},
                {"index": 1, "action": "tap", "status": "ok", "detail": ""},
                {"index": 2, "action": "assert", "status": "failed", "detail": "could not find Mode"},
            ],
        }
        with tempfile.TemporaryDirectory() as directory:
            out = self._out_dir(directory, report, [node(label="Launcher")])
            verified = scenarios.verify(scenario, out)
            self.assertFalse(verified.ok)
            self.assertIn("could not find Mode", verified.failure)
            self.assertIn("label='Launcher'", verified.steps[2].detail)
            self.assertIn("selector: contains='Mode'", verified.steps[2].detail)

    def test_missing_runner_report_is_a_failure(self):
        with tempfile.TemporaryDirectory() as directory:
            verified = scenarios.verify({"name": "smoke", "steps": []}, Path(directory))
            self.assertFalse(verified.ok)
            self.assertIn("no report.json", verified.failure)

    def test_write_report_emits_json_and_markdown(self):
        report = scenarios.ScenarioReport(
            scenario="smoke",
            app="io.apexkit.client.terminal",
            device="iPhone 16 Pro",
            started="2026-01-01T00:00:00Z",
            ok=False,
            steps=[scenarios.StepResult(index=0, action="launch", status="failed", detail="boom")],
            failure="step 0 (launch) failed: boom",
        )
        with tempfile.TemporaryDirectory() as directory:
            target = scenarios.write_report(report, Path(directory))
            payload = json.loads(target.read_text(encoding="utf-8"))
            self.assertEqual(payload["scenario"], "smoke")
            self.assertFalse(payload["ok"])
            summary = (Path(directory) / "summary.md").read_text(encoding="utf-8")
            self.assertIn("| 0 | launch | failed | boom |", summary)
            self.assertIn("## Failure", summary)


if __name__ == "__main__":  # pragma: no cover
    unittest.main()
