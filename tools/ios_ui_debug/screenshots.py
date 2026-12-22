"""Live screenshot publishing for a debug run.

The screenshot store is a plain Flask file service (`$BASE/api/session`, `$BASE/api/upload/<sid>`,
`$BASE/view/<sid>`). This module is the only place that talks to it, so a failing store can never
fail the debug run: every call logs and returns `None`/`False` instead of raising.

Standard library only — the harness runs on a stock macOS runner with no extra packages.

    python3 -m tools.ios_ui_debug session --base "$BASE"
    python3 -m tools.ios_ui_debug upload build/ios-ui-artifacts --base "$BASE" --session "$SID"
"""

from __future__ import annotations

import json
import re
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from pathlib import Path
from typing import Callable, Iterable, Optional

SESSION_PATTERN = re.compile(r"^[A-Za-z0-9._-]{1,64}$")
IMAGE_SUFFIXES = (".png", ".jpg", ".jpeg", ".webp", ".gif")
CONTENT_TYPES = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".gif": "image/gif",
}


def _log(message: str) -> None:
    print(f"[ios-ui] {message}", flush=True)


def sanitize(text: str, limit: int = 64) -> str:
    """A session id the server accepts: `[A-Za-z0-9._-]`, at most `limit` characters."""
    cleaned = re.sub(r"[^A-Za-z0-9._-]", "_", text or "").strip("._-")
    return cleaned[:limit] or "run"


def session_id(run_id: str, attempt: Optional[str] = None, suffix: Optional[str] = None) -> str:
    """`run-<id>[-<attempt>][-<suffix>]`: one gallery per workflow run (and re-run)."""
    parts = ["run", str(run_id)]
    if attempt:
        parts.append(str(attempt))
    if suffix:
        parts.append(str(suffix))
    return sanitize("-".join(parts))


def origin_of(url: str) -> str:
    """`scheme://host[:port]` of a URL, which is what the router's `Origin` gate compares."""
    parsed = urllib.parse.urlsplit(url)
    return f"{parsed.scheme}://{parsed.netloc}" if parsed.netloc else ""


def request_headers(origin: str, extra: Optional[dict] = None) -> dict:
    """Headers the studio router needs on a state-changing request.

    The Lightning router answers `403 no_access` ("Open its address directly, then try again") to
    a POST whose `Origin` is not the app's own host — a CSRF gate, not an auth check. `curl`
    without `-H Origin:` fails exactly like a plain `urllib` POST does, so every upload sends it.
    """
    headers = {"Accept": "application/json"}
    if origin:
        headers["Origin"] = origin
        headers["Referer"] = f"{origin}/"
    headers.update(extra or {})
    return headers


def is_image(path: Path) -> bool:
    return path.suffix.lower() in IMAGE_SUFFIXES


def multipart(
    field: str, path: Path, name: Optional[str] = None, boundary: Optional[str] = None
) -> tuple[bytes, str]:
    """A one-file `multipart/form-data` body and its content type."""
    boundary = boundary or f"----apex{uuid.uuid4().hex}"
    content_type = CONTENT_TYPES.get(path.suffix.lower(), "application/octet-stream")
    head = (
        f"--{boundary}\r\n"
        f'Content-Disposition: form-data; name="{field}"; filename="{name or path.name}"\r\n'
        f"Content-Type: {content_type}\r\n\r\n"
    ).encode()
    tail = f"\r\n--{boundary}--\r\n".encode()
    return head + path.read_bytes() + tail, f"multipart/form-data; boundary={boundary}"


class Uploader:
    """Creates a session and posts images into it. Never raises."""

    def __init__(
        self,
        upload_url: str,
        view_url: Optional[str] = None,
        origin: Optional[str] = None,
        timeout: float = 20.0,
        retries: int = 3,
        backoff: float = 2.0,
        log: Callable[[str], None] = _log,
    ) -> None:
        self.upload_url = upload_url.rstrip("/")
        self.view_url = view_url
        self.origin = origin if origin is not None else origin_of(upload_url)
        self.timeout = timeout
        self.retries = max(1, retries)
        self.backoff = backoff
        self.log = log
        self.uploaded: list[str] = []
        self.failed: list[str] = []

    # -- transport ---------------------------------------------------------
    def _request(self, request: urllib.request.Request) -> Optional[dict]:
        last: Optional[str] = None
        for attempt in range(1, self.retries + 1):
            try:
                with urllib.request.urlopen(request, timeout=self.timeout) as response:
                    body = response.read()
                return json.loads(body.decode() or "{}")
            except urllib.error.HTTPError as exc:
                # A 4xx is our mistake (bad id, bad file), not a cold start: do not retry.
                detail = exc.read().decode(errors="replace")[:300]
                if 400 <= exc.code < 500:
                    self.log(f"upload rejected ({exc.code}): {detail}")
                    return None
                last = f"{exc.code} {detail}"
            except (urllib.error.URLError, TimeoutError, OSError, json.JSONDecodeError) as exc:
                last = str(exc)
            if attempt < self.retries:
                self.log(f"upload attempt {attempt} failed ({last}); retrying")
                time.sleep(self.backoff * attempt)
        self.log(f"upload failed after {self.retries} attempts: {last}")
        return None

    def upload(self, path: Path, name: Optional[str] = None) -> bool:
        published = name or path.name
        if not is_image(path):
            return False
        try:
            body, content_type = multipart("file", path, published)
        except OSError as exc:
            self.log(f"cannot read {published}: {exc}")
            self.failed.append(published)
            return False
        request = urllib.request.Request(
            f"{self.upload_url}",
            data=body,
            method="POST",
            headers=request_headers(
                self.origin,
                {"Content-Type": content_type, "Content-Length": str(len(body))},
            ),
        )
        answer = self._request(request)
        if not answer:
            self.failed.append(published)
            return False
        if answer.get("errors"):
            # The store accepted the request but rejected some files (wrong extension, too big).
            self.log(f"{published}: {answer['errors']}")
        if not answer.get("ok", True):
            self.failed.append(published)
            return False
        self.uploaded.append(published)
        self.log(f"published {published}" + (f" → {self.view_url}" if self.view_url else ""))
        return True


