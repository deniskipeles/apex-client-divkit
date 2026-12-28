"""Drive a device from the preview page: tap, scroll, back — then show what happened.

The gallery compares captured artifacts, which is useless while a workspace is being debugged:
the reviewer sees a frame, wants the control under it, and has no way to say "that one". This
module owns the missing half — the current screen, an action fired at a point on that screen,
and the screenshot taken *after* the action, which is what the page then shows. Nothing is
inferred from a dump, so the frame on screen is always the frame the device is displaying.

Two devices implement the same three calls (`state`, `shot`, `act`), so the page is identical:

- `LiveDevice` — an Android device over adb.
- `PortalDevice` — an iOS simulator driven through the `droidrun/ios-portal` XCUITest server the
  iOS debug workflow already uses (`POST /gestures/tap`, `/gestures/swipe`, `/gestures/back`,
  `/inputs/type`, `GET /vision/screenshot`, `GET /state`). It speaks HTTP, so this works on a
  macOS runner where the simulator lives, and `--platform ios --portal-url` selects it here.
- `TunnelDevice` — another *preview server*, on a GitHub Actions runner, over its Cloudflare
  tunnel. The runner owns the device (adb or the portal) and the capture, so this side only
  forwards the three calls to the runner's own `/live` surface. That is what makes a slow local
  machine usable: the device work happens on the runner and this Flask app stays a proxy.

`Adb` is imported lazily: the preview serves the gallery on a machine with no device attached.
"""

from __future__ import annotations

import json
import struct
import threading
import time
import urllib.error
import urllib.request
from typing import Optional

# Device-resolution actions are serialised: two taps fired at once interleave on the shell and
# the frame captured after the first can show the result of neither.
ACTIONS = ("tap", "swipe", "capture", "back", "home", "enter", "text")

PORTAL_ACTIONS = ("tap", "swipe", "capture", "back", "text")


class LiveDevice:
    """The attached device as the preview pages see it: one screen, one action at a time."""

    def __init__(self, serial: Optional[str] = None, settle: float = 1.2) -> None:
        self._serial = serial
        self._settle = settle
        self._lock = threading.Lock()
        self._adb = None
        self._shot: bytes = b""
        self._at: Optional[str] = None
        self._size: tuple[int, int] = (0, 0)
        self._last_action: Optional[dict] = None
        self._error: Optional[str] = None

    # ------------------------------------------------------------------ device
    @property
    def adb(self):
        if self._adb is None:
            from ..android_ui_debug.adb import Adb

            adb = Adb(serial=self._serial)
            adb.ensure_device()
            self._adb = adb
        return self._adb

    def _capture(self) -> None:
        # A software-rendered emulator can take longer to encode a frame than the shell timeout,
        # and an action that already landed must not look like a failed one: keep the previous
        # frame and report the capture, so the page stays usable while the frame is stale.
        try:
            payload = self.adb.run("exec-out", "screencap", "-p", binary=True)
        except Exception as error:  # noqa: BLE001 - any capture failure is stale, not fatal
            self._error = f"screencap failed: {error}"
            return
        self._shot = payload or b""
        self._size = self.adb.screen_size()
        self._at = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
        self._error = None

    def state(self) -> dict:
        with self._lock:
            if not self._shot:
                self._capture()
            if not self._shot and self._error:
                raise RuntimeError(self._error)
            return {
                "width": self._size[0],
                "height": self._size[1],
                "at": self._at,
                "bytes": len(self._shot),
                "serial": self._serial,
                "last": self._last_action,
                "error": self._error,
            }

    def shot(self) -> tuple[bytes, str]:
        with self._lock:
            if not self._shot:
                self._capture()
            if not self._shot and self._error:
                raise RuntimeError(self._error)
            return self._shot, self._at or ""

    # ----------------------------------------------------------------- actions
    def act(self, action: str, **kwargs) -> dict:
        """Fires one device action, waits for the screen to settle, and captures what is shown."""
        if action not in ACTIONS:
            raise ValueError(f"unknown action {action!r}")
        with self._lock:
            adb = self.adb
            if action == "tap":
                adb.tap(int(kwargs["x"]), int(kwargs["y"]))
            elif action == "swipe":
                adb.swipe(
                    int(kwargs["x"]),
                    int(kwargs["y"]),
                    int(kwargs["x2"]),
                    int(kwargs["y2"]),
                    int(kwargs.get("duration_ms", 300)),
                )
            elif action == "text":
                text = str(kwargs.get("text", ""))
                if not text:
                    raise ValueError("text is empty")
                adb.input_text(text)
            elif action == "back":
                adb.keyevent(4)
            elif action == "home":
                adb.keyevent(3)
            elif action == "enter":
                adb.keyevent(66)
            if action != "capture":
                time.sleep(float(kwargs.get("settle", self._settle)))
            self._capture()
            self._last_action = {
                "action": action,
                "at": self._at,
                **{key: value for key, value in kwargs.items() if key != "settle"},
            }
            return {
                "ok": self._error is None,
                "error": self._error,
                "action": self._last_action,
                "at": self._at,
                "width": self._size[0],
                "height": self._size[1],
            }


