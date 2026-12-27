"""Side-by-side iOS/Android screenshot preview.

The point of the harness: one row per labelled frame with the iOS build on the left and the
Android reference on the right, both served as WebP so a phone-width retina PNG does not cost
4 MB a page load. PNGs stay the artifact of record; the WebP copies are a cache under
`<dump>/.webp/` and are rebuilt when the source is newer.

    python3 -m tools.ui_parity.preview --port 12000           # serve the last fetch
    python3 -m tools.ui_parity.preview --port 12000 --watch   # also poll GitHub every 2 min

Open `/` for the gallery, `/meta.json` for what the last fetch saw, `GET /refresh` to pull the
newest artifacts from GitHub Actions without restarting the server.
"""

from __future__ import annotations

import argparse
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

from flask import Flask, Response, abort, render_template_string, request, send_file

from . import fetch as fetch_mod

SIDES = ("ios", "android")
SIDE_TITLES = {"ios": "iOS", "android": "Android (reference)"}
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


def create_app(dump: Path = fetch_mod.DEFAULT_DUMP) -> Flask:
    app = Flask(__name__)
    # Absolute: Flask resolves a relative path in `send_file` against the app's root_path
    # (`tools/ui_parity`), not the process working directory, so a relative `--dump` served a
    # 500 for every frame while the page itself rendered fine.
    dump = Path(dump).expanduser().resolve()
    dump.mkdir(parents=True, exist_ok=True)
    cache = dump / ".webp"
    cache.mkdir(parents=True, exist_ok=True)
    lock = threading.Lock()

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
    parser.add_argument("--watch", action="store_true", help="re-fetch every --interval seconds")
    parser.add_argument("--interval", type=float, default=120.0)
    parser.add_argument("--selftest", action="store_true", help="check every frame loads, then exit")
    args = parser.parse_args(argv)

    # The committed frames make the gallery work on a fresh clone: no workflow artifact, no
    # network, both sides already on disk.
    dump = Path(args.dump) if not args.baseline else Path(__file__).resolve().parent / "baseline"
    if args.baseline and (args.refresh or args.watch):
        print("[ui-parity] --baseline serves the committed frames; ignoring --refresh/--watch", flush=True)
        args.refresh = args.watch = False
    if args.selftest:
        return selftest(dump)
    if args.refresh:
        try:
            fetch_mod.fetch(branch="main", dump=dump)
        except Exception as exc:  # noqa: BLE001 - serve whatever is already on disk
            print(f"[ui-parity] refresh failed: {exc}", flush=True)

    if args.watch:
        def loop() -> None:
            while True:
                time.sleep(args.interval)
                try:
                    fetch_mod.fetch(branch="main", dump=dump)
                except Exception as exc:  # noqa: BLE001
                    print(f"[ui-parity] watch refresh failed: {exc}", flush=True)

        threading.Thread(target=loop, daemon=True).start()

    app = create_app(dump)
    print(f"[ui-parity] serving {dump} on http://{args.host}:{args.port}", flush=True)
    app.run(host=args.host, port=args.port, threaded=True)
    return 0


if __name__ == "__main__":  # pragma: no cover - CLI
    sys.exit(main())
