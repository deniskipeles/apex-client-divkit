"""Offline tests for the drive publisher.

A fake ApexKit answers on a loopback socket with the real contract —
`POST /api/v1/storage/upload -> {id, url, filename}`, `GET /api/v1/auth/me`, and a file route
that serves the uploaded bytes — so the multipart framing, the token, the ledger and the retry
path are exercised over an actual socket, no mocks.

    python3 -m unittest discover -s tools/ios_ui_debug/tests -t .
"""

from __future__ import annotations

import json
import re
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from tools.ios_ui_debug import drive

PNG = b"\x89PNG\r\n\x1a\n" + b"0" * 32
TOKEN = "test-token"


class Drive:
    """The fake ApexKit: what it saw, what it stored, and how it should misbehave."""

    def __init__(self) -> None:
        self.requests: list[dict] = []
        self.files: dict[str, bytes] = {}
        self.fail_first = 0
        self.upload_status = 200
        self.me_status = 200
        self.tenant_urls = False


class Handler(BaseHTTPRequestHandler):
    state: Drive

    def log_message(self, *_args):
        pass

    def _json(self, code: int, document: dict) -> None:
        body = json.dumps(document).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _authorised(self) -> bool:
        return self.headers.get("Authorization") == f"Bearer {TOKEN}"

    @property
    def route(self) -> str:
        """The path ApexKit routes on: a tenant base carries its own `/tenant/<id>` prefix."""
        path = self.path
        if path.startswith("/tenant/"):
            _, _, rest = path.partition("/tenant/")
            path = "/" + rest.partition("/")[2]
        return path

    def do_GET(self):  # noqa: N802 - http.server's API
        self.state.requests.append({"method": "GET", "path": self.path,
                                    "auth": self.headers.get("Authorization", "")})
        if self.route == "/api/v1/auth/me":
            if not self._authorised():
                self._json(401, {"error": "Unauthorized", "message": "Login required"})
                return
            self._json(self.state.me_status, {"id": 1, "email": "admin@apexkit.io", "role": "admin"})
            return
        if self.route.startswith("/api/v1/storage/file/"):
            name = self.route.rsplit("/", 1)[-1].split("?")[0]
            body = self.state.files.get(name)
            if body is None:
                self._json(404, {"error": "Not Found"})
                return
            self.send_response(200)
            self.send_header("Content-Type", "image/png")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        self._json(404, {"error": "Not Found"})

    def do_POST(self):  # noqa: N802 - http.server's API
        length = int(self.headers.get("Content-Length") or 0)
        body = self.rfile.read(length)
        self.state.requests.append({"method": "POST", "path": self.path, "body": body,
                                    "type": self.headers.get("Content-Type", ""),
                                    "auth": self.headers.get("Authorization", "")})
        if self.route != "/api/v1/storage/upload":
            self._json(404, {"error": "Not Found"})
            return
        if self.state.fail_first > 0:
            self.state.fail_first -= 1
            self._json(500, {"error": "cold start"})
            return
        if self.state.upload_status != 200:
            self._json(self.state.upload_status, {"error": "rejected"})
            return
        if not self._authorised():
            self._json(401, {"error": "Unauthorized", "message": "Login required"})
            return
        name = re.search(rb'filename="([^"]+)"', body)
        original = name.group(1).decode() if name else "unnamed"
        stored = f"{abs(hash(original)):032x}.png"
        self.state.files[stored] = PNG
        # ApexKit keeps the posted filename as `original_name` and stores a UUID.
        # A real tenant answers its own prefix; the root path is what a single-tenant instance
        # returns, so both shapes are covered.
        prefix = "/tenant/t1" if self.state.tenant_urls else ""
        self._json(200, {"id": len(self.state.files), "url": f"{prefix}/api/v1/storage/file/{stored}",
                         "filename": stored, "original_name": original})


class DriveTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.state = Drive()
        Handler.state = cls.state
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()
        cls.base = f"http://127.0.0.1:{cls.server.server_address[1]}"

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()

    def setUp(self):
        self.state.requests.clear()
        self.state.files.clear()
        self.state.fail_first = 0
        self.state.upload_status = 200
        self.state.me_status = 200
        self.directory = Path(tempfile.mkdtemp())
        self.addCleanup(lambda: __import__("shutil").rmtree(self.directory, ignore_errors=True))

    def client(self, **kwargs) -> drive.DriveClient:
        return drive.DriveClient(self.base, TOKEN, backoff=0.0, log=lambda _: None, **kwargs)

    # -- token -------------------------------------------------------------
    def test_me_reports_the_account_behind_the_token(self):
        self.assertEqual(self.client().me()["email"], "admin@apexkit.io")

    def test_me_is_none_without_a_token_and_does_not_call_the_server(self):
        self.assertIsNone(drive.DriveClient(self.base, "", log=lambda _: None).me())
        self.assertEqual(self.state.requests, [])

    def test_a_rejected_token_is_not_retried(self):
        state = self.state
        state.me_status = 401
        try:
            self.assertIsNone(self.client().me())
        finally:
            state.me_status = 200
        self.assertEqual(len(state.requests), 1)

    # -- upload ------------------------------------------------------------
    def test_upload_posts_the_file_under_its_published_name(self):
        path = self.directory / "step_01.png"
        path.write_bytes(PNG)

        self.assertTrue(self.client().upload(path, "smoke-1--step_01.png"))

        request = self.state.requests[0]
        self.assertEqual(request["method"], "POST")
        self.assertEqual(request["path"], "/api/v1/storage/upload")
        self.assertEqual(request["auth"], f"Bearer {TOKEN}")
        self.assertTrue(request["type"].startswith("multipart/form-data; boundary="))
        self.assertIn(b'name="file"; filename="smoke-1--step_01.png"', request["body"])
        self.assertIn(b"Content-Type: image/png", request["body"])

    def test_a_tenant_upload_resolves_to_the_tenant_path(self):
        client = drive.DriveClient(self.base + "/tenant/t1", TOKEN, backoff=0.0, log=lambda _: None)
        path = self.directory / "step_01.png"
        path.write_bytes(PNG)
        self.state.tenant_urls = True
        try:
            client.upload(path, "step_01.png")
        finally:
            self.state.tenant_urls = False
        entry = client.entries[0]
        self.assertTrue(entry["url"].startswith(self.base + "/tenant/t1/api/v1/storage/file/"))
        self.assertEqual(entry["url"].count("/tenant/t1"), 1)

    def test_upload_returns_an_absolute_url_on_the_drive(self):
        client = self.client()
        path = self.directory / "step_01.png"
        path.write_bytes(PNG)

        client.upload(path, "smoke-1--step_01.png")

        entry = client.entries[0]
        self.assertTrue(entry["url"].startswith(self.base + "/api/v1/storage/file/"))
        self.assertEqual(entry["name"], "smoke-1--step_01.png")
        with __import__("urllib.request").request.urlopen(entry["url"], timeout=10) as response:
            self.assertEqual(response.read(), PNG)

    def test_the_ledger_is_written_and_reloaded(self):
        ledger = self.directory / "shots.json"
        path = self.directory / "step_01.png"
        path.write_bytes(PNG)
        self.client(ledger=ledger).upload(path, "smoke-1--step_01.png")

        entries = drive.load_ledger(ledger)
        self.assertEqual([entry["name"] for entry in entries], ["smoke-1--step_01.png"])
        self.assertEqual(json.loads(ledger.read_text())["base_url"], self.base)

    def test_a_published_name_is_not_posted_twice(self):
        ledger = self.directory / "shots.json"
        path = self.directory / "step_01.png"
        path.write_bytes(PNG)
        self.client(ledger=ledger).upload(path, "smoke-1--step_01.png")
        before = len(self.state.files)

        self.assertFalse(self.client(ledger=ledger).upload(path, "smoke-1--step_01.png"))

        self.assertEqual(len(self.state.files), before)
        self.assertEqual(len(self.state.requests), 1)

    def test_a_cold_start_is_retried(self):
        client = drive.DriveClient(self.base, TOKEN, retries=3, backoff=0.0, log=lambda _: None)
        self.state.fail_first = 2
        path = self.directory / "step_01.png"
        path.write_bytes(PNG)

        self.assertTrue(client.upload(path, "step_01.png"))
        self.assertEqual(len(self.state.requests), 3)

    def test_a_rejected_upload_fails_softly(self):
        logs: list[str] = []
        client = drive.DriveClient(self.base, TOKEN, backoff=0.0, log=logs.append)
        self.state.upload_status = 413
        path = self.directory / "step_01.png"
        path.write_bytes(PNG)

        self.assertFalse(client.upload(path, "step_01.png"))

        self.assertEqual(client.failed, ["step_01.png"])
        self.assertEqual(len(self.state.requests), 1, "a 413 must not be retried")
        self.assertTrue(any("413" in line for line in logs))

    def test_a_non_image_is_ignored(self):
        path = self.directory / "notes.txt"
        path.write_bytes(b"hello")
        self.assertFalse(self.client().upload(path))
        self.assertEqual(self.state.requests, [])

    # -- publishing a tree ---------------------------------------------------
    def test_publish_keeps_the_scenario_folder_in_the_name(self):
        root = self.directory / "artifacts"
        (root / "smoke-1").mkdir(parents=True)
        (root / "smoke-1" / "step_01.png").write_bytes(PNG)
        (root / "hub-1").mkdir()
        (root / "hub-1" / "step_01.png").write_bytes(PNG)
        client = self.client()

        self.assertEqual(drive.publish(client, [root]), 2)

        self.assertEqual([entry["name"] for entry in client.entries],
                         ["hub-1--step_01.png", "smoke-1--step_01.png"])

    def test_publish_prefix_groups_one_scenario(self):
        (self.directory / "step_01.png").write_bytes(PNG)
        client = self.client()

        drive.publish(client, [self.directory / "step_01.png"], prefix="smoke-1")

        self.assertEqual([entry["name"] for entry in client.entries], ["smoke-1--step_01.png"])

    def test_publish_deduplicates_by_published_name(self):
        (self.directory / "launcher.png").write_bytes(PNG)
        client = self.client()

        drive.publish(client, [self.directory, self.directory / "launcher.png"])

        self.assertEqual([entry["name"] for entry in client.entries], ["launcher.png"])

    # -- gallery -------------------------------------------------------------
    def test_markdown_links_a_thumbnail_inside_the_full_frame(self):
        entries = [{"name": "smoke-1--step_01.png",
                    "url": "https://drive.test/api/v1/storage/file/a.png"}]

        block = drive.markdown(entries, thumb="360x")

        self.assertIn("[![step_01.png]"
                      "(https://drive.test/api/v1/storage/file/a.png?thumb=360x&format=webp)]"
                      "(https://drive.test/api/v1/storage/file/a.png)", block)

    def test_markdown_keeps_the_query_it_already_has(self):
        entries = [{"name": "x.png", "url": "https://drive.test/f/a.png?v=2"}]
        self.assertIn("a.png?v=2&thumb=360x&format=webp", drive.markdown(entries))

    def test_markdown_groups_by_scenario_and_puts_run_last(self):
        entries = [
            {"name": "launcher.png", "url": "https://drive.test/f/l.png"},
            {"name": "smoke-1--step_02.png", "url": "https://drive.test/f/2.png"},
            {"name": "smoke-1--step_01.png", "url": "https://drive.test/f/1.png"},
        ]

        block = drive.markdown(entries)
        headings = [line for line in block.splitlines() if line.startswith("**")]

        self.assertEqual(headings, ["**smoke-1** — 2 shots", "**run** — 1 shot"])
        self.assertLess(block.index("step_01.png"), block.index("step_02.png"))

    def test_markdown_of_nothing_is_empty(self):
        self.assertEqual(drive.markdown([]), "")

    def test_a_tenant_response_url_is_not_doubled(self):
        base = "https://host.test/tenant/apexkit-drive"
        returned = "/tenant/apexkit-drive/api/v1/storage/file/a.png"
        self.assertEqual(drive.resolve_url(base, returned, "a.png"), f"https://host.test{returned}")

    def test_a_root_relative_url_joins_the_origin(self):
        self.assertEqual(
            drive.resolve_url("https://host.test/tenant/x", "/api/v1/storage/file/a.png", "a.png"),
            "https://host.test/api/v1/storage/file/a.png",
        )

    def test_an_absolute_url_is_kept(self):
        self.assertEqual(drive.resolve_url("https://host.test", "https://cdn.test/a.png", "a.png"),
                         "https://cdn.test/a.png")

    def test_a_missing_url_falls_back_to_the_file_route(self):
        self.assertEqual(drive.resolve_url("https://host.test/tenant/x", None, "a.png"),
                         "https://host.test/tenant/x/api/v1/storage/file/a.png")

    def test_file_url_percent_encodes_the_name(self):
        self.assertEqual(
            drive.file_url("https://drive.test/", "a b.png"),
            "https://drive.test/api/v1/storage/file/a%20b.png",
        )


class LedgerTest(unittest.TestCase):
    def test_a_missing_ledger_is_empty(self):
        self.assertEqual(drive.load_ledger(Path("/nonexistent/shots.json")), [])

    def test_a_corrupt_ledger_is_empty(self):
        directory = tempfile.mkdtemp()
        path = Path(directory) / "shots.json"
        path.write_text("{not json")
        self.assertEqual(drive.load_ledger(path), [])


if __name__ == "__main__":  # pragma: no cover
    unittest.main()
