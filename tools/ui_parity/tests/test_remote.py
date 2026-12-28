"""The live preview runs on GitHub Actions; this Flask app only finds and proxies the tunnels.

Two boundaries are worth testing away from a runner:

- `gh` is the discovery channel. Each live job publishes its tunnel as an artifact the moment it
  exists, so `RemoteSessions` has to read the newest in-progress run, download that artifact, and
  distinguish "still booting" from "nothing is running" without a second API call.
- The runner speaks a small HTTP contract (`/api/live/state`, `/live/shot.png`,
  `/api/live/<action>`). `TunnelDevice` is the client, so the test serves the real preview app
  with a stand-in device and drives it over a real socket.
"""

from __future__ import annotations

import json
import threading
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from werkzeug.serving import make_server

from tools.ui_parity import preview as parity_preview
from tools.ui_parity import remote as parity_remote
from tools.ui_parity.live import TunnelDevice

PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 32


class FakeGh:
    """`gh` as a call log: the runs API, cancel and dispatch answers are canned.

    Discovery goes through `gh api repos/<slug>/actions/runs`, not `gh run list --workflow`,
    because the latter resolves the file against the default branch and 404s for a workflow
    that only exists on a feature branch.
    """

    def __init__(self, runs=None, error: Exception | None = None, dispatch_error: Exception | None = None) -> None:
        self.calls: list[tuple[str, ...]] = []
        self.runs = runs or []
        self.error = error
        self.dispatch_error = dispatch_error

    def __call__(self, *args: str, **kwargs) -> str:
        self.calls.append(tuple(args))
        if self.error is not None:
            raise self.error
        if args[:1] == ("api",):
            return json.dumps({"total_count": len(self.runs), "workflow_runs": self.runs})
        if args[:2] == ("repo", "view"):
            return "deniskipeles/apex-client-divkit"
        if args[:2] == ("run", "cancel"):
            return ""
        if args[:2] == ("workflow", "run"):
            if self.dispatch_error is not None:
                raise self.dispatch_error
            return ""
        raise AssertionError(f"unexpected gh call: {args}")

    def calls_matching(self, *prefix: str) -> list[tuple[str, ...]]:
        return [call for call in self.calls if call[: len(prefix)] == prefix]

    def api_queries(self) -> list[str]:
        return [call[1] for call in self.calls if call[:1] == ("api",)]


def downloader_for(urls: dict[int, str], errors: dict[int, str] | None = None):
    """`gh run download` as a file write, so the URL parser is exercised on real bytes."""

    def download(run_id: int, artifact: str, target: Path) -> None:
        if errors and run_id in errors:
            raise RuntimeError(errors[run_id])
        url = urls.get(run_id)
        if not url:
            raise RuntimeError(f"no artifact {artifact} for run {run_id}")
        (target / "live-url.txt").write_text(url + "\n", encoding="utf-8")

    return download


WORKFLOW_PATH = ".github/workflows/ios-live-device.yml"


def in_progress(run_id: int = 42, workflow: str = "ios") -> dict:
    """One entry of the runs API's `workflow_runs`, which is what `_discover` reads."""
    return {
        "id": run_id,
        "status": "in_progress",
        "conclusion": "",
        "created_at": "2026-12-28T00:00:00Z",
        "path": f".github/workflows/{workflow}-live-device.yml",
        "html_url": f"https://github.com/o/r/actions/runs/{run_id}",
    }


