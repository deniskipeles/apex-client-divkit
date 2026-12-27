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


class DebugSurfaceTests(unittest.TestCase):
    """The live debug page is the evidence a reviewer checks, so it must keep what was posted."""

    def _app(self, tmp: str):
        return parity_preview.create_app(Path(tmp))

    def test_a_posted_step_keeps_its_screenshot_and_verdict(self):
        import base64
        import io as _io

        from PIL import Image

        with TemporaryDirectory() as tmp:
            client = self._app(tmp).test_client()
            buffer = _io.BytesIO()
            Image.new("RGB", (6, 12), (10, 20, 30)).save(buffer, "PNG")

            posted = client.post(
                "/api/debug/step",
                json={
                    "workspace": "owner_pos",
                    "action": "tap +5 Restock on Blueberry Muffin",
                    "target": "owner_inventory",
                    "effect": "stock 8 -> 85",
                    "verdict": "bad",
                    "note": "number concatenated onto text",
                    "shot": base64.b64encode(buffer.getvalue()).decode(),
                },
            )
            self.assertEqual(posted.status_code, 201, posted.data)
            entry = posted.get_json()
            self.assertEqual(entry["index"], 1)
            self.assertEqual(entry["verdict"], "bad")
            self.assertTrue(entry["shot"].endswith(".png"))

            shot = client.get(f"/debug/shot/{entry['shot'][:-4]}.png")
            self.assertEqual(shot.status_code, 200)
            self.assertEqual(shot.mimetype, "image/png")

            page = client.get("/debug")
            self.assertEqual(page.status_code, 200)
            self.assertIn(b"owner_pos", page.data)
            self.assertIn(b"stock 8 -&gt; 85", page.data)
            self.assertIn(b"number concatenated onto text", page.data)

            api = client.get("/api/debug").get_json()
            self.assertEqual(api["count"], 1)
            self.assertEqual(api["steps"][0]["workspace"], "owner_pos")

            # Newest first, and a second step does not overwrite the first frame.
            client.post("/api/debug/step", json={"workspace": "motorbike", "action": "open", "verdict": "ok"})
            self.assertEqual([s["workspace"] for s in client.get("/api/debug").get_json()["steps"]], ["owner_pos", "motorbike"])

            cleared = client.post("/api/debug/clear")
            self.assertEqual(cleared.status_code, 200)
            self.assertEqual(client.get("/api/debug").get_json()["count"], 0)

    def test_a_shot_name_cannot_walk_out_of_the_debug_folder(self):
        with TemporaryDirectory() as tmp:
            client = self._app(tmp).test_client()
            self.assertEqual(client.get("/debug/shot/..%2f..%2fetc%2fpasswd.png").status_code, 404)
            self.assertEqual(client.get("/debug/shot/001-owner_pos.png").status_code, 404)

    def test_a_step_without_a_body_is_a_400_not_a_crash(self):
        with TemporaryDirectory() as tmp:
            client = self._app(tmp).test_client()
            self.assertEqual(client.post("/api/debug/step", data="nope").status_code, 400)

    def test_a_prompt_is_written_as_json_beside_the_screenshots(self):
        with TemporaryDirectory() as tmp:
            dump = Path(tmp)
            client = self._app(tmp).test_client()
            client.post("/api/debug/step", json={"workspace": "acme_pos", "action": "tap Refresh"})

            saved = client.post(
                "/api/debug/prompt",
                data={"prompt": "  Apex POS: Refresh leaves Orders at 0; it must show the row count\n"},
                follow_redirects=False,
            )
            self.assertEqual(saved.status_code, 302, saved.data)
            self.assertEqual(saved.headers["Location"], "/debug")

            prompt = json.loads((dump / "debug" / "prompt-001.json").read_text(encoding="utf-8"))
            self.assertEqual(prompt["index"], 1)
            self.assertEqual(prompt["prompt"], "Apex POS: Refresh leaves Orders at 0; it must show the row count")
            self.assertEqual(prompt["steps"], 1)
            self.assertTrue(prompt["at"].endswith("Z"))

            # The file sits in the folder the step screenshots land in, not a side folder.
            self.assertEqual((dump / "debug" / "prompt-001.json").parent, (dump / "debug" / "log.json").parent)

            page = client.get("/debug")
            self.assertIn(b"prompt-001.json", page.data)
            self.assertIn(b"Refresh leaves Orders at 0", page.data)

            listed = client.get("/api/debug/prompts").get_json()
            self.assertEqual(listed["count"], 1)
            self.assertEqual(listed["prompts"][0]["file"], "prompt-001.json")

            # A second prompt takes the next number and never overwrites the first.
            client.post("/api/debug/prompt", json={"prompt": "motorbike: the footer overlaps the list"})
            self.assertEqual(
                [p.name for p in sorted((dump / "debug").glob("prompt-*.json"))],
                ["prompt-001.json", "prompt-002.json"],
            )

    def test_an_empty_prompt_is_refused(self):
        with TemporaryDirectory() as tmp:
            dump = Path(tmp)
            client = self._app(tmp).test_client()
            self.assertEqual(client.post("/api/debug/prompt", json={"prompt": "   "}).status_code, 400)
            self.assertEqual(list((dump / "debug").glob("prompt-*.json")), [])

    def test_the_debug_page_does_not_refresh_itself(self):
        """Polling made the page scroll back to the top mid-review; it reloads on demand now."""
        with TemporaryDirectory() as tmp:
            page = self._app(tmp).test_client().get("/debug").data.decode()
            self.assertNotIn("http-equiv", page)
            self.assertNotIn("refreshes every", page)


