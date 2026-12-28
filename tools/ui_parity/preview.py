"""Side-by-side iOS/Android screenshot preview.

The point of the harness: one row per labelled frame with the iOS build on the left and the
Android reference on the right, both served as WebP so a phone-width retina PNG does not cost
4 MB a page load. PNGs stay the artifact of record; the WebP copies are a cache under
`<dump>/.webp/` and are rebuilt when the source is newer.

    python3 -m tools.ui_parity.preview --port 12000           # serve the last fetch

Open `/` for the gallery, `/meta.json` for what the last fetch saw, `GET /refresh` to pull the
newest artifacts from GitHub Actions without restarting the server.

`/live` is the device itself: the current screen scaled to the browser, with click and scroll
armed on it. A press posts its device-space point to `POST /api/live/tap` (or `/swipe`), the
server fires it at the device and captures the screen the action left behind, so what the page
shows is never a guess about what the handset is displaying.

`--remote` moves the devices to GitHub Actions: `/live` becomes a hub with one pane per side and
Stop/Restart controls, and each pane proxies that runner's tunnel (`tools/ui_parity/remote.py`),
so this machine never builds an APK or boots an emulator. See `docs/testing/live-device.md`.

`/debug` is the live device log: every interaction a debugging run performs — the workspace it
opened, the control it touched, what the screen did, and the verdict — posted by the harness to
`POST /api/debug/step` with the screenshot inline, so a reviewer watches the session instead of
reading a claim about it.

`POST /api/debug/prompt` (the form on `/debug`) writes the reviewer's verdict to
`debug/prompt-<nnn>.json` beside the step screenshots, so a defect the reviewer spots is read as
data next to the frame it is about instead of a prose message.
"""

from __future__ import annotations

import argparse
import base64
import io
import json
import os
import re
import sys
import threading
import time
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import Optional

from flask import Flask, Response, abort, redirect, render_template_string, request, send_file, url_for

from . import fetch as fetch_mod
from .live import LiveDevice, PortalDevice
from .remote import RemoteLive, RemoteSessions

SIDES = ("ios", "android")
SIDE_TITLES = {"ios": "iOS", "android": "Android (reference)"}
LIVE_TITLES = {"ios": "iOS simulator", "android": "Android emulator"}
WEBP_QUALITY = 80


def natural_key(text: str):
    return [int(part) if part.isdigit() else part for part in re.split(r"(\d+)", text)]


def labels_in(dump: Path) -> dict[str, dict[str, Path]]:
    """`{label: {side: png}}` for every frame on disk."""
    out: dict[str, dict[str, Path]] = {}
    for side in SIDES:
        folder = dump / side
        if not folder.is_dir():
            continue
        for path in folder.glob("*.png"):
            out.setdefault(path.stem, {})[side] = path
    return dict(sorted(out.items(), key=lambda item: natural_key(item[0])))


def frame_digest(path: Path) -> str:
    import hashlib

    return hashlib.md5(path.read_bytes()).hexdigest()


_TAG_CACHE: dict[tuple[str, int, int], str] = {}
_TAG_LOCK = threading.Lock()


def content_tag(path: Path) -> str:
    """A hash of the bytes served, so a frame re-encoded to the same pixels keeps its tag.

    Flask's own `send_file` tag mixes in the mtime, which changes on every fetch — the browser
    then refetches a frame whose bytes never moved. Memoised on (path, mtime_ns, size) so the
    hash is computed once per write.
    """
    stat = path.stat()
    key = (str(path), stat.st_mtime_ns, stat.st_size)
    with _TAG_LOCK:
        tag = _TAG_CACHE.get(key)
    if tag is None:
        tag = frame_digest(path)
        with _TAG_LOCK:
            _TAG_CACHE[key] = tag
    return tag


def if_none_match(tag: str) -> bool:
    header = request.headers.get("If-None-Match", "")
    if not header:
        return False
    candidates = {part.strip().removeprefix("W/").strip('"') for part in header.split(",")}
    return "*" in candidates or tag in candidates


def revalidated(payload: bytes, mimetype: str, tag: Optional[str] = None) -> Response:
    """`payload` with a content ETag, answering `If-None-Match` with an empty 304.

    `no-cache` keeps the frame in the browser but forces the revalidation, so `Fetch newest runs`
    costs a round trip per frame and no bytes for the ones that did not change.
    """
    tag = tag or frame_digest_bytes(payload)
    headers = {"ETag": f'"{tag}"', "Cache-Control": "no-cache"}
    if if_none_match(tag):
        return Response(status=304, headers=headers)
    return Response(payload, mimetype=mimetype, headers=headers)


def frame_digest_bytes(payload: bytes) -> str:
    import hashlib

    return hashlib.md5(payload).hexdigest()


def json_response(payload: dict, status: int = 200) -> Response:
    return Response(json.dumps(payload).encode("utf-8"), status=status, mimetype="application/json")


def serve_with_tag(path: Path, mimetype: str) -> Response:
    tag = content_tag(path)
    headers = {"ETag": f'"{tag}"', "Cache-Control": "no-cache"}
    if if_none_match(tag):
        return Response(status=304, headers=headers)
    # `etag=False`: the tag above is the content hash, not Flask's mtime-based one.
    response = send_file(path, mimetype=mimetype, etag=False, conditional=False, max_age=0)
    response.headers["ETag"] = f'"{tag}"'
    response.headers["Cache-Control"] = "no-cache"
    return response


def repeated_frames(pairs: dict[str, dict[str, Path]]) -> dict[str, str]:
    """`{label: first label sharing its bytes}` for frames that did not change.

    A `swipe` between two screenshots that produced identical bytes means the gesture did nothing
    — a scenario bug that otherwise reads as "the build looks the same scrolled".
    """
    seen: dict[tuple[str, str], str] = {}
    repeats: dict[str, str] = {}
    for label, sides in pairs.items():
        for side, path in sides.items():
            try:
                digest = frame_digest(path)
            except OSError:
                continue
            key = (side, digest)
            if key in seen:
                repeats[f"{side}/{label}"] = seen[key]
            else:
                seen[key] = label
    return repeats