class DiscoveryTests(unittest.TestCase):
    def test_status_reads_the_tunnel_the_run_published(self):
        gh = FakeGh(runs=[in_progress()])
        sessions = parity_remote.RemoteSessions(
            runner=gh,
            downloader=downloader_for({42: "https://brave-fox-12.trycloudflare.com"}),
        )
        session = sessions.status("ios")
        self.assertEqual(session.state, "live")
        self.assertEqual(session.url, "https://brave-fox-12.trycloudflare.com")
        self.assertEqual(session.run_id, 42)
        self.assertEqual(gh.api_queries(), ["repos/deniskipeles/apex-client-divkit/actions/runs?per_page=50"])

    def test_a_published_tunnel_is_cached_for_its_run(self):
        gh = FakeGh(runs=[in_progress(workflow="android")])
        downloads = []

        def download(run_id: int, artifact: str, target: Path) -> None:
            downloads.append((run_id, artifact))
            (target / "live-url.txt").write_text("https://one.trycloudflare.com")

        sessions = parity_remote.RemoteSessions(runner=gh, downloader=download)
        sessions.status("android")
        before = len(gh.calls)
        sessions.status("android")
        # The hub polls every few seconds; a cached session must not cost a `gh` call.
        self.assertEqual(len(gh.calls), before)
        # A forced re-read asks `gh` again but reuses the URL, which belongs to the run id.
        sessions.status("android", force=True)
        self.assertEqual(downloads, [(42, "android-live-url")])

    def test_a_run_that_has_not_published_its_tunnel_reads_as_starting(self):
        gh = FakeGh(runs=[in_progress()])
        sessions = parity_remote.RemoteSessions(
            runner=gh,
            downloader=downloader_for({}, errors={42: "artifact not found"}),
        )
        session = sessions.status("ios")
        self.assertEqual(session.state, "starting")
        self.assertIsNone(session.url)
        self.assertEqual(session.run_id, 42)

    def test_a_queued_run_is_not_mistaken_for_a_live_one(self):
        gh = FakeGh(runs=[{**in_progress(7), "status": "queued"}])
        session = parity_remote.RemoteSessions(runner=gh, downloader=downloader_for({})).status("ios")
        self.assertEqual(session.state, "queued")

    def test_a_restart_in_flight_reads_as_queued_not_as_the_cancelling_run(self):
        gh = FakeGh(runs=[{**in_progress(8), "status": "queued"}, in_progress(7)])
        sessions = parity_remote.RemoteSessions(
            runner=gh, downloader=downloader_for({7: "https://old.trycloudflare.com"})
        )
        session = sessions.status("ios")
        self.assertEqual(session.state, "queued")
        self.assertEqual(session.run_id, 8)
        self.assertIsNone(session.url)

    def test_no_run_at_all_reads_as_idle(self):
        session = parity_remote.RemoteSessions(runner=FakeGh(runs=[])).status("ios")
        self.assertEqual(session.state, "idle")
        self.assertIsNone(session.run_id)

    def test_gh_failing_is_reported_instead_of_raised(self):
        gh = FakeGh(error=RuntimeError("gh is not authenticated"))
        session = parity_remote.RemoteSessions(runner=gh).status("android")
        self.assertEqual(session.state, "error")
        self.assertIn("not authenticated", session.detail)

    def test_only_this_workflows_runs_are_considered(self):
        # The runs API answers every workflow in the repo; another one's in-progress run must
        # not be mistaken for this side's session.
        gh = FakeGh(runs=[in_progress(9, workflow="android"), in_progress(8)])
        session = parity_remote.RemoteSessions(
            runner=gh, downloader=downloader_for({8: "https://mine.trycloudflare.com"})
        ).status("ios")
        self.assertEqual(session.run_id, 8)
        self.assertEqual(session.url, "https://mine.trycloudflare.com")

    def test_a_failed_run_is_named_instead_of_reading_as_idle(self):
        # This is the state that read as "booting" then silently "idle": the run ended and its
        # tunnel never appeared, so the pane has to say why and link the run.
        failed = {**in_progress(5), "status": "completed", "conclusion": "failure"}
        session = parity_remote.RemoteSessions(runner=FakeGh(runs=[failed])).status("ios")
        self.assertEqual(session.state, "failed")
        self.assertEqual(session.conclusion, "failure")
        self.assertEqual(session.run_url, "https://github.com/o/r/actions/runs/5")
        self.assertIn("failure", parity_remote.RemoteLive.why(session))

    def test_a_branch_session_is_discoverable_before_it_is_merged(self):
        gh = FakeGh(runs=[in_progress(4)])
        parity_remote.RemoteSessions(runner=gh, downloader=downloader_for({}), ref="feature").status("ios")
        self.assertIn("&branch=feature", gh.api_queries()[0])

    def test_a_regional_quick_tunnel_host_is_read(self):
        # cloudflared now answers `<name>.z1.trycloudflare.com`; a one-label regex parsed the
        # artifact as "no tunnel yet" and the workflow failed its own serve step.
        self.assertEqual(
            parity_remote.parse_url("https://weddings-slides-telephone-maker.z1.trycloudflare.com\n"),
            "https://weddings-slides-telephone-maker.z1.trycloudflare.com",
        )
        self.assertEqual(
            parity_remote.parse_url("https://plain-name.trycloudflare.com"),
            "https://plain-name.trycloudflare.com",
        )

    def test_the_artifact_name_is_the_workflows(self):
        self.assertEqual(parity_remote.URL_ARTIFACT["ios"], "ios-live-url")
        self.assertEqual(parity_remote.URL_ARTIFACT["android"], "android-live-url")