class _RecordingAdb:
    """Stands in for the adb shell: records what the page fired and what the screen became.

    The live page's whole contract is "the point the browser sent is the point the device got,
    and the frame served afterwards is the one the action produced". No emulator exists in CI,
    so the device is this recorder; every other layer under test is the real one.
    """

    def __init__(self):
        self.calls: list[tuple] = []
        self.frame = b"\x89PNG\r\n\x1a\nbefore"
        self.size = (1080, 2340)

    def ensure_device(self):
        return None

    def run(self, *args, binary=False, **_):
        self.calls.append(tuple(args))
        return self.frame if binary else ""

    def tap(self, x, y):
        self.calls.append(("tap", int(x), int(y)))
        self.frame = f"\x89PNG\r\n\x1a\nafter tap {int(x)},{int(y)}".encode()

    def swipe(self, x1, y1, x2, y2, duration_ms=300):
        self.calls.append(("swipe", int(x1), int(y1), int(x2), int(y2), int(duration_ms)))
        self.frame = f"\x89PNG\r\n\x1a\nafter swipe {int(x2)},{int(y2)}".encode()

    def keyevent(self, key):
        self.calls.append(("keyevent", str(key)))
        self.frame = f"\x89PNG\r\n\x1a\nafter key {key}".encode()

    def input_text(self, text):
        self.calls.append(("text", text))

    def screen_size(self):
        return self.size


class LiveDeviceTests(unittest.TestCase):
    def _client(self):
        from tools.ui_parity.live import LiveDevice

        self.device = LiveDevice(settle=0)
        self.device._adb = _RecordingAdb()
        with TemporaryDirectory() as tmp:
            return parity_preview.create_app(Path(tmp), device=self.device).test_client()

    def test_the_page_scales_the_frame_to_the_device(self):
        client = self._client()
        page = client.get("/live")
        self.assertEqual(page.status_code, 200)
        self.assertIn(b"1080", page.data)
        self.assertIn(b"2340", page.data)
        # The scaling factor is what makes a browser click a device point, so the page must
        # carry both the device size and the click/scroll modes.
        self.assertIn(b"DEVICE = { w: 1080, h: 2340 }", page.data)
        self.assertIn(b"mode-click", page.data)
        self.assertIn(b"mode-scroll", page.data)
        # The prompt form stays for the case where the frame and the device are out of sync.
        self.assertIn(b'action="/api/debug/prompt"', page.data)

    def test_a_click_fires_a_tap_and_returns_the_frame_after_it(self):
        client = self._client()
        first = client.get("/live/shot.png").data
        self.assertIn(b"before", first)

        fired = client.post("/api/live/tap", json={"x": 540, "y": 1200})
        self.assertEqual(fired.status_code, 200, fired.data)
        body = fired.get_json()
        self.assertTrue(body["ok"])
        self.assertEqual((body["width"], body["height"]), (1080, 2340))
        self.assertIn("t=", body["shot"])

        self.assertIn(("tap", 540, 1200), self.device._adb.calls)
        after = client.get("/live/shot.png").data
        self.assertIn(b"after tap 540,1200", after)
        self.assertNotEqual(first, after)

    def test_a_drag_fires_a_swipe_between_the_two_points(self):
        client = self._client()
        fired = client.post(
            "/api/live/swipe",
            json={"x": 540, "y": 1800, "x2": 540, "y2": 600, "duration_ms": 320},
        )
        self.assertEqual(fired.status_code, 200, fired.data)
        self.assertIn(("swipe", 540, 1800, 540, 600, 320), self.device._adb.calls)
        self.assertIn(b"after swipe 540,600", client.get("/live/shot.png").data)

    def test_refresh_recaptures_without_touching_the_device(self):
        client = self._client()
        self.device._adb.frame = b"\x89PNG\r\n\x1a\nmoved on its own"
        client.post("/api/live/capture", json={})
        self.assertEqual(
            [call for call in self.device._adb.calls if call[0] not in ("exec-out",)], []
        )
        self.assertIn(b"moved on its own", client.get("/live/shot.png").data)

    def test_back_presses_the_device_back_key(self):
        client = self._client()
        self.assertEqual(client.post("/api/live/back", json={}).status_code, 200)
        self.assertIn(("keyevent", "4"), self.device._adb.calls)

    def test_an_unknown_action_is_a_400_and_an_adb_failure_is_a_502(self):
        client = self._client()
        self.assertEqual(client.post("/api/live/teleport", json={}).status_code, 400)

        client.post("/api/live/back", json={})
        self.device._adb.tap = lambda x, y: (_ for _ in ()).throw(RuntimeError("device offline"))
        failed = client.post("/api/live/tap", json={"x": 1, "y": 2})
        self.assertEqual(failed.status_code, 502)
        self.assertIn("device offline", failed.get_json()["error"])


