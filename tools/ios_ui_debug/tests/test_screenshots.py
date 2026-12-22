"""Offline tests for the screenshot publisher.

Every case talks to a real loopback HTTP server (`http.server`), so the multipart framing, the
retry path and the watcher are exercised over an actual socket — no mocks.

    python3 -m unittest discover -s tools/ios_ui_debug/tests -t .
"""

from __future__ import annotations

import json
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from tools.ios_ui_debug import screenshots

PNG = b"\x89PNG\r\n\x1a\n" + b"0" * 32


class Recorder:
    """What the fake store saw, and what it should answer."""

    def __init__(self) -> None:
        self.requests: list[dict] = []
        self.fail_first: int = 0
        self.status_override: int | None = None


class Handler(BaseHTTPRequestHandler):
    recorder: Recorder

    def log_message(self, *_args):  # keep the test output clean
        pass

    def _answer(self, code: int, document: dict) -> None:
        body = json.dumps(document).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self):  # noqa: N802 - http.server's API
        length = int(self.headers.get("Content-Length") or 0)
        body = self.rfile.read(length)
        self.recorder.requests.append(
            {
                "path": self.path,
                "type": self.headers.get("Content-Type", ""),
                "origin": self.headers.get("Origin", ""),
                "body": body,
            }
        )
        if self.recorder.fail_first > 0:
            self.recorder.fail_first -= 1
            self._answer(500, {"error": "cold start"})
            return
        if self.recorder.status_override:
            self._answer(self.recorder.status_override, {"error": "rejected"})
            return
        if self.path == "/api/session":
            session = json.loads(body or b"{}").get("session_id", "generated")
            # The app builds absolute URLs from the request, which behind the studio router is
            # plain `http://` — the client must put them back on its own scheme.
            self._answer(
                201,
                {
                    "session_id": session,
                    "upload_url": f"http://{self.headers['Host']}/api/upload/{session}",
                    "view_url": f"http://{self.headers['Host']}/view/{session}",
                    "files_url": f"http://{self.headers['Host']}/api/files/{session}",
                },
            )
            return
        if self.path.startswith("/api/upload/"):
            self._answer(201, {"ok": True, "saved": [{"filename": "x.png", "size": len(body)}], "errors": []})
            return
        self._answer(404, {"error": "not found"})


class StoreTestCase(unittest.TestCase):
    def setUp(self):
        self.recorder = Recorder()
        handler = type("BoundHandler", (Handler,), {"recorder": self.recorder})
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), handler)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.base = f"http://127.0.0.1:{self.server.server_address[1]}"

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=5)

    def tmpdir(self) -> Path:
        directory = Path(tempfile.mkdtemp())
        self.addCleanup(lambda: __import__("shutil").rmtree(directory, ignore_errors=True))
        return directory


class SessionIdTests(unittest.TestCase):
    def test_session_id_is_one_gallery_per_run(self):
        self.assertEqual(screenshots.session_id("12345"), "run-12345")
        self.assertEqual(screenshots.session_id("12345", "2"), "run-12345-2")
        self.assertEqual(screenshots.session_id("12345", "2", "hub_about"), "run-12345-2-hub_about")

    def test_sanitize_strips_what_the_server_rejects(self):
        # A branch name reaches the id in some callers: `/`, `:`, spaces and Unicode are illegal.
        self.assertEqual(screenshots.sanitize("feature/ios:debug 2"), "feature_ios_debug_2")
        self.assertEqual(screenshots.sanitize("ümlaut"), "mlaut")
        self.assertLessEqual(len(screenshots.sanitize("x" * 200)), 64)
        self.assertEqual(screenshots.sanitize(""), "run")
        for text in ("a/b", "a b", "a:b", "é"):
            self.assertRegex(screenshots.session_id(text), screenshots.SESSION_PATTERN)