def png_size(payload: bytes) -> Optional[tuple[int, int]]:
    """The frame's pixel size, read from the IHDR chunk."""
    if len(payload) < 24 or payload[:8] != b"\x89PNG\r\n\x1a\n" or payload[12:16] != b"IHDR":
        return None
    width, height = struct.unpack(">II", payload[16:24])
    return (width, height) if width and height else None


class PortalDevice:
    """An iOS simulator through the portal's HTTP contract.

    Coordinates are the trap here: `GET /vision/screenshot` answers **pixels** (a 3x device is
    1290 wide) while `/gestures/tap` and `/gestures/swipe` take **points** (430 wide, from
    `UIScreen.main.bounds`). Posting a pixel coordinate taps at three times the intended spot,
    which looks like "the tap missed" rather than "the units are wrong", so every point the page
    sends is divided by the frame-to-bounds ratio before it reaches the portal.
    """

    def __init__(self, base_url: str, settle: float = 1.6, timeout: float = 30.0) -> None:
        self.base_url = base_url.rstrip("/")
        self._settle = settle
        self._timeout = timeout
        self._lock = threading.Lock()
        self._shot: bytes = b""
        self._at: Optional[str] = None
        self._pixels: tuple[int, int] = (0, 0)
        self._bounds: tuple[float, float] = (0.0, 0.0)
        self._last_action: Optional[dict] = None

    # ------------------------------------------------------------------ transport
    def _request(self, method: str, path: str, body: Optional[dict] = None) -> bytes:
        data = None
        headers = {}
        if body is not None:
            data = json.dumps(body).encode("utf-8")
            headers["Content-Type"] = "application/json"
        request = urllib.request.Request(self.base_url + path, data=data, headers=headers, method=method)
        try:
            with urllib.request.urlopen(request, timeout=self._timeout) as answer:
                return answer.read()
        except urllib.error.HTTPError as error:
            detail = error.read()[:400].decode("utf-8", "replace")
            raise RuntimeError(f"portal {method} {path} -> {error.code}: {detail}") from error

    def _bounds_points(self) -> tuple[float, float]:
        try:
            state = json.loads(self._request("GET", "/state") or b"{}")
            bounds = state.get("device_context", {}).get("screen_bounds", {})
            width, height = float(bounds["width"]), float(bounds["height"])
            if width > 0 and height > 0:
                return width, height
        except Exception:  # noqa: BLE001 - a stale bounds read is not fatal, the frame is
            pass
        return self._bounds

    def _capture(self) -> None:
        self._shot = self._request("GET", "/vision/screenshot") or b""
        self._pixels = png_size(self._shot) or self._pixels
        self._bounds = self._bounds_points() or (float(self._pixels[0]), float(self._pixels[1]))
        self._at = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())

    def _scale(self) -> float:
        if not self._pixels[0] or not self._bounds[0]:
            return 1.0
        return self._pixels[0] / self._bounds[0]

    def _points(self, x: float, y: float) -> tuple[float, float]:
        scale = self._scale()
        return (round(float(x) / scale, 1), round(float(y) / scale, 1))

    # ------------------------------------------------------------------ surface
    def state(self) -> dict:
        with self._lock:
            if not self._shot:
                self._capture()
            return {
                "width": self._pixels[0],
                "height": self._pixels[1],
                "at": self._at,
                "bytes": len(self._shot),
                "serial": self.base_url,
                "last": self._last_action,
            }

    def shot(self) -> tuple[bytes, str]:
        with self._lock:
            if not self._shot:
                self._capture()
            return self._shot, self._at or ""

    def act(self, action: str, **kwargs) -> dict:
        if action not in PORTAL_ACTIONS:
            raise ValueError(f"unknown action {action!r}")
        with self._lock:
            if not self._shot or not self._pixels[0]:
                # The conversion needs a frame: pixels-to-points has no ratio before the first
                # capture, and a tap fired at scale 1 lands at three times the intended spot.
                self._capture()
            if action == "tap":
                x, y = self._points(kwargs["x"], kwargs["y"])
                # The portal taps the centre of an NSCoder rect, so a zero-size rect is a point.
                self._request("POST", "/gestures/tap", {"rect": f"{{{{{x}, {y}}}, {{0, 0}}}}"})
            elif action == "swipe":
                x1, y1 = self._points(kwargs["x"], kwargs["y"])
                x2, y2 = self._points(kwargs["x2"], kwargs["y2"])
                self._request(
                    "POST",
                    "/gestures/swipe",
                    {"x1": x1, "y1": y1, "x2": x2, "y2": y2, "durationMs": int(kwargs.get("duration_ms", 300))},
                )
            elif action == "back":
                self._request("POST", "/gestures/back", {})
            elif action == "text":
                text = str(kwargs.get("text", ""))
                if not text:
                    raise ValueError("text is empty")
                self._request("POST", "/inputs/type", {"text": text, "clear": False})
            if action != "capture":
                time.sleep(float(kwargs.get("settle", self._settle)))
            self._capture()
            self._last_action = {
                "action": action,
                "at": self._at,
                **{key: value for key, value in kwargs.items() if key != "settle"},
            }
            return {
                "ok": True,
                "action": self._last_action,
                "at": self._at,
                "width": self._pixels[0],
                "height": self._pixels[1],
            }