def _tiny_png(width: int, height: int, marker: bytes = b"") -> bytes:
    import struct
    import zlib

    ihdr = struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)
    chunk = struct.pack(">I", len(ihdr)) + b"IHDR" + ihdr + struct.pack(">I", zlib.crc32(b"IHDR" + ihdr))
    return b"\x89PNG\r\n\x1a\n" + chunk + marker


class _StubPortal:
    """A real HTTP server speaking the droidrun/ios-portal contract used by the live page.

    The adapter's job is a wire format — a tap arrives as an NSCoder rect in *points* while the
    screenshot is in *pixels* — so it is tested over sockets against this, not against a mocked
    `_request`: a wrong unit or a wrong field name has to fail here.
    """

    def __init__(self):
        import threading
        from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

        self.posts: list[tuple[str, dict]] = []
        self.gets: list[str] = []
        self.frame = _tiny_png(1290, 2796, b"before")
        self.bounds = {"width": 430, "height": 932}
        self.fail: Optional[tuple[int, str]] = None
        stub = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *args):
                return

            def _send(self, code, body, content_type="application/json"):
                self.send_response(code)
                self.send_header("Content-Type", content_type)
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def do_GET(self):
                stub.gets.append(self.path)
                if stub.fail is not None:
                    self._send(stub.fail[0], stub.fail[1].encode())
                elif self.path == "/state":
                    self._send(
                        200,
                        json.dumps(
                            {"a11y_tree": "", "phone_state": {}, "device_context": {"screen_bounds": stub.bounds}}
                        ).encode(),
                    )
                elif self.path == "/vision/screenshot":
                    self._send(200, stub.frame, "image/png")
                else:
                    self._send(404, b"{}")

            def do_POST(self):
                length = int(self.headers.get("Content-Length") or 0)
                body = json.loads(self.rfile.read(length) or b"{}")
                stub.posts.append((self.path, body))
                if stub.fail is not None:
                    self._send(stub.fail[0], stub.fail[1].encode())
                    return
                if self.path == "/gestures/tap":
                    stub.frame = _tiny_png(1290, 2796, f"after tap {body['rect']}".encode())
                self._send(200, b'{"message":"ok"}')

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.url = f"http://127.0.0.1:{self.server.server_address[1]}"
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()

    def close(self):
        self.server.shutdown()
        self.server.server_close()