class MultipartTests(unittest.TestCase):
    def test_body_carries_the_filename_and_the_bytes(self):
        directory = Path(tempfile.mkdtemp())
        self.addCleanup(lambda: __import__("shutil").rmtree(directory, ignore_errors=True))
        path = directory / "step_01.png"
        path.write_bytes(PNG)

        body, content_type = screenshots.multipart("file", path, boundary="BOUND")

        self.assertEqual(content_type, "multipart/form-data; boundary=BOUND")
        self.assertIn(b'name="file"; filename="step_01.png"', body)
        self.assertIn(b"Content-Type: image/png", body)
        self.assertTrue(body.startswith(b"--BOUND\r\n"))
        self.assertTrue(body.endswith(b"\r\n--BOUND--\r\n"))
        self.assertIn(PNG, body)

    def test_the_published_name_can_differ_from_the_file_name(self):
        directory = Path(tempfile.mkdtemp())
        self.addCleanup(lambda: __import__("shutil").rmtree(directory, ignore_errors=True))
        path = directory / "step_01.png"
        path.write_bytes(PNG)

        body, _ = screenshots.multipart("file", path, "smoke-1--step_01.png", boundary="B")

        self.assertIn(b'filename="smoke-1--step_01.png"', body)

    def test_non_image_suffix_is_not_uploaded(self):
        directory = Path(tempfile.mkdtemp())
        self.addCleanup(lambda: __import__("shutil").rmtree(directory, ignore_errors=True))
        text = directory / "report.json"
        text.write_text("{}")
        uploader = screenshots.Uploader("http://127.0.0.1:1/api/upload/x", log=lambda _: None)
        self.assertFalse(uploader.upload(text))


class SessionTests(StoreTestCase):
    def test_create_session_returns_the_gallery_urls(self):
        document = screenshots.create_session(self.base, "run-42", log=lambda _: None)
        self.assertEqual(document["session_id"], "run-42")
        self.assertTrue(document["upload_url"].endswith("/api/upload/run-42"))
        self.assertTrue(document["view_url"].endswith("/view/run-42"))
        self.assertEqual(json.loads(self.recorder.requests[0]["body"])["session_id"], "run-42")

    def test_the_router_needs_the_origin_on_a_post(self):
        # Without it the studio router answers 403 `no_access`, before Flask sees the request.
        screenshots.create_session(self.base, "run-47", log=lambda _: None)
        self.assertEqual(self.recorder.requests[0]["origin"], self.base)

    def test_the_servers_http_urls_are_rebased_on_the_callers_scheme(self):
        document = screenshots.create_session(self.base, "run-48", log=lambda _: None)
        for key in ("upload_url", "view_url", "files_url"):
            self.assertTrue(document[key].startswith(self.base + "/"), document[key])

    def test_a_cold_start_is_retried(self):
        self.recorder.fail_first = 1
        document = screenshots.create_session(self.base, "run-43", backoff=0.01, log=lambda _: None)
        self.assertIsNotNone(document)
        self.assertEqual(len(self.recorder.requests), 2)

    def test_a_rejected_session_id_is_not_retried(self):
        self.recorder.status_override = 400
        self.assertIsNone(screenshots.create_session(self.base, "bad/id", backoff=0.01, log=lambda _: None))
        self.assertEqual(len(self.recorder.requests), 1)


