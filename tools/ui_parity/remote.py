"""Find the live-device run behind each side, stop it, or start another.

A hosted runner has no inbound network, so each live job opens a Cloudflare quick tunnel and
publishes the URL as a `<side>-live-url` artifact the moment the tunnel answers. An artifact is
downloadable while the run is still going, which is what makes discovery work with nothing but
`gh`: there is no callback service and no secret to configure.

`RemoteLive` is what the preview server proxies — it resolves the tunnel for a side and hands
back a `TunnelDevice` bound to it, so the browser keeps talking to this Flask app and every
press is forwarded to the runner that owns the device.

    python3 -m tools.ui_parity.remote status
    python3 -m tools.ui_parity.remote stop ios
    python3 -m tools.ui_parity.remote restart android --minutes 60

Discovery goes through the runs API and filters on each run's `path`, not `gh run list
--workflow <file>`: the latter resolves the file against the *default* branch, so a workflow
that only exists on a feature branch answers `HTTP 404: workflow … not found on the default
branch` and the side reads as broken. Dispatching that branch's workflow is `--ref`.

Both live workflows share one concurrency group per side with `cancel-in-progress: true`, so a
restart is a plain `gh workflow run`: the new run cancels the old one instead of queueing behind
a session that would keep the tunnel until its own timer ran out.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
import tempfile
import threading
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Callable, Optional

from . import fetch as fetch_mod
from .live import TunnelDevice

SIDES = ("ios", "android")
WORKFLOWS = {"ios": "ios-live-device.yml", "android": "android-live-device.yml"}
URL_ARTIFACT = {side: f"{side}-live-url" for side in SIDES}
# Quick tunnels are regional: `<name>.trycloudflare.com` or `<name>.z1.trycloudflare.com`,
# so the label before the apex is not the only one.
TUNNEL_RE = re.compile(r"https://[a-z0-9.-]+\.trycloudflare\.com")


def parse_url(text: str) -> Optional[str]:
    """The quick-tunnel URL in an artifact or a log, or None."""
    match = TUNNEL_RE.search(text or "")
    return match.group(0) if match else None
ACTIVE_STATES = ("live", "starting", "queued")
QUEUED_STATUSES = ("queued", "pending", "waiting", "requested")
# A run that ended without a tunnel: the pane says why instead of "no live run".
FAILED_CONCLUSIONS = ("failure", "cancelled", "timed_out", "startup_failure", "action_required")
DEFAULT_TTL = 45.0
IDLE_TTL = 10.0
STARTING_TTL = 20.0

GhRunner = Callable[..., str]
Downloader = Callable[[int, str, Path], None]


def _gh(*args: str) -> str:
    return fetch_mod.run_gh(*args, timeout=60)


def _download(run_id: int, artifact: str, target: Path) -> None:
    fetch_mod.run_gh("run", "download", str(run_id), "-n", artifact, "-D", str(target), timeout=120)


@dataclass
class Session:
    """One side's live run, as the hub page and the CLI see it."""

    side: str
    state: str = "idle"  # live | starting | queued | idle | stopping | error
    run_id: Optional[int] = None
    url: Optional[str] = None
    status: str = ""
    conclusion: str = ""
    created: str = ""
    detail: str = ""
    run_url: str = ""
    checked: float = field(default_factory=time.time)

    def as_dict(self) -> dict:
        return {
            "side": self.side,
            "state": self.state,
            "runId": self.run_id,
            "url": self.url,
            "status": self.status,
            "conclusion": self.conclusion,
            "created": self.created,
            "detail": self.detail,
            "runUrl": self.run_url,
            "checked": self.checked,
        }