class PortalDeviceTests(unittest.TestCase):
    """The iOS half of the live page: a simulator driven over the portal's HTTP contract."""

    def setUp(self):
        self.portal = _StubPortal()
        self.addCleanup(self.portal.close)
        from tools.ui_parity.live import PortalDevice

        self.device = PortalDevice(self.portal.url, settle=0)
        with TemporaryDirectory() as tmp:
            self.client = parity_preview.create_app(Path(tmp), device=self.device).test_client()

    def test_the_page_reports_the_frame_in_pixels_so_a_click_maps_to_the_frame(self):
        state = self.client.get("/live").status_code
        self.assertEqual(state, 200)
        page = self.client.get("/live")
        # The image is 1290x2796 (3x) while the simulator's bounds are 430x932 points; the page
        # must scale against the image, which is what the reviewer sees.
        self.assertIn(b"DEVICE = { w: 1290, h: 2796 }", page.data)

    def test_a_click_posts_the_point_in_simulator_points_not_pixels(self):
        fired = self.client.post("/api/live/tap", json={"x": 645, "y": 1398})
        self.assertEqual(fired.status_code, 200, fired.data)
        path, body = self.portal.posts[-1]
        self.assertEqual(path, "/gestures/tap")
        # 645/3 and 1398/3: posting pixels would tap at three times the intended spot.
        self.assertEqual(body["rect"], "{{215.0, 466.0}, {0, 0}}")
        self.assertIn(b"after tap", self.client.get("/live/shot.png").data)

    def test_a_drag_posts_a_swipe_between_two_point_coordinates(self):
        fired = self.client.post(
            "/api/live/swipe", json={"x": 645, "y": 2400, "x2": 645, "y2": 600, "duration_ms": 320}
        )
        self.assertEqual(fired.status_code, 200, fired.data)
        path, body = self.portal.posts[-1]
        self.assertEqual(path, "/gestures/swipe")
        self.assertEqual((body["x1"], body["y1"]), (215.0, 800.0))
        self.assertEqual((body["x2"], body["y2"]), (215.0, 200.0))
        self.assertEqual(body["durationMs"], 320)

    def test_back_uses_the_portals_navigation_route(self):
        self.assertEqual(self.client.post("/api/live/back", json={}).status_code, 200)
        self.assertEqual(self.portal.posts[-1], ("/gestures/back", {}))

    def test_typing_goes_through_the_portals_input_route(self):
        self.assertEqual(self.client.post("/api/live/text", json={"text": "12.50"}).status_code, 200)
        self.assertEqual(self.portal.posts[-1], ("/inputs/type", {"text": "12.50", "clear": False}))

    def test_a_portal_that_fails_is_reported_on_the_page(self):
        self.portal.fail = (500, "simulator went away")
        failed = self.client.post("/api/live/tap", json={"x": 10, "y": 10})
        self.assertEqual(failed.status_code, 502)
        self.assertIn("simulator went away", failed.get_json()["error"])
        self.assertEqual(self.client.get("/live/shot.png").status_code, 503)

    def test_a_capture_does_not_touch_the_device(self):
        self.client.get("/live")
        posts_before = len(self.portal.posts)
        self.client.post("/api/live/capture", json={})
        self.assertEqual(len(self.portal.posts), posts_before)


from subprocess import TimeoutExpired


class _SlowCaptureAdb(_RecordingAdb):
    """An emulator whose frame encode outlives the shell timeout: the action still landed."""

    def __init__(self):
        super().__init__()
        self.time_out = False

    def run(self, *args, binary=False, **_):
        if binary and self.time_out:
            raise TimeoutExpired(cmd="adb exec-out screencap -p", timeout=60)
        return super().run(*args, binary=binary)


class StaleFrameTests(unittest.TestCase):
    def test_a_capture_timeout_keeps_the_previous_frame_and_says_so(self):
        from tools.ui_parity.live import LiveDevice

        device = LiveDevice(settle=0)
        device._adb = _SlowCaptureAdb()
        with TemporaryDirectory() as tmp:
            client = parity_preview.create_app(Path(tmp), device=device).test_client()
            first = client.get("/live/shot.png").data
            device._adb.time_out = True

            fired = client.post("/api/live/tap", json={"x": 5, "y": 6})
            self.assertEqual(fired.status_code, 200, fired.data)
            body = fired.get_json()
            # The tap ran; only the read-back failed. Reporting 502 would claim the action did not
            # happen, and silently serving the old frame would claim the screen is current.
            self.assertFalse(body["ok"])
            self.assertIn("screencap failed", body["error"])
            self.assertIn(("tap", 5, 6), device._adb.calls)
            self.assertEqual(client.get("/live/shot.png").data, first)
            self.assertIn(b"screencap failed", client.get("/live").data)