class CommandTests(unittest.TestCase):
    def test_stop_cancels_the_live_run(self):
        gh = FakeGh(runs=[in_progress(42)])
        sessions = parity_remote.RemoteSessions(
            runner=gh, downloader=downloader_for({42: "https://one.trycloudflare.com"})
        )
        session = sessions.stop("ios")
        self.assertEqual(session.state, "stopping")
        self.assertEqual(gh.calls_matching("run", "cancel"), [("run", "cancel", "42")])

    def test_stop_with_nothing_running_does_not_call_gh(self):
        gh = FakeGh(runs=[])
        session = parity_remote.RemoteSessions(runner=gh).stop("android")
        self.assertEqual(session.state, "idle")
        self.assertEqual(gh.calls_matching("run", "cancel"), [])

    def test_restart_dispatches_the_workflow_with_the_window(self):
        gh = FakeGh(runs=[])
        sessions = parity_remote.RemoteSessions(runner=gh, minutes=60)
        session = sessions.restart("android")
        self.assertEqual(session.state, "queued")
        self.assertEqual(
            gh.calls_matching("workflow", "run"),
            [("workflow", "run", "android-live-device.yml", "-f", "live_minutes=60")],
        )

    def test_restart_dispatches_the_branch_that_is_being_followed(self):
        gh = FakeGh(runs=[])
        parity_remote.RemoteSessions(runner=gh, ref="live-device-preview").restart("ios")
        self.assertEqual(
            gh.calls_matching("workflow", "run"),
            [("workflow", "run", "ios-live-device.yml", "--ref", "live-device-preview")],
        )

    def test_a_workflow_missing_from_the_default_branch_says_how_to_fix_it(self):
        # GitHub only dispatches a workflow registered on the default branch; a brand-new file
        # on a feature branch answers 404, and that 404 is not something Restart can retry past.
        gh = FakeGh(
            runs=[],
            dispatch_error=RuntimeError(
                "HTTP 404: workflow android-live-device.yml not found on the default branch"
            ),
        )
        with self.assertRaises(RuntimeError) as caught:
            parity_remote.RemoteSessions(runner=gh).restart("android")
        self.assertIn("merge it once", str(caught.exception))

    def test_restart_without_a_window_leaves_the_workflow_default(self):
        gh = FakeGh(runs=[])
        parity_remote.RemoteSessions(runner=gh).restart("ios")
        self.assertEqual(gh.calls_matching("workflow", "run"), [("workflow", "run", "ios-live-device.yml")])

    def test_a_restart_forgets_the_old_tunnel(self):
        gh = FakeGh(runs=[in_progress(1)])
        sessions = parity_remote.RemoteSessions(
            runner=gh, downloader=downloader_for({1: "https://one.trycloudflare.com"})
        )
        live = parity_remote.RemoteLive(sessions)
        first = live.device("ios")
        gh.runs = [in_progress(2)]
        sessions.downloader = downloader_for({2: "https://two.trycloudflare.com"})
        live.restart("ios")
        second = live.device("ios")
        self.assertNotEqual(first.base_url, second.base_url)
        self.assertEqual(second.base_url, "https://two.trycloudflare.com")

    def test_an_idle_side_explains_how_to_start_it(self):
        live = parity_remote.RemoteLive(parity_remote.RemoteSessions(runner=FakeGh(runs=[])))
        with self.assertRaises(RuntimeError) as caught:
            live.device("ios")
        self.assertIn("Restart", str(caught.exception))


class FakeDevice:
    """A runner's device: the three calls the preview's own `/live` surface answers."""

    def __init__(self) -> None:
        self.actions: list[tuple[str, dict]] = []

    def state(self) -> dict:
        return {"width": 8, "height": 24, "at": "now", "bytes": len(PNG), "serial": "fake", "last": None, "error": None}

    def shot(self) -> tuple[bytes, str]:
        return PNG, "now"

    def act(self, action: str, **kwargs) -> dict:
        if action == "nope":
            raise ValueError("unknown action 'nope'")
        self.actions.append((action, kwargs))
        return {"ok": True, "action": {"action": action}, "at": "now", "width": 8, "height": 24,
                "shot": "/live/shot.png?t=1"}


class Serve:
    """A real HTTP server around the preview app, so `TunnelDevice` is not tested against a stub."""

    def __init__(self, app) -> None:
        self.server = make_server("127.0.0.1", 0, app, threaded=True)
        self.url = f"http://127.0.0.1:{self.server.server_port}"
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)

    def __enter__(self):
        self.thread.start()
        return self

    def __exit__(self, *exc):
        self.server.shutdown()
        self.thread.join(timeout=5)