class TunnelDevice:
    """Another preview server — on a GitHub Actions runner — over its Cloudflare tunnel.

    The runner already drives the device and captures the frame, so there is nothing to infer
    here: `state`, `shot` and `act` are the runner's own `/api/live/state`, `/live/shot.png` and
    `/api/live/<action>`. A dead tunnel is reported as a failed call rather than an empty frame,
    because a blank screen reads as "the app is white" instead of "the run ended".
    """

    def __init__(self, base_url: str, timeout: float = 120.0) -> None:
        self.base_url = base_url.rstrip("/")
        self._timeout = timeout
        self._lock = threading.Lock()

    def _request(self, method: str, path: str, body: Optional[dict] = None) -> bytes:
        data = None
        headers = {"User-Agent": "apex-ui-parity"}
        if body is not None:
            data = json.dumps(body).encode("utf-8")
            headers["Content-Type"] = "application/json"
        request = urllib.request.Request(self.base_url + path, data=data, headers=headers, method=method)
        try:
            with urllib.request.urlopen(request, timeout=self._timeout) as answer:
                return answer.read()
        except urllib.error.HTTPError as error:
            detail = error.read()[:400].decode("utf-8", "replace")
            raise RuntimeError(f"{self.base_url}{path} -> {error.code}: {detail}") from error
        except urllib.error.URLError as error:
            raise RuntimeError(f"{self.base_url}{path} failed: {error.reason}") from error

    def _json(self, method: str, path: str, body: Optional[dict] = None) -> dict:
        try:
            return json.loads(self._request(method, path, body) or b"{}")
        except json.JSONDecodeError as error:
            raise RuntimeError(f"{self.base_url}{path} answered non-JSON: {error}") from error

    def state(self) -> dict:
        return self._json("GET", "/api/live/state")

    def shot(self) -> tuple[bytes, str]:
        with self._lock:
            # The runner marks frames `no-cache`, but the tunnel in front of it does not know
            # that: a cache-buster is what keeps the page showing the press it just made.
            payload = self._request("GET", f"/live/shot.png?t={int(time.time() * 1000)}")
        return payload, time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())

    def act(self, action: str, **kwargs) -> dict:
        result = self._json("POST", f"/api/live/{action}", dict(kwargs))
        # The runner's frame path is its own; the caller rewrites `shot` to this server's route.
        result.pop("shot", None)
        return result