def meta_of(dump: Path) -> dict:
    try:
        return json.loads((dump / "meta.json").read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return {}


DEBUG_MAX_STEPS = 400


def debug_dir(dump: Path) -> Path:
    """Where a debugging run's steps and screenshots live, beside the parity frames."""
    folder = dump / "debug"
    folder.mkdir(parents=True, exist_ok=True)
    return folder


def debug_log(dump: Path) -> list[dict]:
    """The recorded steps, oldest first. A half-written file reads as empty, never a 500."""
    try:
        payload = json.loads((debug_dir(dump) / "log.json").read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return []
    return payload if isinstance(payload, list) else []


def record_step(dump: Path, step: dict) -> dict:
    """Appends one interaction. The screenshot arrives base64 and is written beside the log."""
    log = debug_log(dump)
    index = len(log) + 1
    slug = re.sub(r"[^a-z0-9]+", "-", str(step.get("workspace") or step.get("action") or "step").lower()).strip("-")
    shot = step.pop("shot", None)
    name = None
    if isinstance(shot, str) and shot:
        try:
            raw = base64.b64decode(shot.split(",", 1)[-1], validate=False)
        except (ValueError, TypeError):
            raw = b""
        if raw:
            name = f"{index:03d}-{slug or 'step'}.png"
            (debug_dir(dump) / name).write_bytes(raw)
    entry = {
        "index": index,
        "at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        **{key: step.get(key) for key in ("workspace", "action", "target", "effect", "verdict", "note") if step.get(key) is not None},
    }
    if name:
        entry["shot"] = name
    log.append(entry)
    write_debug_log(dump, log)
    return entry


def write_debug_log(dump: Path, log: list[dict]) -> None:
    """Writes through a temp file so a reader never sees a truncated log."""
    target = debug_dir(dump) / "log.json"
    temp = target.with_suffix(".json.tmp")
    temp.write_text(json.dumps(log[-DEBUG_MAX_STEPS:], indent=2), encoding="utf-8")
    temp.replace(target)


PROMPT_MAX_CHARS = 4000


def prompts_for(dump: Path) -> list[dict]:
    """Reviewer prompts, oldest first, read from the JSON files beside the step screenshots."""
    entries: list[dict] = []
    for path in sorted(debug_dir(dump).glob("prompt-*.json")):
        try:
            payload = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            continue
        if isinstance(payload, dict):
            entries.append({**payload, "file": path.name})
    return entries


def record_prompt(dump: Path, text: str) -> dict:
    """Writes one prompt to `debug/prompt-<nnn>.json` so it lands next to the frame it judges."""
    prompt = " ".join(text.split()).strip()[:PROMPT_MAX_CHARS]
    if not prompt:
        raise ValueError("a prompt cannot be empty")
    existing = prompts_for(dump)
    index = len(existing) + 1
    entry = {
        "index": index,
        "at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "prompt": prompt,
        "steps": len(debug_log(dump)),
    }
    target = debug_dir(dump) / f"prompt-{index:03d}.json"
    temp = target.with_suffix(".json.tmp")
    temp.write_text(json.dumps(entry, indent=2), encoding="utf-8")
    temp.replace(target)
    return {**entry, "file": target.name}


def make_device(platform: str = "android", portal_url: str = "http://127.0.0.1:6643"):
    """The device /live drives: adb here, the simulator portal on a macOS runner."""
    return PortalDevice(portal_url) if platform == "ios" else LiveDevice()


def create_app(
    dump: Path = fetch_mod.DEFAULT_DUMP,
    device=None,
    platform: str = "android",
    portal_url: str = "http://127.0.0.1:6643",
    remote: Optional[RemoteLive] = None,
) -> Flask:
    """The preview server. `remote` swaps `/live` for the two runners' tunnels.

    With `remote` the device work happens on a GitHub Actions runner (a real simulator and a real
    emulator) and this app only forwards: the page, the frame and the presses all stay on this
    origin, so the browser never talks to a tunnel that changes under it.
    """
    app = Flask(__name__)
    # Absolute: Flask resolves a relative path in `send_file` against the app's root_path
    # (`tools/ui_parity`), not the process working directory, so a relative `--dump` served a
    # 500 for every frame while the page itself rendered fine.
    dump = Path(dump).expanduser().resolve()
    dump.mkdir(parents=True, exist_ok=True)
    cache = dump / ".webp"
    cache.mkdir(parents=True, exist_ok=True)
    lock = threading.Lock()
    live = None
    if remote is None:
        live = device if device is not None else make_device(platform, portal_url)

    def webp_for(side: str, label: str) -> tuple[Path, str]:
        """The cached WebP for a frame, or the PNG when it cannot be converted."""
        source = dump / side / f"{label}.png"
        if not source.is_file():
            abort(404)
        target = cache / f"{side}-{label}.webp"
        with lock:
            if not target.is_file() or target.stat().st_mtime < source.stat().st_mtime:
                try:
                    from PIL import Image  # imported lazily: the gallery works with no Pillow

                    with Image.open(source) as image:
                        image.load()
                        # Pillow writes the 80%-quality WebP the gallery ships; `method=6` is
                        # its slowest search, which is worth it for a handful of frames.
                        image.save(target, "WEBP", quality=WEBP_QUALITY, method=6)
                except Exception as error:  # noqa: BLE001 - a missing encoder must not 500
                    print(f"[ui-parity] {source} stays PNG: {error}", flush=True)
                    return source, "image/png"
        return target, "image/webp"

    @app.get("/")
    def index():
        pairs = labels_in(dump)
        meta = meta_of(dump)
        page = render_template_string(
            PAGE,
            pairs=pairs,
            meta=meta,
            sides=SIDES,
            titles=SIDE_TITLES,
            repeats=repeated_frames(pairs),
            only=request.args.get("only", ""),
        )
        return revalidated(page.encode("utf-8"), "text/html; charset=utf-8")

    @app.get("/img/<side>/<label>.webp")
    def image(side: str, label: str):
        if side not in SIDES:
            abort(404)
        path, mimetype = webp_for(side, label)
        return serve_with_tag(path, mimetype)

    @app.get("/raw/<side>/<label>.png")
    def raw(side: str, label: str):
        if side not in SIDES:
            abort(404)
        path = dump / side / f"{label}.png"
        if not path.is_file():
            abort(404)
        return serve_with_tag(path.resolve(), "image/png")

    @app.get("/meta.json")
    def meta_json():
        payload = json.dumps(
            {"meta": meta_of(dump), "labels": sorted(labels_in(dump), key=natural_key)},
            indent=2,
        ).encode("utf-8")
        return revalidated(payload, "application/json")

    @app.get("/debug")
    def debug_page():
        steps = list(reversed(debug_log(dump)))
        page = render_template_string(
            DEBUG_PAGE,
            steps=steps,
            total=len(steps),
            prompts=list(reversed(prompts_for(dump))),
            search=request.args.get("q", ""),
            prompt_error=request.args.get("prompt_error", ""),
        )
        return revalidated(page.encode("utf-8"), "text/html; charset=utf-8")

    @app.get("/api/debug")
    def debug_json():
        payload = json.dumps({"count": len(debug_log(dump)), "steps": debug_log(dump)}, indent=2).encode("utf-8")
        return revalidated(payload, "application/json")

    @app.post("/api/debug/step")
    def debug_step():
        body = request.get_json(silent=True)
        if not isinstance(body, dict):
            return Response(json.dumps({"error": "send a JSON object"}), status=400, mimetype="application/json")
        entry = record_step(dump, dict(body))
        return Response(json.dumps(entry, indent=2).encode("utf-8"), status=201, mimetype="application/json")

    if remote is not None:

        @app.get("/live")
        def live_hub():
            sessions = {side: remote.session(side).as_dict() for side in SIDES}
            page = render_template_string(LIVE_HUB_PAGE, sessions=sessions, titles=LIVE_TITLES)
            return revalidated(page.encode("utf-8"), "text/html; charset=utf-8")

        @app.get("/live/<side>")
        def live_side_page(side: str):
            if side not in SIDES:
                abort(404)
            try:
                state = remote.device(side).state()
            except Exception as error:  # noqa: BLE001 - an ended run is a page, not a 500
                remote.invalidate(side)
                session = remote.session(side)
                # A booting run is worth watching: the page reloads itself until the tunnel is
                # up instead of leaving the reviewer to guess when to press refresh.
                retry = 10 if session.state in ("starting", "queued") else 0
                return revalidated(
                    render_template_string(
                        LIVE_ERROR_PAGE,
                        error=str(error),
                        title=LIVE_TITLES[side],
                        retry=retry,
                        run_url=session.run_url,
                    ).encode("utf-8"),
                    "text/html; charset=utf-8",
                )
            page = render_template_string(
                LIVE_PAGE,
                state=state,
                title=LIVE_TITLES[side],
                shot_src=f"/live/{side}/shot.png",
                act_base=f"/api/live/{side}/",
            )
            return revalidated(page.encode("utf-8"), "text/html; charset=utf-8")

        @app.get("/live/<side>/shot.png")
        def live_side_shot(side: str):
            if side not in SIDES:
                abort(404)
            try:
                payload, _ = remote.device(side).shot()
            except Exception as error:  # noqa: BLE001
                remote.invalidate(side)
                abort(503, description=str(error))
            return revalidated(payload, "image/png")

        @app.get("/api/live/<side>/state")
        def live_side_state(side: str):
            if side not in SIDES:
                abort(404)
            try:
                return json_response(remote.device(side).state())
            except Exception as error:  # noqa: BLE001
                remote.invalidate(side)
                return json_response({"error": str(error)}, 503)

        @app.post("/api/live/<side>/<action>")
        def live_side_action(side: str, action: str):
            if side not in SIDES:
                abort(404)
            body = request.get_json(silent=True) or {}
            if not isinstance(body, dict):
                return json_response({"error": "send a JSON object"}, 400)
            try:
                result = remote.device(side).act(action, **body)
            except ValueError as error:
                return json_response({"error": str(error)}, 400)
            except Exception as error:  # noqa: BLE001 - the page shows the runner's failure verbatim
                remote.invalidate(side)
                return json_response({"error": str(error)}, 502)
            result["shot"] = f"/live/{side}/shot.png?t={int(time.time() * 1000)}"
            return json_response(result)

        @app.get("/api/remote/status")
        def remote_status():
            return json_response({side: remote.session(side).as_dict() for side in SIDES})

        @app.post("/api/remote/<side>/stop")
        def remote_stop(side: str):
            if side not in SIDES:
                abort(404)
            try:
                session = remote.stop(side)
            except Exception as error:  # noqa: BLE001 - `gh`'s message is the answer
                return json_response({"error": str(error)}, 502)
            return json_response({"session": session.as_dict()})

        @app.post("/api/remote/<side>/restart")
        def remote_restart(side: str):
            if side not in SIDES:
                abort(404)
            try:
                session = remote.restart(side)
            except Exception as error:  # noqa: BLE001
                return json_response({"error": str(error)}, 502)
            return json_response({"session": session.as_dict()})

    else:

        @app.get("/live")
        def live_page():
            try:
                state = live.state()
            except Exception as error:  # noqa: BLE001 - a missing device is a page, not a 500
                return revalidated(
                    render_template_string(
                        LIVE_ERROR_PAGE, error=str(error), title="Live device"
                    ).encode("utf-8"),
                    "text/html; charset=utf-8",
                )
            page = render_template_string(
                LIVE_PAGE,
                state=state,
                title="Live device",
                shot_src="/live/shot.png",
                act_base="/api/live/",
            )
            return revalidated(page.encode("utf-8"), "text/html; charset=utf-8")

        @app.get("/live/shot.png")
        def live_shot():
            try:
                payload, _ = live.shot()
            except Exception as error:  # noqa: BLE001
                abort(503, description=str(error))
            return revalidated(payload, "image/png")

        @app.get("/api/live/state")
        def live_state():
            """The runner's half of the proxy contract: `TunnelDevice.state` reads this."""
            try:
                return json_response(live.state())
            except Exception as error:  # noqa: BLE001
                return json_response({"error": str(error)}, 503)

        @app.post("/api/live/<action>")
        def live_action(action: str):
            body = request.get_json(silent=True) or {}
            if not isinstance(body, dict):
                return json_response({"error": "send a JSON object"}, 400)
            try:
                result = live.act(action, **body)
            except ValueError as error:
                return json_response({"error": str(error)}, 400)
            except Exception as error:  # noqa: BLE001 - the page shows the adb failure verbatim
                return json_response({"error": str(error)}, 502)
            result["shot"] = f"/live/shot.png?t={int(time.time() * 1000)}"
            return json_response(result)

    @app.post("/api/debug/prompt")
    def debug_prompt():
        """The `/debug` form: one prompt in, one `prompt-<nnn>.json` beside the screenshots out."""
        text = request.form.get("prompt") or (request.get_json(silent=True) or {}).get("prompt") or ""
        try:
            entry = record_prompt(dump, str(text))
        except ValueError as error:
            if request.is_json:
                return Response(json.dumps({"error": str(error)}), status=400, mimetype="application/json")
            return redirect(url_for("debug_page", prompt_error=str(error)))
        if request.is_json:
            return Response(json.dumps(entry, indent=2), status=201, mimetype="application/json")
        return redirect(url_for("debug_page"))

    @app.get("/api/debug/prompts")
    def debug_prompts_json():
        payload = json.dumps({"count": len(prompts_for(dump)), "prompts": prompts_for(dump)}, indent=2)
        return revalidated(payload.encode("utf-8"), "application/json")

    @app.post("/api/debug/clear")
    def debug_clear():
        write_debug_log(dump, [])
        for stale in debug_dir(dump).glob("*.png"):
            stale.unlink()
        return Response(b"{}", status=200, mimetype="application/json")

    @app.get("/debug/shot/<name>.png")
    def debug_shot(name: str):
        if not re.fullmatch(r"[0-9]{3}-[a-z0-9-]+", name):
            abort(404)
        path = debug_dir(dump) / f"{name}.png"
        if not path.is_file():
            abort(404)
        return serve_with_tag(path.resolve(), "image/png")

    @app.route("/refresh", methods=["GET", "POST"])
    def refresh():
        branch = request.values.get("branch") or "main"
        run_id = request.values.get("run")
        result = fetch_mod.fetch(
            branch=branch or None,
            run_id=int(run_id) if run_id else None,
            dump=dump,
        )
        if request.method == "GET" and request.args.get("json") == "0":
            return index()
        return revalidated(json.dumps(result, indent=2).encode("utf-8"), "application/json")

    return app


PAGE = """<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>iOS ⇄ Android parity</title>
<style>
  :root { color-scheme: dark; --bg:#0b0d12; --panel:#141821; --edge:#232a37; --ink:#e8ecf4; --dim:#8d97a8; --accent:#7c9cff; --warn:#ffb454; }
  * { box-sizing: border-box; }
  body { margin:0; background:var(--bg); color:var(--ink); font:14px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
  header { position:sticky; top:0; z-index:5; background:rgba(11,13,18,.92); backdrop-filter:blur(8px); border-bottom:1px solid var(--edge); padding:12px 20px; display:flex; gap:18px; align-items:center; flex-wrap:wrap; }
  h1 { font-size:15px; font-weight:600; margin:0; letter-spacing:.02em; }
  .meta { color:var(--dim); font-size:12px; }
  .meta b { color:var(--ink); font-weight:600; }
  .spacer { flex:1; }
  a.button, button.button { background:var(--panel); border:1px solid var(--edge); color:var(--ink); border-radius:8px; padding:6px 12px; font-size:12px; text-decoration:none; cursor:pointer; }
  a.button:hover, button.button:hover { border-color:var(--accent); }
  main { padding:18px 20px 60px; display:flex; flex-direction:column; gap:26px; }
  .pair { border:1px solid var(--edge); border-radius:14px; overflow:hidden; background:var(--panel); }
  .pair > h2 { margin:0; padding:10px 14px; font-size:13px; font-weight:600; letter-spacing:.04em; text-transform:uppercase; color:var(--dim); border-bottom:1px solid var(--edge); display:flex; gap:10px; align-items:center; }
  .pair > h2 .tag { font-family:ui-monospace, SFMono-Regular, Menlo, monospace; text-transform:none; color:var(--ink); letter-spacing:0; }
  .sides { display:grid; grid-template-columns:1fr 1fr; gap:1px; background:var(--edge); }
  .side { background:#0e1218; display:flex; flex-direction:column; }
  .side h3 { margin:0; padding:8px 12px; font-size:12px; font-weight:500; color:var(--dim); display:flex; gap:8px; align-items:center; }
  .side h3 span.dot { width:8px; height:8px; border-radius:50%; background:var(--accent); }
  .side.android h3 span.dot { background:#3ddc84; }
  .side img { width:100%; height:auto; max-height:88vh; object-fit:contain; object-position:top center; display:block; background:#000; }
  .missing { padding:40px 12px; text-align:center; color:var(--warn); font-size:12px; }
  .only { padding:10px 14px; color:var(--dim); font-size:12px; }
  footer { color:var(--dim); font-size:12px; padding:0 20px 40px; }
  code { font-family:ui-monospace, SFMono-Regular, Menlo, monospace; color:var(--ink); }
</style>
</head>
<body>
<header>
  <h1>iOS ⇄ Android parity</h1>
  <div class="meta">
    {% if meta.fetchedAt %}fetched <b>{{ meta.fetchedAt }}</b>{% endif %}
    {% if meta.sides %}
      {% for side in sides %}
        {% if meta.sides[side] %}
          {% if meta.sides[side].source == 'baseline' %}
            · {{ side }} <b>baseline</b> ({{ meta.sides[side].frames|length }} frames)
          {% else %}
            · {{ side }} run <b>#{{ meta.sides[side].run_id }}</b> ({{ meta.sides[side].frames|length }} frames)
          {% endif %}
        {% endif %}
      {% endfor %}
    {% endif %}
  </div>
  <div class="spacer"></div>
  <a class="button" href="/debug">Live device debug</a>
  <a class="button" href="/live">Live device</a>
  <a class="button" href="/refresh?json=0">Fetch newest runs</a>
  <a class="button" href="/meta.json">meta.json</a>
</header>
<main>
{% if not pairs %}
  <div class="pair"><h2>No frames yet</h2><div class="only">Run <code>python3 -m tools.ui_parity.fetch</code>, or press <b>Fetch newest runs</b> once the workflows have finished.</div></div>
{% endif %}
{% for label, sideset in pairs.items() %}
  {% if not only or only in label %}
  <section class="pair">
    <h2><span class="tag">{{ label }}</span>{% if not sideset.get('ios') or not sideset.get('android') %}<span style="color:var(--warn)">incomplete pair</span>{% endif %}</h2>
    <div class="sides">
      {% for side in sides %}
      <div class="side {{ side }}">
        <h3><span class="dot"></span>{{ titles[side] }}</h3>
        {% if sideset.get(side) %}
          <a href="/raw/{{ side }}/{{ label }}.png"><img loading="lazy" src="/img/{{ side }}/{{ label }}.webp" alt="{{ side }} {{ label }}"></a>
          {% if repeats.get(side ~ '/' ~ label) %}
            <div class="only" style="color:var(--warn)">identical to <b>{{ repeats[side ~ '/' ~ label] }}</b> — the gesture between them did nothing</div>
          {% endif %}
        {% else %}
          <div class="missing">no {{ side }} frame</div>
        {% endif %}
      </div>
      {% endfor %}
    </div>
    {% if not sideset.get('ios') or not sideset.get('android') %}
      <div class="only">Only {{ sideset.keys()|join(', ') }} captured this screen — the scenario failed or the label differs.</div>
    {% endif %}
  </section>
  {% endif %}
{% endfor %}
</main>
<footer>
  Frames come from the <code>ios-ui-debug</code> and <code>android-ui-debug</code> workflows, which run
  the same <code>tools/ui_parity/scenarios/*.json</code>. WebP is generated on first request from the
  uploaded PNG.
</footer>
</body>
</html>
"""



DEBUG_PAGE = """<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Live device debug</title>
<style>
  :root { color-scheme: dark; --bg:#0b0d12; --panel:#141821; --edge:#232a37; --ink:#e8ecf4; --dim:#8d97a8; --accent:#7c9cff; --ok:#3ddc84; --bad:#ff6b6b; --warn:#ffb454; }
  * { box-sizing: border-box; }
  body { margin:0; background:var(--bg); color:var(--ink); font:14px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
  header { position:sticky; top:0; z-index:5; background:rgba(11,13,18,.94); backdrop-filter:blur(8px); border-bottom:1px solid var(--edge); padding:12px 20px; display:flex; gap:16px; align-items:center; flex-wrap:wrap; }
  h1 { font-size:15px; font-weight:600; margin:0; }
  .meta { color:var(--dim); font-size:12px; }
  .spacer { flex:1; }
  a.button { background:var(--panel); border:1px solid var(--edge); color:var(--ink); border-radius:8px; padding:6px 12px; font-size:12px; text-decoration:none; }
  a.button:hover { border-color:var(--accent); }
  main { padding:16px 20px 60px; display:flex; flex-direction:column; gap:14px; }
  .step { display:grid; grid-template-columns:220px 1fr; gap:16px; border:1px solid var(--edge); border-radius:12px; background:var(--panel); overflow:hidden; }
  .step img { width:100%; display:block; background:#000; border-right:1px solid var(--edge); }
  .noshot { background:#0e1218; color:var(--warn); font-size:12px; display:flex; align-items:center; justify-content:center; min-height:120px; border-right:1px solid var(--edge); }
  .body { padding:12px 14px; display:flex; flex-direction:column; gap:6px; }
  .row { display:flex; gap:8px; align-items:baseline; flex-wrap:wrap; }
  .tag { font-family:ui-monospace, SFMono-Regular, Menlo, monospace; font-size:12px; background:#0e1218; border:1px solid var(--edge); border-radius:6px; padding:1px 7px; }
  .ws { color:var(--accent); font-weight:600; }
  .action { font-weight:600; }
  .effect { color:var(--dim); }
  .verdict { font-weight:700; font-size:12px; letter-spacing:.04em; text-transform:uppercase; }
  .verdict.ok { color:var(--ok); } .verdict.bad { color:var(--bad); } .verdict.warn { color:var(--warn); } .verdict.info { color:var(--dim); }
  .note { color:var(--ink); font-size:13px; }
  .empty { border:1px dashed var(--edge); border-radius:12px; padding:28px; text-align:center; color:var(--dim); }
  code { font-family:ui-monospace, SFMono-Regular, Menlo, monospace; }
  form.prompt { display:flex; flex-direction:column; gap:8px; border:1px solid var(--edge); border-radius:12px; background:var(--panel); padding:14px; }
  form.prompt label { font-size:12px; color:var(--dim); text-transform:uppercase; letter-spacing:.06em; }
  form.prompt textarea { background:#0e1218; color:var(--ink); border:1px solid var(--edge); border-radius:10px; padding:10px 12px; font:13px/1.5 inherit; resize:vertical; min-height:88px; }
  form.prompt textarea:focus { outline:none; border-color:var(--accent); }
  form.prompt button { align-self:flex-start; background:var(--accent); color:#0b0d12; border:0; border-radius:8px; padding:8px 16px; font-size:13px; font-weight:700; cursor:pointer; }
  .prompt-list { display:flex; flex-direction:column; gap:8px; }
  .prompt-item { border:1px solid var(--edge); border-radius:10px; background:var(--panel); padding:10px 12px; display:flex; flex-direction:column; gap:4px; }
  .prompt-item .text { color:var(--ink); white-space:pre-wrap; }
  .error { color:var(--bad); font-size:13px; }
</style>
</head>
<body>
<header>
  <h1>Live device debug</h1>
  <div class="meta"><b>{{ total }}</b> step(s) recorded · newest first · <b>{{ prompts|length }}</b> prompt(s)</div>
  <div class="spacer"></div>
  <a class="button" href="/debug">Reload</a>
  <a class="button" href="/api/debug">api/debug</a>
  <a class="button" href="/api/debug/prompts">api/debug/prompts</a>
  <a class="button" href="/live">Live device</a>
  <a class="button" href="/">Parity gallery</a>
</header>
<main>
<form class="prompt" method="post" action="/api/debug/prompt">
  <label for="prompt">Prompt — what is wrong, and what should happen instead</label>
  <textarea id="prompt" name="prompt" maxlength="4000" required
    placeholder="e.g. Apex POS: tapping Refresh leaves Orders at 0 — it must show the row count"></textarea>
  <button type="submit">Save prompt</button>
  {% if prompt_error %}<div class="error">{{ prompt_error }}</div>{% endif %}
  <div class="meta">Written to <code>debug/prompt-&lt;nnn&gt;.json</code> next to the screenshots.</div>
</form>
{% if prompts %}
<section class="prompt-list">
  {% for prompt in prompts %}
    <div class="prompt-item">
      <div class="row">
        <span class="tag">prompt-{{ '%03d' % prompt.index }}</span>
        <span class="tag">{{ prompt.at }}</span>
        <span class="tag">{{ prompt.file }}</span>
        {% if prompt.steps is defined %}<span class="tag">{{ prompt.steps }} step(s) at write time</span>{% endif %}
      </div>
      <div class="text">{{ prompt.prompt }}</div>
    </div>
  {% endfor %}
</section>
{% endif %}
{% if not steps %}
  <div class="empty">
    No interaction recorded yet. The harness posts each step to <code>POST /api/debug/step</code>
    with <code>{workspace, action, target, effect, verdict, note, shot}</code>.
  </div>
{% endif %}
{% for step in steps %}
  <section class="step">
    {% if step.shot %}
      <a href="/debug/shot/{{ step.shot[:-4] }}.png"><img loading="lazy" src="/debug/shot/{{ step.shot[:-4] }}.png" alt="{{ step.workspace }} {{ step.action }}"></a>
    {% else %}
      <div class="noshot">no screenshot</div>
    {% endif %}
    <div class="body">
      <div class="row">
        <span class="tag">#{{ step.index }}</span>
        <span class="tag">{{ step.at }}</span>
        {% if step.workspace %}<span class="ws">{{ step.workspace }}</span>{% endif %}
        <span class="verdict {{ step.verdict or 'info' }}">{{ step.verdict or 'info' }}</span>
      </div>
      <div class="row">
        <span class="action">{{ step.action or '(step)' }}</span>
        {% if step.target %}<span class="tag">{{ step.target }}</span>{% endif %}
      </div>
      {% if step.effect %}<div class="effect">{{ step.effect }}</div>{% endif %}
      {% if step.note %}<div class="note">{{ step.note }}</div>{% endif %}
    </div>
  </section>
{% endfor %}
</main>
</body>
</html>
"""



LIVE_HUB_PAGE = """<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Live devices</title>
<style>
  :root { color-scheme: dark; --bg:#0b0d12; --panel:#141821; --edge:#232a37; --ink:#e8ecf4; --dim:#8d97a8; --accent:#7c9cff; --ok:#3ddc84; --warn:#ffb454; --bad:#ff6b6b; }
  * { box-sizing:border-box; }
  html, body { height:100%; }
  body { margin:0; background:var(--bg); color:var(--ink); font:14px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; display:flex; flex-direction:column; }
  header { background:rgba(11,13,18,.94); border-bottom:1px solid var(--edge); padding:10px 16px; display:flex; gap:12px; align-items:center; flex-wrap:wrap; }
  h1 { font-size:15px; font-weight:600; margin:0; }
  .meta { color:var(--dim); font-size:12px; }
  .spacer { flex:1; }
  a.button, button.button { background:var(--panel); border:1px solid var(--edge); color:var(--ink); border-radius:8px; padding:6px 12px; font-size:12px; text-decoration:none; cursor:pointer; font-family:inherit; }
  a.button:hover, button.button:hover { border-color:var(--accent); }
  main { flex:1; min-height:0; display:flex; gap:12px; padding:12px 16px; align-items:stretch; }
  .pane { flex:1 1 0; min-width:0; display:flex; flex-direction:column; border:1px solid var(--edge); border-radius:12px; overflow:hidden; background:#0e1218; }
  .bar { display:flex; gap:8px; align-items:center; padding:8px 10px; border-bottom:1px solid var(--edge); background:var(--panel); flex-wrap:wrap; }
  .bar h2 { font-size:13px; font-weight:600; margin:0; }
  .bar code { font-family:ui-monospace, SFMono-Regular, Menlo, monospace; font-size:11px; color:var(--dim); max-width:22ch; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  .pill { font-size:11px; font-weight:700; text-transform:uppercase; letter-spacing:.04em; border-radius:999px; padding:2px 9px; background:#232a37; color:var(--dim); }
  .pill[data-state=live] { background:var(--ok); color:#0b0d12; }
  .pill[data-state=starting], .pill[data-state=queued], .pill[data-state=stopping] { background:var(--warn); color:#0b0d12; }
  .pill[data-state=error], .pill[data-state=failed] { background:var(--bad); color:#0b0d12; }
  iframe { flex:1; width:100%; border:0; background:#000; }
</style>
</head>
<body>
<header>
  <h1>Live devices</h1>
  <div class="meta">Each pane is a GitHub Actions runner driving a real device; this page only forwards presses to its tunnel.</div>
  <div class="spacer"></div>
  <a class="button" href="/">Parity gallery</a>
  <a class="button" href="/debug">Debug log</a>
</header>
<main>
{% for side, session in sessions.items() %}
  <section class="pane" data-side="{{ side }}" data-url="{{ session.url or '' }}">
    <div class="bar">
      <h2>{{ titles[side] }}</h2>
      <span class="pill" data-role="state" data-state="{{ session.state }}">{{ session.state }}</span>
      <code data-role="url" title="{% if session.url %}{{ session.url }}{% else %}{{ session.detail }}{% endif %}">{% if session.url %}{{ session.url }}{% else %}{{ session.detail }}{% endif %}</code>
      <div class="spacer"></div>
      <a class="button" data-role="run" target="_blank" rel="noopener"
         href="{% if session.runUrl %}{{ session.runUrl }}{% else %}#{% endif %}"
         style="{% if not session.runUrl %}visibility:hidden{% endif %}">Run</a>
      <button class="button" data-role="stop" type="button">Stop</button>
      <button class="button" data-role="restart" type="button">Restart</button>
      <a class="button" data-role="open" target="_blank" rel="noopener"
         href="{% if session.url %}{{ session.url }}/live{% else %}#{% endif %}"
         style="{% if not session.url %}visibility:hidden{% endif %}">Open tunnel</a>
    </div>
    <iframe data-role="frame" src="/live/{{ side }}" title="{{ titles[side] }} live"></iframe>
  </section>
{% endfor %}
</main>
<script>
const SIDES = {{ sessions.keys()|list|tojson }};
const LABEL = { live: 'live', starting: 'starting', queued: 'queued', idle: 'idle', stopping: 'stopping', error: 'gh failed', failed: 'run failed' };
const panes = {};
for (const side of SIDES) {
  const root = document.querySelector('.pane[data-side="' + side + '"]');
  panes[side] = {
    root,
    pill: root.querySelector('[data-role=state]'),
    url: root.querySelector('[data-role=url]'),
    frame: root.querySelector('[data-role=frame]'),
    open: root.querySelector('[data-role=open]'),
    run: root.querySelector('[data-role=run]'),
    shown: root.getAttribute('data-url') || null,
  };
}

function render(side, session) {
  const pane = panes[side];
  pane.pill.textContent = LABEL[session.state] || session.state;
  pane.pill.dataset.state = session.state;
  pane.url.textContent = session.url || session.detail || '';
  pane.open.href = session.url ? session.url + '/live' : '#';
  pane.open.style.visibility = session.url ? 'visible' : 'hidden';
  pane.run.href = session.runUrl || '#';
  pane.run.style.visibility = session.runUrl ? 'visible' : 'hidden';
  // The frame is bound to the tunnel that was live when it loaded. A restart replaces the URL,
  // so the pane has to be reloaded or it keeps showing the ended run's last screen.
  if (session.url && pane.shown !== session.url) {
    pane.shown = session.url;
    pane.frame.src = '/live/' + side + '?t=' + Date.now();
  }
}

async function poll() {
  try {
    const response = await fetch('/api/remote/status');
    const data = await response.json();
    for (const side of SIDES) if (data[side]) render(side, data[side]);
  } catch (error) {
    // The hub is a view over `gh`; a failed poll leaves the last known state on screen.
  }
}

async function command(side, action) {
  const pane = panes[side];
  pane.pill.textContent = action + ' …';
  pane.pill.dataset.state = 'starting';
  try {
    const response = await fetch('/api/remote/' + side + '/' + action, { method: 'POST' });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || response.statusText);
    render(side, data.session);
  } catch (error) {
    pane.pill.textContent = action + ' failed: ' + error.message;
    pane.pill.dataset.state = 'error';
  }
  poll();
}

for (const side of SIDES) {
  panes[side].root.querySelector('[data-role=stop]').onclick = () => command(side, 'stop');
  panes[side].root.querySelector('[data-role=restart]').onclick = () => command(side, 'restart');
}

setInterval(poll, 4000);
poll();
</script>
</body>
</html>
"""


LIVE_PAGE = """<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{{ title }}</title>
<style>
  :root { color-scheme: dark; --bg:#0b0d12; --panel:#141821; --edge:#232a37; --ink:#e8ecf4; --dim:#8d97a8; --accent:#7c9cff; --ok:#3ddc84; --bad:#ff6b6b; }
  * { box-sizing:border-box; }
  body { margin:0; background:var(--bg); color:var(--ink); font:14px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
  header { position:sticky; top:0; z-index:5; background:rgba(11,13,18,.94); backdrop-filter:blur(8px); border-bottom:1px solid var(--edge); padding:10px 16px; display:flex; gap:10px; align-items:center; flex-wrap:wrap; }
  h1 { font-size:15px; font-weight:600; margin:0; }
  .meta { color:var(--dim); font-size:12px; }
  .spacer { flex:1; }
  a.button, button.act { background:var(--panel); border:1px solid var(--edge); color:var(--ink); border-radius:8px; padding:6px 12px; font-size:12px; text-decoration:none; cursor:pointer; font-family:inherit; }
  a.button:hover, button.act:hover { border-color:var(--accent); }
  button.act.on { background:var(--accent); border-color:var(--accent); color:#0b0d12; font-weight:700; }
  main { padding:12px 16px 40px; display:flex; flex-direction:column; gap:12px; align-items:flex-start; }
  #stage { position:relative; border:1px solid var(--edge); border-radius:10px; overflow:hidden; background:#000; touch-action:none; }
  #shot { display:block; max-width:min(100%, 460px); max-height:calc(100vh - 220px); width:auto; height:auto; cursor:crosshair; }
  #ticks { position:absolute; inset:0; pointer-events:none; }
  .tick { position:absolute; width:16px; height:16px; margin:-8px 0 0 -8px; border:2px solid var(--ok); border-radius:50%; opacity:0; }
  .tick.show { animation:fade 1.6s ease-out; }
  @keyframes fade { from { opacity:1; transform:scale(1); } to { opacity:0; transform:scale(1.9); } }
  form.prompt { width:min(100%, 460px); display:flex; flex-direction:column; gap:8px; border:1px solid var(--edge); border-radius:12px; background:var(--panel); padding:12px 14px; }
  form.prompt label { font-size:11px; color:var(--dim); text-transform:uppercase; letter-spacing:.06em; }
  form.prompt textarea, form.prompt input[type=text] { background:#0e1218; color:var(--ink); border:1px solid var(--edge); border-radius:8px; padding:8px 10px; font:13px/1.5 inherit; width:100%; }
  form.prompt textarea { resize:vertical; min-height:64px; }
  form.prompt button { align-self:flex-start; background:var(--accent); color:#0b0d12; border:0; border-radius:8px; padding:7px 14px; font-size:12px; font-weight:700; cursor:pointer; }
  .row { display:flex; gap:8px; align-items:center; flex-wrap:wrap; }
  .status { color:var(--dim); font-size:12px; min-height:18px; }
  .status.bad { color:var(--bad); }
  code { font-family:ui-monospace, SFMono-Regular, Menlo, monospace; }
</style>
</head>
<body>
<header>
  <h1>{{ title }}</h1>
  <div class="meta"><b>{{ state.width }}×{{ state.height }}</b> · captured {{ state.at }} · {{ state.bytes }} B{% if state.error %} · <span style="color:#ff6b6b">{{ state.error }}</span>{% endif %}</div>
  <div class="spacer"></div>
  <button class="act on" id="mode-click" type="button">Click</button>
  <button class="act" id="mode-scroll" type="button">Scroll</button>
  <button class="act" id="back" type="button">Back</button>
  <button class="act" id="refresh" type="button">Refresh</button>
  <a class="button" href="/" target="_top">Parity gallery</a>
  <a class="button" href="/debug" target="_top">Debug log</a>
</header>
<main>
  <div id="stage">
    <img id="shot" src="{{ shot_src }}" alt="current device screen" draggable="false">
    <div id="ticks"></div>
  </div>
  <div class="status" id="status">Click on the screen to tap the device at that point; switch to Scroll to drag.</div>

  <form class="prompt" method="post" action="/api/debug/prompt">
    <label for="prompt">Prompt — used when the frame and the device disagree</label>
    <textarea id="prompt" name="prompt" maxlength="4000" placeholder="e.g. after tapping Sales the table is empty — it should list the last orders"></textarea>
    <div class="row">
      <input type="text" id="typebox" placeholder="text to type into the focused field">
      <button type="button" id="send-text">Type</button>
    </div>
    <div class="row">
      <button type="submit">Save prompt</button>
      <span class="meta">writes <code>debug/prompt-&lt;nnn&gt;.json</code> next to the screenshots</span>
    </div>
  </form>
</main>
<script>
const shot = document.getElementById("shot");
const stage = document.getElementById("stage");
const ticks = document.getElementById("ticks");
const status = document.getElementById("status");
const DEVICE = { w: {{ state.width }}, h: {{ state.height }} };
let mode = "click";
let dragging = null;

function setMode(next) {
  mode = next;
  document.getElementById("mode-click").classList.toggle("on", next === "click");
  document.getElementById("mode-scroll").classList.toggle("on", next === "scroll");
  stage.style.cursor = next === "click" ? "crosshair" : "grab";
  status.className = "status";
  status.textContent = next === "click"
    ? "Click on the screen to tap the device at that point."
    : "Drag on the screen to scroll the device (press, move, release).";
}

function point(event) {
  const rect = shot.getBoundingClientRect();
  // The frame is scaled to the page, so the point has to be mapped back to device pixels —
  // the coordinates adb takes are the device's, not the browser's.
  const x = Math.round((event.clientX - rect.left) * DEVICE.w / rect.width);
  const y = Math.round((event.clientY - rect.top) * DEVICE.h / rect.height);
  return { x: Math.max(0, Math.min(DEVICE.w - 1, x)), y: Math.max(0, Math.min(DEVICE.h - 1, y)) };
}

function mark(event) {
  const rect = shot.getBoundingClientRect();
  const dot = document.createElement("div");
  dot.className = "tick";
  dot.style.left = (event.clientX - rect.left) + "px";
  dot.style.top = (event.clientY - rect.top) + "px";
  ticks.appendChild(dot);
  requestAnimationFrame(() => dot.classList.add("show"));
  setTimeout(() => dot.remove(), 1800);
}

async function act(action, body) {
  status.className = "status";
  status.textContent = action + " …";
  try {
    const response = await fetch("{{ act_base }}" + action, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body || {}),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || response.statusText);
    if (data.shot) shot.src = data.shot;
    if (data.error) {
      // The action landed but the frame could not be read back: say so instead of showing a
      // stale screen as if it were current.
      status.className = "status bad";
      status.textContent = action + " fired, frame stale: " + data.error;
      return data;
    }
    status.textContent = action + " → " + data.width + "×" + data.height + " at " + data.at;
    return data;
  } catch (error) {
    status.className = "status bad";
    status.textContent = action + " failed: " + error.message;
    return null;
  }
}

shot.addEventListener("pointerdown", (event) => {
  event.preventDefault();
  const start = point(event);
  if (mode === "click") {
    mark(event);
    act("tap", start);
    return;
  }
  dragging = { start: start, rect: shot.getBoundingClientRect() };
  stage.style.cursor = "grabbing";
});

shot.addEventListener("pointermove", (event) => {
  if (!dragging) return;
  status.textContent = "scroll from " + dragging.start.x + "," + dragging.start.y + " to " + point(event).x + "," + point(event).y;
});

shot.addEventListener("pointerup", (event) => {
  if (!dragging) return;
  const end = point(event);
  const from = dragging.start;
  dragging = null;
  stage.style.cursor = "grab";
  if (Math.abs(end.y - from.y) < 12 && Math.abs(end.x - from.x) < 12) {
    act("tap", end);
    return;
  }
  act("swipe", { x: from.x, y: from.y, x2: end.x, y2: end.y, duration_ms: 320 });
});

document.getElementById("mode-click").onclick = () => setMode("click");
document.getElementById("mode-scroll").onclick = () => setMode("scroll");
document.getElementById("back").onclick = () => act("back", {});
document.getElementById("refresh").onclick = () => act("capture", {});
document.getElementById("send-text").onclick = () => {
  const box = document.getElementById("typebox");
  if (!box.value) return;
  act("text", { text: box.value });
};
setMode("click");
</script>
</body>
</html>
"""

LIVE_ERROR_PAGE = """<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>{{ title }}</title>
{% if retry %}<meta http-equiv="refresh" content="{{ retry }}">{% endif %}
<style>
  :root { color-scheme:dark; }
  body { margin:0; background:#0b0d12; color:#e8ecf4; font:14px/1.6 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; padding:32px; }
  h1 { font-size:16px; }
  pre { background:#141821; border:1px solid #232a37; border-radius:10px; padding:14px; white-space:pre-wrap; color:#ff9b9b; }
  a { color:#7c9cff; }
</style></head>
<body>
<h1>{{ title }}</h1>
<pre>{{ error }}</pre>
{% if run_url %}<p>The run is <a href="{{ run_url }}" target="_blank" rel="noopener">{{ run_url }}</a> — its
<b>Serve the live device</b> step logs why no tunnel appeared.</p>{% endif %}
<p>With <code>--remote</code> this pane proxies the GitHub Actions runner for this side: press
<b>Restart</b> on the <a href="/live">live devices</a> page and reload once its tunnel appears.
Without it the live page drives an attached device over adb — start one
(<code>adb start-server</code>, an emulator, or a phone with USB debugging) and reload.</p>
<p>The rest of the preview works without a device: <a href="/">parity gallery</a>.</p>
</body>
</html>
"""

def selftest(dump: Optional[Path] = None) -> int:
    """Prove the gallery serves every frame it lists.

    A page can render while every `<img>` answers 500 — that is exactly how a relative `--dump`
    shipped once — so the check reads the frames back instead of trusting the markup.
    """
    if dump is None:
        from PIL import Image

        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            for side in SIDES:
                folder = root / side
                folder.mkdir(parents=True)
                Image.new("RGB", (32, 96), (20, 24, 33)).save(folder / "01-launcher.png")
            (root / "meta.json").write_text("{}", encoding="utf-8")
            return selftest(root)

    dump = Path(dump).resolve()
    pairs = labels_in(dump)
    if not pairs:
        print(f"[ui-parity] selftest: no frames in {dump}", flush=True)
        return 1

    client = create_app(dump).test_client()
    failures: list[str] = []
    for label, sides in pairs.items():
        for side in sides:
            response = client.get(f"/img/{side}/{label}.webp")
            body = response.data
            served = body.startswith(b"RIFF") or body.startswith(b"\x89PNG")
            print(
                f"[ui-parity] selftest: {side}/{label} -> {response.status_code} "
                f"{len(body)}B {response.mimetype}",
                flush=True,
            )
            if response.status_code != 200 or not served:
                failures.append(f"{side}/{label}: {response.status_code} {len(body)}B")

    failures.extend(_selftest_caching(client, pairs))

    if failures:
        print("[ui-parity] selftest FAILED: " + ", ".join(failures), flush=True)
        return 1
    print(f"[ui-parity] selftest OK: {len(pairs)} labels served", flush=True)
    return 0


def _selftest_caching(client, pairs: dict[str, dict[str, Path]]) -> list[str]:
    """Every route revalidates on a content hash, so a refresh costs no bytes for old frames."""
    failures: list[str] = []
    label, sides = next(iter(pairs.items()))
    side = next(iter(sides))
    for path in (f"/img/{side}/{label}.webp", f"/raw/{side}/{label}.png", "/", "/meta.json"):
        first = client.get(path)
        tag = first.headers.get("ETag", "")
        if not tag:
            failures.append(f"{path}: no ETag")
            continue
        if "no-cache" not in first.headers.get("Cache-Control", ""):
            failures.append(f"{path}: Cache-Control {first.headers.get('Cache-Control')!r}")
        again = client.get(path, headers={"If-None-Match": tag})
        if again.status_code != 304 or again.data:
            failures.append(f"{path}: If-None-Match -> {again.status_code} {len(again.data)}B")

    # The tag must be a hash of the bytes, not of the file's mtime: re-saving a frame with
    # identical content (which a fetch does) must not invalidate every browser cache entry.
    source = sides[side]
    before = client.get(f"/raw/{side}/{label}.png").headers.get("ETag")
    original = source.read_bytes()
    source.write_bytes(original)
    after = client.get(f"/raw/{side}/{label}.png").headers.get("ETag")
    if before != after:
        failures.append(f"/raw/{side}/{label}.png: ETag moved with the mtime ({before} -> {after})")
    return failures


def main(argv: Optional[list[str]] = None) -> int:
    parser = argparse.ArgumentParser(prog="ui_parity.preview", description=__doc__)
    parser.add_argument("--host", default="0.0.0.0")
    parser.add_argument("--port", type=int, default=int(os.environ.get("PORT", "12000")))
    parser.add_argument("--dump", default=str(fetch_mod.DEFAULT_DUMP))
    parser.add_argument(
        "--baseline",
        action="store_true",
        help="serve the frames committed under tools/ui_parity/baseline instead of a fetched dump",
    )
    parser.add_argument("--refresh", action="store_true", help="fetch the newest artifacts before serving")
    parser.add_argument(
        "--platform",
        choices=("android", "ios"),
        default="android",
        help="/live drives an Android device over adb (default) or an iOS simulator over the portal",
    )
    parser.add_argument(
        "--portal-url",
        default=os.environ.get("APEX_IOS_PORTAL_URL", "http://127.0.0.1:6643"),
        help="droidrun/ios-portal base URL for --platform ios",
    )
    parser.add_argument(
        "--remote",
        action="store_true",
        help="/live proxies both GitHub Actions runners' tunnels instead of driving a local device",
    )
    parser.add_argument(
        "--remote-minutes",
        type=int,
        default=None,
        help="how long a Restart asks the runner to keep its tunnel up (workflow default when unset)",
    )
    parser.add_argument(
        "--remote-ref",
        default=os.environ.get("APEX_LIVE_REF") or None,
        help="branch whose live runs to follow and dispatch (default: the default branch)",
    )
    parser.add_argument("--selftest", action="store_true", help="check every frame loads, then exit")
    args = parser.parse_args(argv)

    # The committed frames make the gallery work on a fresh clone: no workflow artifact, no
    # network, both sides already on disk.
    dump = Path(args.dump) if not args.baseline else Path(__file__).resolve().parent / "baseline"
    if args.baseline and args.refresh:
        print("[ui-parity] --baseline serves the committed frames; ignoring --refresh", flush=True)
        args.refresh = False
    if args.selftest:
        return selftest(dump)
    if args.refresh:
        try:
            fetch_mod.fetch(branch="main", dump=dump)
        except Exception as exc:  # noqa: BLE001 - serve whatever is already on disk
            print(f"[ui-parity] refresh failed: {exc}", flush=True)

    remote = None
    if args.remote:
        remote = RemoteLive(
            RemoteSessions(minutes=args.remote_minutes, ref=args.remote_ref)
        )
        print("[ui-parity] /live proxies the ios-live-device and android-live-device tunnels", flush=True)
    app = create_app(dump, platform=args.platform, portal_url=args.portal_url, remote=remote)
    print(f"[ui-parity] serving {dump} on http://{args.host}:{args.port} ({args.platform})", flush=True)
    app.run(host=args.host, port=args.port, threaded=True)
    return 0


if __name__ == "__main__":  # pragma: no cover - CLI
    sys.exit(main())
