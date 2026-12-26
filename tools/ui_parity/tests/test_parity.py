"""The parity harness pairs an iOS frame with an Android frame by label.

The pairing is what the gallery is built on, so it is worth a test away from a simulator: a
labelled `screenshot` step must export `step_NN.png` as `<label>.png`, only the frames under a
`parity/` directory are collected, and the preview serves WebP for every pair.
"""

from __future__ import annotations

import json
import os
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from tools.ios_ui_debug import scenario as ios_scenario
from tools.ui_parity import fetch as parity_fetch
from tools.ui_parity import preview as parity_preview


def _png(path: Path, size=(8, 24)) -> None:
    from PIL import Image

    path.parent.mkdir(parents=True, exist_ok=True)
    Image.new("RGB", size, (20, 24, 33)).save(path)


class LabelExportTests(unittest.TestCase):
    def test_screenshot_steps_are_exported_under_their_label(self):
        scenario = {
            "name": "p",
            "steps": [
                {"action": "launch"},
                {"action": "screenshot", "label": "02-hub"},
                {"action": "screenshot"},
            ],
        }
        with TemporaryDirectory() as tmp:
            out = Path(tmp)
            _png(out / "step_01.png")
            _png(out / "step_02.png")
            written = ios_scenario.export_labels(scenario, out)
            self.assertEqual([p.name for p in written], ["02-hub.png", "shot_02.png"])
            self.assertEqual((out / "02-hub.png").read_bytes(), (out / "step_01.png").read_bytes())
            # An unlabelled step falls back to its index, so a pair is never lost.
            self.assertTrue((out / "shot_02.png").is_file())

    def test_a_step_with_no_frame_writes_nothing(self):
        scenario = {"name": "p", "steps": [{"action": "screenshot", "label": "gone"}]}
        with TemporaryDirectory() as tmp:
            self.assertEqual(ios_scenario.export_labels(scenario, Path(tmp)), [])


class FetchFrameCollectionTests(unittest.TestCase):
    def test_only_labelled_parity_frames_are_collected(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            _png(root / "apps/ios/build/ui-debug/parity/parity-launcher-1/01-launcher.png")
            _png(root / "apps/ios/build/ui-debug/parity/parity-launcher-1/step_01.png")
            _png(root / "apps/ios/build/ui-debug/parity/parity-launcher-1/failure_02.png")
            _png(root / "apps/ios/build/ui-debug/launcher.png")
            frames = parity_fetch.labelled_frames(root)
            self.assertEqual(sorted(frames), ["01-launcher.png"])

    def test_an_artifact_is_chosen_per_side(self):
        artifacts = [
            {"name": "ios-ui-debug-run7", "created_at": "2026-01-01T00:00:00Z"},
            {"name": "android-ui-debug-run7", "created_at": "2026-01-01T00:00:00Z"},
            {"name": "ios-ui-debug-run8", "created_at": "2026-01-02T00:00:00Z"},
        ]
        self.assertEqual(parity_fetch.pick_artifact(artifacts, "ios")["name"], "ios-ui-debug-run8")
        self.assertEqual(parity_fetch.pick_artifact(artifacts, "android")["name"], "android-ui-debug-run7")
        with self.assertRaises(RuntimeError):
            parity_fetch.pick_artifact(artifacts, "desktop")


class PreviewTests(unittest.TestCase):
    def test_pairs_are_ordered_by_label_and_served_as_webp(self):
        with TemporaryDirectory() as tmp:
            dump = Path(tmp)
            _png(dump / "ios" / "01-launcher.png")
            _png(dump / "android" / "01-launcher.png")
            _png(dump / "ios" / "10-about.png")
            (dump / "meta.json").write_text(
                json.dumps({"fetchedAt": "now", "sides": {}, "errors": {}}), encoding="utf-8"
            )
            app = parity_preview.create_app(dump)
            client = app.test_client()

            pairs = parity_preview.labels_in(dump)
            self.assertEqual(list(pairs), ["01-launcher", "10-about"])
            self.assertEqual(sorted(pairs["01-launcher"]), ["android", "ios"])

            page = client.get("/")
            self.assertEqual(page.status_code, 200)
            self.assertIn(b"01-launcher", page.data)
            self.assertIn(b"no android frame", page.data)

            image = client.get("/img/ios/01-launcher.webp")
            self.assertEqual(image.status_code, 200)
            self.assertEqual(image.mimetype, "image/webp")
            self.assertTrue(image.data.startswith(b"RIFF"))

            self.assertEqual(client.get("/img/win/01-launcher.webp").status_code, 404)
            self.assertEqual(client.get("/img/ios/missing.webp").status_code, 404)

    def test_a_relative_dump_path_still_serves_frames(self):
        # Flask resolves a relative `send_file` path against the app's root_path, not the process
        # working directory, so a relative --dump answered 500 for every frame while the page
        # itself rendered. Run the check from inside the dump's parent to pin it.
        with TemporaryDirectory() as tmp:
            previous = os.getcwd()
            os.chdir(tmp)
            try:
                _png(Path("dump") / "android" / "01-launcher.png")
                _png(Path("dump") / "ios" / "01-launcher.png")
                client = parity_preview.create_app(Path("dump")).test_client()
                for side in ("ios", "android"):
                    response = client.get(f"/img/{side}/01-launcher.webp")
                    self.assertEqual(response.status_code, 200, side)
                    self.assertTrue(response.data.startswith(b"RIFF"), side)
            finally:
                os.chdir(previous)

    def test_selftest_passes_on_a_dump_and_fails_on_an_empty_one(self):
        with TemporaryDirectory() as tmp:
            dump = Path(tmp)
            _png(dump / "android" / "01-launcher.png")
            self.assertEqual(parity_preview.selftest(dump), 0)
            empty = dump / "empty"
            empty.mkdir()
            self.assertEqual(parity_preview.selftest(empty), 1)


if __name__ == "__main__":
    unittest.main()
