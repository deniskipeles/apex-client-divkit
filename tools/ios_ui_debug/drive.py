"""Publish debug screenshots into an ApexKit Drive.

A drive is an ApexKit instance. Its storage API is the whole contract:

    POST /api/v1/storage/upload        Bearer token, multipart field `file`
      -> {"id": 1, "url": "/api/v1/storage/file/<uuid>.png", "filename": "<uuid>.png"}

    GET  /api/v1/storage/file/<file>   no auth — this is what a gallery links to
    GET  /api/v1/storage/files         the listing, with `original_name` preserved
    GET  /api/v1/auth/me               200 with a valid token, 401 without

Two properties make it a better gallery than a session store: the file URL never expires, and
`?thumb=360x&format=webp` resizes on the server, so a job summary can show fifteen phone
screenshots without shipping fifteen full frames to the reader.

Only the *upload* needs the token, so the published images can be read by anyone holding the
link — treat a gallery link as public.

Standard library only: the harness runs on a stock macOS runner with no extra packages.
"""

from __future__ import annotations

import json
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from typing import Callable, Iterable, Optional

from . import screenshots

IMAGE_SUFFIXES = screenshots.IMAGE_SUFFIXES
DEFAULT_THUMB = "360x"


def _log(message: str) -> None:
    print(f"[ios-ui] {message}", flush=True)


def file_url(base_url: str, filename: str, thumb: Optional[str] = None, fmt: str = "webp") -> str:
    """The permanent public URL of a stored file, optionally a server-side resized copy."""
    base = base_url.rstrip("/")
    url = f"{base}/api/v1/storage/file/{urllib.parse.quote(filename)}"
    if thumb:
        url += f"?thumb={urllib.parse.quote(thumb)}&format={fmt}"
    return url


def resolve_url(base_url: str, returned: Optional[str], filename: str) -> str:
    """The public URL of a just-uploaded file.

    A tenant answers a path that already carries its own prefix
    (`/tenant/apexkit-drive/api/v1/storage/file/…`), so a root-relative value joins the
    *origin*, never the base: `${base}${path}` would double the tenant segment.
    """
    if returned and returned.startswith("http"):
        return returned
    parts = urllib.parse.urlsplit(base_url)
    origin = f"{parts.scheme}://{parts.netloc}"
    if returned and returned.startswith("/"):
        return origin + returned
    return file_url(base_url, filename)


def _now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def load_ledger(path: Optional[Path]) -> list[dict]:
    """What has been published so far, so a later step can rebuild the summary."""
    if not path or not Path(path).exists():
        return []
    try:
        return list(json.loads(Path(path).read_text()).get("entries") or [])
    except (OSError, ValueError):
        return []


class DriveClient:
    """Uploads into a drive and records what it published. Never raises."""

    def __init__(
        self,
        base_url: str,
        token: str,
        timeout: float = 60.0,
        retries: int = 3,
        backoff: float = 2.0,
        ledger: Optional[Path] = None,
        log: Callable[[str], None] = _log,
    ) -> None:
        self.base_url = base_url.rstrip("/")
        self.token = token
        self.timeout = timeout
        self.retries = max(1, retries)
        self.backoff = backoff
        self.ledger = Path(ledger) if ledger else None
        self.log = log
        self.entries: list[dict] = load_ledger(self.ledger)
        self.uploaded: list[str] = []
        self.failed: list[str] = []

    # -- transport ---------------------------------------------------------
    def _request(self, request: urllib.request.Request) -> Optional[tuple[int, bytes]]:
        last = "no attempt made"
        for attempt in range(1, self.retries + 1):
            try:
                with urllib.request.urlopen(request, timeout=self.timeout) as response:
                    return response.status, response.read()
            except urllib.error.HTTPError as exc:
                body = exc.read()[:400]
                if exc.code < 500 and exc.code != 429:
                    # A bad token or a rejected file is not going to succeed on a retry.
                    self.log(f"{request.full_url} -> {exc.code} {body.decode(errors='replace')}")
                    return None
                last = f"{exc.code} {body.decode(errors='replace')}"
            except (urllib.error.URLError, TimeoutError, OSError) as exc:
                last = str(getattr(exc, "reason", exc))
            if attempt < self.retries:
                time.sleep(self.backoff * attempt)
        self.log(f"{request.full_url} failed after {self.retries} attempts: {last}")
        return None

    def _headers(self, extra: Optional[dict] = None) -> dict:
        headers = {"Accept": "application/json", "Authorization": f"Bearer {self.token}"}
        headers.update(extra or {})
        return headers

    # -- API ---------------------------------------------------------------
    def me(self) -> Optional[dict]:
        """The account behind the token; `None` when the token is missing or rejected."""
        if not self.token:
            return None
        request = urllib.request.Request(
            f"{self.base_url}/api/v1/auth/me", headers=self._headers(), method="GET"
        )
        answer = self._request(request)
        if not answer:
            return None
        try:
            return json.loads(answer[1] or b"{}")
        except ValueError:
            return None

    def upload(self, path: Path, name: Optional[str] = None) -> bool:
        """Post one image. `name` is what the drive keeps as `original_name`."""
        path = Path(path)
        published = name or path.name
        if not screenshots.is_image(path):
            return False
        if any(entry.get("name") == published for entry in self.entries):
            # The ledger is per-run, so this only skips a sweep re-posting what the watcher
            # already streamed: the drive keeps one copy per published name.
            self.log(f"{published} is already published; skipping")
            return False
        try:
            body, content_type = screenshots.multipart("file", path, published)
        except OSError as exc:
            self.log(f"cannot read {published}: {exc}")
            self.failed.append(published)
            return False

        request = urllib.request.Request(
            f"{self.base_url}/api/v1/storage/upload",
            data=body,
            headers=self._headers({"Content-Type": content_type}),
            method="POST",
        )
        answer = self._request(request)
        if not answer or answer[0] >= 300:
            self.failed.append(published)
            return False
        try:
            document = json.loads(answer[1] or b"{}")
        except ValueError:
            document = {}
        filename = document.get("filename") or ""
        if not filename:
            self.log(f"{published}: the drive answered without a filename")
            self.failed.append(published)
            return False

        url = resolve_url(self.base_url, document.get("url"), filename)
        self.uploaded.append(published)
        self._record({"name": published, "url": url, "filename": filename, "at": _now(),
                      "size": path.stat().st_size})
        self.log(f"published {published} → {url}")
        return True

    def _record(self, entry: dict) -> None:
        self.entries = [e for e in self.entries if e.get("name") != entry["name"]] + [entry]
        if not self.ledger:
            return
        try:
            self.ledger.parent.mkdir(parents=True, exist_ok=True)
            self.ledger.write_text(json.dumps({"base_url": self.base_url, "entries": self.entries},
                                              indent=2) + "\n")
        except OSError as exc:
            self.log(f"cannot write the ledger {self.ledger}: {exc}")