class RemoteSessions:
    """The `gh` side of the live preview: which run is live, and how to replace it."""

    def __init__(
        self,
        runner: Optional[GhRunner] = None,
        downloader: Optional[Downloader] = None,
        ttl: float = DEFAULT_TTL,
        idle_ttl: float = IDLE_TTL,
        starting_ttl: float = STARTING_TTL,
        minutes: Optional[int] = None,
        ref: Optional[str] = None,
        now: Callable[[], float] = time.time,
    ) -> None:
        self.runner = runner or _gh
        self.downloader = downloader or _download
        self.ttl = ttl
        self.idle_ttl = idle_ttl
        self.starting_ttl = starting_ttl
        self.minutes = minutes
        self.ref = ref or None
        self._repo: Optional[str] = None
        self._now = now
        self._lock = threading.RLock()
        self._cache: dict[str, tuple[float, Session]] = {}
        self._urls: dict[tuple[str, int], str] = {}

    # ------------------------------------------------------------------ reads
    def status(self, side: str, force: bool = False) -> Session:
        side = self._side(side)
        with self._lock:
            cached = self._cache.get(side)
            if cached is not None and not force:
                age = self._now() - cached[0]
                # A booting run is the state the hub is waiting to leave, so it is re-read
                # sooner than a live one; idle is cheap to re-check and costs two `gh` calls.
                ttl = self.ttl
                if cached[1].state in ("idle", "error"):
                    ttl = self.idle_ttl
                elif cached[1].state in ("starting", "queued"):
                    # Both are states the hub is waiting to leave — a Restart just landed — so
                    # they are re-read sooner than a settled one.
                    ttl = self.starting_ttl
                if age < ttl:
                    return cached[1]
            try:
                session = self._discover(side)
            except Exception as error:  # noqa: BLE001 - the hub shows `gh`'s message verbatim
                session = Session(side=side, state="error", detail=str(error))
            session.checked = self._now()
            self._cache[side] = (self._now(), session)
            return session

    def _discover(self, side: str) -> Session:
        workflow = WORKFLOWS[side]
        runs = self._runs(workflow)
        if not runs:
            return Session(side=side, state="idle", detail=f"no {workflow} run yet")

        # Newest first. A queued run ahead of an in-progress one is a restart in flight: the old
        # run is still cancelling, and its tunnel is about to die, so the side reads as queued
        # rather than live on a URL the next poll will not find.
        for run in runs:
            status = run.get("status") or ""
            if status in QUEUED_STATUSES:
                return self._session(side, run, state="queued", detail="waiting for a runner")
            if status != "in_progress":
                continue
            session = self._session(side, run, state="starting", detail="booting the device")
            url = self._url(side, int(run["id"]))
            if url:
                session.state = "live"
                session.url = url
                session.detail = ""
            return session

        newest = runs[0]
        if (newest.get("conclusion") or "") in FAILED_CONCLUSIONS:
            return self._session(
                side,
                newest,
                state="failed",
                detail=f"the last run {newest.get('conclusion')}",
            )
        return self._session(side, newest, state="idle", detail="no live run")

    def _runs(self, workflow: str) -> list[dict]:
        """This workflow's runs, newest first, whatever branch they are on.

        `gh run list --workflow <file>` resolves the file against the default branch and 404s
        for a workflow that only exists on a feature branch; the runs API filters by `path`
        instead, so a branch-only session is discoverable before it is merged.
        """
        query = "per_page=50"
        if self.ref:
            query += f"&branch={self.ref}"
        payload = json.loads(
            self.runner("api", f"repos/{self._repo_slug()}/actions/runs?{query}")
        )
        suffix = f"/{workflow}"
        runs = [
            run for run in payload.get("workflow_runs") or []
            if str(run.get("path") or "").endswith(suffix)
        ]
        runs.sort(key=lambda run: run.get("created_at") or "", reverse=True)
        return runs

    def _repo_slug(self) -> str:
        if self._repo is None:
            self._repo = self.runner(
                "repo", "view", "--json", "nameWithOwner", "-q", ".nameWithOwner"
            ).strip()
        return self._repo

    @staticmethod
    def _session(side: str, run: dict, *, state: str, detail: str) -> Session:
        run_id = run.get("id") or run.get("databaseId")
        return Session(
            side=side,
            state=state,
            run_id=int(run_id) if run_id else None,
            status=run.get("status") or "",
            conclusion=run.get("conclusion") or "",
            created=run.get("created_at") or run.get("createdAt") or "",
            detail=detail,
            run_url=run.get("html_url") or "",
        )

    def _url(self, side: str, run_id: int) -> Optional[str]:
        """The tunnel a run published, or None while it is still booting.

        The artifact appears a couple of minutes into the run; until then `gh run download`
        fails and the side reads as `starting`, which is exactly what the hub shows.
        """
        with self._lock:
            known = self._urls.get((side, run_id))
            if known:
                return known
            with tempfile.TemporaryDirectory() as tmp:
                target = Path(tmp)
                try:
                    self.downloader(run_id, URL_ARTIFACT[side], target)
                except Exception:  # noqa: BLE001 - not published yet is the normal early state
                    return None
                for candidate in target.rglob("live-url.txt"):
                    url = parse_url(candidate.read_text(encoding="utf-8", errors="replace"))
                    if url:
                        self._urls[(side, run_id)] = url
                        return url
            return None

    # ----------------------------------------------------------------- writes
    def stop(self, side: str) -> Session:
        side = self._side(side)
        session = self.status(side, force=True)
        if session.run_id is None or session.state not in ACTIVE_STATES:
            return Session(side=side, state="idle", run_id=session.run_id, detail="nothing is running")
        self.runner("run", "cancel", str(session.run_id))
        self.invalidate(side)
        return Session(
            side=side,
            state="stopping",
            run_id=session.run_id,
            detail=f"cancel requested for run {session.run_id}",
        )

    def restart(self, side: str) -> Session:
        side = self._side(side)
        args = ["workflow", "run", WORKFLOWS[side]]
        if self.ref:
            args += ["--ref", self.ref]
        if self.minutes:
            args += ["-f", f"live_minutes={int(self.minutes)}"]
        try:
            self.runner(*args)
        except Exception as error:  # noqa: BLE001 - the 404 is the actionable answer here
            if "not found on the default branch" in str(error):
                raise RuntimeError(
                    f"{WORKFLOWS[side]} is not registered on the default branch yet. GitHub only "
                    f"dispatches a workflow that already exists there, so merge it once (any "
                    f"branch's copy then runs via --ref) and press Restart. [{error}]"
                ) from error
            raise
        self.invalidate(side)
        return Session(
            side=side,
            state="queued",
            detail=f"dispatched {WORKFLOWS[side]}"
            + (f" for {int(self.minutes)} minutes" if self.minutes else ""),
        )

    def invalidate(self, side: str) -> None:
        with self._lock:
            self._cache.pop(self._side(side), None)

    @staticmethod
    def _side(side: str) -> str:
        if side not in SIDES:
            raise ValueError(f"unknown side {side!r}; expected one of {', '.join(SIDES)}")
        return side