class TunnelContractTests(unittest.TestCase):
    def test_state_shot_and_actions_round_trip_through_a_real_server(self):
        device = FakeDevice()
        with TemporaryDirectory() as tmp, Serve(parity_preview.create_app(Path(tmp), device=device)) as runner:
            tunnel = TunnelDevice(runner.url)
            self.assertEqual(tunnel.state()["width"], 8)
            self.assertEqual(tunnel.shot()[0], PNG)
            result = tunnel.act("tap", x=1, y=2)
            self.assertTrue(result["ok"])
            # The runner's own frame path must not leak into the proxy's page.
            self.assertNotIn("shot", result)
        self.assertEqual(device.actions, [("tap", {"x": 1, "y": 2})])

    def test_a_refused_action_surfaces_the_runners_reason(self):
        with TemporaryDirectory() as tmp, Serve(parity_preview.create_app(Path(tmp), device=FakeDevice())) as runner:
            with self.assertRaises(RuntimeError) as caught:
                TunnelDevice(runner.url).act("nope")
        self.assertIn("unknown action", str(caught.exception))

    def test_a_dead_tunnel_is_a_failure_not_an_empty_frame(self):
        with self.assertRaises(RuntimeError) as caught:
            TunnelDevice("http://127.0.0.1:9", timeout=2).state()
        self.assertIn("127.0.0.1:9", str(caught.exception))


class FakeRemote:
    """`RemoteLive` without `gh`: both sides already live on a fixed tunnel."""

    def __init__(self) -> None:
        self.calls: list[tuple[str, str]] = []
        self.devices = {side: FakeDevice() for side in parity_remote.SIDES}

    def session(self, side: str) -> parity_remote.Session:
        return parity_remote.Session(
            side=side, state="live", run_id=11, url=f"https://{side}.trycloudflare.com"
        )

    def device(self, side: str) -> FakeDevice:
        return self.devices[side]

    def stop(self, side: str) -> parity_remote.Session:
        self.calls.append(("stop", side))
        return parity_remote.Session(side=side, state="stopping", run_id=11)

    def restart(self, side: str) -> parity_remote.Session:
        self.calls.append(("restart", side))
        return parity_remote.Session(side=side, state="queued")

    def invalidate(self, side: str) -> None:
        self.calls.append(("invalidate", side))


class RemoteHubTests(unittest.TestCase):
    def setUp(self):
        self.remote = FakeRemote()
        self.tmp = TemporaryDirectory()
        self.app = parity_preview.create_app(Path(self.tmp.name), remote=self.remote)
        self.client = self.app.test_client()

    def tearDown(self):
        self.tmp.cleanup()

    def test_the_hub_offers_both_sides_and_their_controls(self):
        page = self.client.get("/live")
        self.assertEqual(page.status_code, 200)
        body = page.get_data(as_text=True)
        for text in ("iOS simulator", "Android emulator", "Stop", "Restart",
                     "https://ios.trycloudflare.com", "/live/ios", "/live/android"):
            self.assertIn(text, body)

    def test_a_side_page_is_bound_to_that_sides_routes(self):
        page = self.client.get("/live/ios")
        self.assertEqual(page.status_code, 200)
        body = page.get_data(as_text=True)
        self.assertIn('src="/live/ios/shot.png"', body)
        self.assertIn('"/api/live/ios/"', body)
        self.assertNotIn("/api/live/android/", body)

    def test_the_side_frame_and_state_are_proxied(self):
        self.assertEqual(self.client.get("/api/live/ios/state").get_json()["width"], 8)
        shot = self.client.get("/live/ios/shot.png")
        self.assertEqual(shot.status_code, 200)
        self.assertEqual(shot.data, PNG)

    def test_a_press_is_forwarded_and_answered_with_the_local_frame(self):
        answer = self.client.post("/api/live/android/tap", json={"x": 3, "y": 4})
        self.assertEqual(answer.status_code, 200)
        self.assertTrue(answer.get_json()["shot"].startswith("/live/android/shot.png"))
        self.assertEqual(self.remote.devices["android"].actions, [("tap", {"x": 3, "y": 4})])

    def test_stop_and_restart_go_through_the_remote_controller(self):
        self.assertEqual(self.client.post("/api/remote/ios/stop").status_code, 200)
        self.assertEqual(self.client.post("/api/remote/android/restart").status_code, 200)
        self.assertEqual(self.remote.calls, [("stop", "ios"), ("restart", "android")])

    def test_status_reports_both_sides(self):
        payload = self.client.get("/api/remote/status").get_json()
        self.assertEqual({side: payload[side]["state"] for side in ("ios", "android")},
                         {"ios": "live", "android": "live"})

    def test_an_unknown_side_is_404(self):
        self.assertEqual(self.client.get("/live/desktop").status_code, 404)
        self.assertEqual(self.client.post("/api/remote/desktop/restart").status_code, 404)

    def test_a_dead_side_renders_the_page_not_a_500(self):
        class DeadRemote(FakeRemote):
            def device(self, side):
                raise RuntimeError("no live ios session — press Restart to start one")

        app = parity_preview.create_app(Path(self.tmp.name), remote=DeadRemote())
        page = app.test_client().get("/live/ios")
        self.assertEqual(page.status_code, 200)
        self.assertIn("press Restart", page.get_data(as_text=True))


if __name__ == "__main__":
    unittest.main()