def publish(
    client: DriveClient, paths: Iterable[Path], prefix: Optional[str] = None
) -> int:
    """Bulk publish. A folder's sub-directories become `<folder>--<file>`, one flat namespace."""
    count = 0
    seen: set[str] = set()
    for path in paths:
        path = Path(path)
        if not path.exists():
            continue
        if path.is_dir():
            files = sorted(p for p in path.rglob("*") if p.is_file() and screenshots.is_image(p))
        else:
            files = [path]
        for file in files:
            name = file.name
            if path.is_dir() and file.parent != path:
                name = f"{file.parent.name}--{name}"
            if prefix:
                name = f"{prefix}--{name}"
            if name in seen:
                continue
            seen.add(name)
            if client.upload(file, name):
                count += 1
    return count


def group_entries(entries: Iterable[dict]) -> dict[str, list[dict]]:
    """Group by the scenario folder in the published name, in a stable order."""
    groups: dict[str, list[dict]] = {}
    for entry in entries:
        name = str(entry.get("name") or "")
        group, _, leaf = name.partition("--")
        if not leaf:
            group, leaf = "run", name
        groups.setdefault(group, []).append({**entry, "leaf": leaf})
    # Scenarios first, the run-level captures (`run`) last.
    ordered = sorted(groups.items(), key=lambda item: (item[0] == "run", item[0]))
    return {group: sorted(items, key=lambda item: item["leaf"]) for group, items in ordered}


def markdown(
    entries: Iterable[dict],
    thumb: str = DEFAULT_THUMB,
    drive_url: Optional[str] = None,
    title: str = "### 📸 Screenshots",
) -> str:
    """A job-summary block: one filmstrip per scenario, each image linking to the full frame."""
    groups = group_entries(entries)
    if not groups:
        return ""
    lines = [title, ""]
    if drive_url:
        lines += [f"They are in the [Apex Drive]({drive_url}) too — full size, downloadable.", ""]
    for group, items in groups.items():
        label = f"**{group}** — {len(items)} shot{'s' if len(items) != 1 else ''}"
        if group == "run":
            label = f"**run** — {len(items)} shot{'s' if len(items) != 1 else ''}"
        lines.append(label)
        lines.append("")
        cells = []
        for item in items:
            image = file_url_from(item, thumb)
            cells.append(f"[![{item['leaf']}]({image})]({item['url']})")
        lines.append(" ".join(cells))
        lines.append("")
    return "\n".join(lines).rstrip() + "\n"


def file_url_from(entry: dict, thumb: Optional[str]) -> str:
    """The thumbnail of an already-published entry, derived from its public URL."""
    url = str(entry.get("url") or "")
    if not thumb:
        return url
    separator = "&" if "?" in url else "?"
    return f"{url}{separator}thumb={urllib.parse.quote(thumb)}&format=webp"