class RemoteLive:
    """The preview's view of both runners: a tunnel-backed device per side."""

    def __init__(self, sessions: RemoteSessions) -> None:
        self.sessions = sessions
        self._devices: dict[str, TunnelDevice] = {}
        self._lock = threading.Lock()

    def session(self, side: str) -> Session:
        return self.sessions.status(side)

    def device(self, side: str) -> TunnelDevice:
        session = self.session(side)
        if not session.url:
            raise RuntimeError(self.why(session))
        with self._lock:
            device = self._devices.get(side)
            if device is None or device.base_url != session.url:
                device = TunnelDevice(session.url)
                self._devices[side] = device
            return device

    def forget(self, side: str) -> None:
        with self._lock:
            self._devices.pop(side, None)

    def invalidate(self, side: str) -> None:
        """Re-read `gh` on the next request: a tunnel that just failed is usually an ended run."""
        self.forget(side)
        self.sessions.invalidate(side)

    def stop(self, side: str) -> Session:
        session = self.sessions.stop(side)
        self.forget(side)
        return session

    def restart(self, side: str) -> Session:
        session = self.sessions.restart(side)
        self.forget(side)
        return session

    @staticmethod
    def why(session: Session) -> str:
        if session.state == "error":
            return f"{session.side} live session could not be read: {session.detail}"
        if session.state == "starting":
            return (
                f"the {session.side} run is booting its device; the tunnel appears once the "
                f"build and the preview server are up (run {session.run_id})"
            )
        if session.state == "queued":
            return f"the {session.side} run is queued for a runner; press Restart to replace it"
        if session.state == "failed":
            where = f" — {session.run_url}" if session.run_url else ""
            return (
                f"the last {session.side} live run {session.conclusion or 'failed'}{where}; "
                f"press Restart to start another"
            )
        return f"no live {session.side} session — press Restart to start one"


def _sides(value: str) -> list[str]:
    if value == "all":
        return list(SIDES)
    if value not in SIDES:
        raise ValueError(f"unknown side {value!r}; expected one of {', '.join(SIDES)}")
    return [value]


def main(argv: Optional[list[str]] = None) -> int:
    parser = argparse.ArgumentParser(prog="ui_parity.remote", description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)

    status = sub.add_parser("status", help="which run is live and where its tunnel points")
    status.add_argument("--side", default="all")
    status.add_argument("--ref", default=None, help="only runs on this branch")
    status.add_argument("--json", action="store_true", help="print the sessions as JSON")

    stop = sub.add_parser("stop", help="cancel the live run")
    stop.add_argument("--side", default="all")
    stop.add_argument("--ref", default=None, help="only runs on this branch")

    restart = sub.add_parser("restart", help="dispatch a fresh live run (it cancels the old one)")
    restart.add_argument("--side", default="all")
    restart.add_argument("--ref", default=None, help="dispatch this branch's workflow")
    restart.add_argument("--minutes", type=int, default=None, help="how long the tunnel stays up")

    args = parser.parse_args(argv)
    sessions = RemoteSessions(minutes=getattr(args, "minutes", None), ref=getattr(args, "ref", None))
    sides = _sides(args.side)

    try:
        if args.command == "status":
            results = {side: sessions.status(side, force=True).as_dict() for side in sides}
            if args.json:
                print(json.dumps(results, indent=2))
            else:
                for side, result in results.items():
                    where = result["url"] or result["detail"] or ""
                    print(f"{side:8} {result['state']:9} {where}")
            return 0
        if args.command == "stop":
            for side in sides:
                result = sessions.stop(side)
                print(f"{side:8} {result.state:9} {result.detail}")
            return 0
        for side in sides:
            result = sessions.restart(side)
            print(f"{side:8} {result.state:9} {result.detail}")
        return 0
    except Exception as error:  # noqa: BLE001 - the CLI is a thin shell over `gh`
        print(f"[ui-parity] {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":  # pragma: no cover - CLI
    sys.exit(main())