class UploadTests(StoreTestCase):
    def setUp(self):
        super().setUp()
        self.directory = self.tmpdir()
        self.document = screenshots.create_session(self.base, "run-44", log=lambda _: None)

    def uploader(self, **overrides):
        options = dict(log=lambda _: None, backoff=0.01)
        options.update(overrides)
        return screenshots.Uploader(self.document["upload_url"], self.document["view_url"], **options)

    def test_upload_posts_one_file_and_records_it(self):
        path = self.directory / "step_01.png"
        path.write_bytes(PNG)
        uploader = self.uploader()

        self.assertTrue(uploader.upload(path))

        self.assertEqual(uploader.uploaded, ["step_01.png"])
        post = self.recorder.requests[-1]
        self.assertTrue(post["path"].endswith("/api/upload/run-44"))
        self.assertEqual(post["origin"], self.base)
        self.assertTrue(post["type"].startswith("multipart/form-data; boundary="))
        self.assertIn(PNG, post["body"])

    def test_a_500_is_retried_and_the_file_still_lands(self):
        self.recorder.fail_first = 1
        path = self.directory / "step_02.png"
        path.write_bytes(PNG)
        uploader = self.uploader()

        self.assertTrue(uploader.upload(path))
        self.assertEqual(len([r for r in self.recorder.requests if "upload" in r["path"]]), 2)

    def test_a_rejected_file_fails_without_retrying(self):
        self.recorder.status_override = 400
        path = self.directory / "step_03.png"
        path.write_bytes(PNG)
        uploader = self.uploader()

        self.assertFalse(uploader.upload(path))
        self.assertEqual(uploader.failed, ["step_03.png"])
        self.assertEqual(len([r for r in self.recorder.requests if "upload" in r["path"]]), 1)

    def test_an_unreachable_store_never_raises(self):
        uploader = screenshots.Uploader(
            "http://127.0.0.1:9/api/upload/none", retries=2, timeout=1, backoff=0.01, log=lambda _: None
        )
        path = self.directory / "step_04.png"
        path.write_bytes(PNG)
        self.assertFalse(uploader.upload(path))


class WatcherTests(StoreTestCase):
    def test_sweep_publishes_only_new_images_in_name_order(self):
        directory = self.tmpdir()
        (directory / "step_02.png").write_bytes(PNG)
        (directory / "step_01.png").write_bytes(PNG)
        (directory / "report.json").write_text("{}")
        document = screenshots.create_session(self.base, "run-45", log=lambda _: None)
        uploader = screenshots.Uploader(document["upload_url"], log=lambda _: None)

        watcher = screenshots.DirectoryWatcher(directory, uploader, interval=0.05)
        watcher.sweep()
        self.assertEqual(uploader.uploaded, ["step_01.png", "step_02.png"])

        # A step that lands while the scenario is still running is picked up on the next sweep,
        # and an already-published file is not posted twice.
        (directory / "step_03.png").write_bytes(PNG)
        watcher.sweep()
        self.assertEqual(uploader.uploaded, ["step_01.png", "step_02.png", "step_03.png"])

    def test_the_watcher_names_the_file_after_its_scenario(self):
        # Both scenarios write `step_01.png`; the gallery is a flat directory, so without the
        # prefix the second scenario would overwrite the first.
        directory = self.tmpdir()
        (directory / "step_01.png").write_bytes(PNG)
        document = screenshots.create_session(self.base, "run-49", log=lambda _: None)
        uploader = screenshots.Uploader(document["upload_url"], log=lambda _: None)

        screenshots.DirectoryWatcher(directory, uploader, prefix="smoke-1").sweep()

        self.assertEqual(uploader.uploaded, ["smoke-1--step_01.png"])

    def test_upload_paths_keeps_the_scenario_folder_in_the_name(self):
        directory = self.tmpdir()
        (directory / "scenario-a").mkdir()
        (directory / "scenario-b").mkdir()
        (directory / "scenario-a" / "step_01.png").write_bytes(PNG)
        (directory / "scenario-b" / "step_01.png").write_bytes(PNG)
        (directory / "final-state.png").write_bytes(PNG)
        document = screenshots.create_session(self.base, "run-46", log=lambda _: None)
        uploader = screenshots.Uploader(document["upload_url"], log=lambda _: None)

        self.assertEqual(screenshots.upload_paths(uploader, [directory]), 3)
        self.assertEqual(
            uploader.uploaded,
            ["final-state.png", "scenario-a--step_01.png", "scenario-b--step_01.png"],
        )

    def test_upload_paths_does_not_post_one_name_twice(self):
        directory = self.tmpdir()
        (directory / "launcher.png").write_bytes(PNG)
        document = screenshots.create_session(self.base, "run-50", log=lambda _: None)
        uploader = screenshots.Uploader(document["upload_url"], log=lambda _: None)

        # The sweep passes the artifacts root and the launcher picture it already contains.
        screenshots.upload_paths(uploader, [directory, directory / "launcher.png"])

        self.assertEqual(uploader.uploaded, ["launcher.png"])


if __name__ == "__main__":  # pragma: no cover
    unittest.main()