def create_session(
    base: str,
    session: str,
    timeout: float = 20.0,
    retries: int = 3,
    backoff: float = 3.0,
    log: Callable[[str], None] = _log,
) -> Optional[dict]:
    """`POST /api/session`; returns the server's document (`upload_url`, `view_url`, …)."""
    base = base.rstrip("/")
    origin = origin_of(base)
    payload = json.dumps({"session_id": session}).encode()
    request = urllib.request.Request(
        f"{base}/api/session",
        data=payload,
        method="POST",
        headers=request_headers(origin, {"Content-Type": "application/json"}),
    )
    last: Optional[str] = None
    for attempt in range(1, max(1, retries) + 1):
        try:
            with urllib.request.urlopen(request, timeout=timeout) as response:
                document = json.loads(response.read().decode() or "{}")
            # The app answers with absolute URLs built from the request, which behind the
            # studio router is `http://` — keep the path, take the caller's scheme and host.
            document["upload_url"] = _on_base(document.get("upload_url"), base, f"/api/upload/{session}")
            document["view_url"] = _on_base(document.get("view_url"), base, f"/view/{session}")
            document.setdefault("files_url", f"{base}/api/files/{session}")
            document["files_url"] = _on_base(document.get("files_url"), base, f"/api/files/{session}")
            return document
        except urllib.error.HTTPError as exc:
            detail = exc.read().decode(errors="replace")[:300]
            last = f"{exc.code} {detail}"
            if 400 <= exc.code < 500:
                break
        except (urllib.error.URLError, TimeoutError, OSError, json.JSONDecodeError) as exc:
            last = str(exc)
        if attempt < retries:
            log(f"session create attempt {attempt} failed ({last}); retrying")
            time.sleep(backoff * attempt)
    log(f"cannot create screenshot session {session}: {last}")
    return None


def _on_base(url: Optional[str], base: str, fallback_path: str) -> str:
    if not url:
        return base + fallback_path
    parsed = urllib.parse.urlsplit(url)
    return base + (parsed.path or fallback_path)


class DirectoryWatcher(threading.Thread):
    """Uploads images that appear in a directory while a scenario is running.

    The XCUITest writes `step_NN.png` after every step, so polling the directory turns the
    gallery into a live view of the run instead of a post-mortem.
    """

    def __init__(
        self,
        directory: Path,
        uploader: Uploader,
        interval: float = 1.0,
        prefix: Optional[str] = None,
    ) -> None:
        super().__init__(name="screenshot-uploader", daemon=True)
        self.directory = Path(directory)
        self.uploader = uploader
        self.interval = interval
        # Every scenario writes `step_01.png`, so the published name carries the scenario:
        # two runs of the same harness in one gallery would otherwise overwrite each other.
        self.prefix = prefix
        self._stop = threading.Event()
        self._seen: set[str] = set()

    def sweep(self) -> None:
        """Upload every image not yet published, oldest name first (the gallery sorts by name)."""
        try:
            entries = sorted(self.directory.glob("*.png")) + sorted(self.directory.glob("*.webp"))
        except OSError:
            return
        for path in entries:
            name = f"{self.prefix}--{path.name}" if self.prefix else path.name
            if name in self._seen:
                continue
            self._seen.add(name)
            self.uploader.upload(path, name)

    def run(self) -> None:  # pragma: no cover - timing loop
        while not self._stop.is_set():
            self.sweep()
            self._stop.wait(self.interval)

    def stop(self) -> None:
        self._stop.set()
        if self.is_alive():
            self.join(timeout=self.interval + 5)
        self.sweep()


def upload_paths(uploader: Uploader, paths: Iterable[Path]) -> int:
    """Bulk upload; returns how many files were published.

    A directory's sub-folders (`smoke-<stamp>/step_02.png`) become `smoke-<stamp>--step_02.png`,
    which is also the gallery's sort order.
    """
    count = 0
    published: set[str] = set()
    for path in paths:
        path = Path(path)
        if not path.exists():
            continue
        if path.is_dir():
            files = sorted(p for p in path.rglob("*") if p.is_file() and is_image(p))
        else:
            files = [path]
        for file in files:
            name = file.name
            if path.is_dir() and file.parent != path:
                name = f"{file.parent.name}--{name}"
            if name in published:
                continue
            published.add(name)
            if uploader.upload(file, name):
                count += 1
    return count
