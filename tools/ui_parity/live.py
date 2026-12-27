"""Drive the device from the preview page: tap, scroll, back — then show what happened.

The gallery compares captured artifacts, which is useless while a workspace is being debugged:
the reviewer sees a frame, wants the control under it, and has no way to say "that one". This
module owns the missing half — the current screen, an action fired at a point on that screen,
and the screenshot taken *after* the action, which is what the page then shows. Nothing is
inferred from a dump, so the frame on screen is always the frame the device is displaying.

`Adb` is imported lazily: the preview serves the gallery on a machine with no device attached.
"""

from __future__ import annotations

import threading
import time
from typing import Optional

# Device-resolution actions are serialised: two taps fired at once interleave on the shell and
# the frame captured after the first can show the result of neither.
ACTIONS = ("tap", "swipe", "capture", "back", "home", "enter", "text")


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
        self._shot = self.adb.run("exec-out", "screencap", "-p", binary=True) or b""
        self._size = self.adb.screen_size()
        self._at = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())

    def state(self) -> dict:
        with self._lock:
            if not self._shot:
                self._capture()
            return {
                "width": self._size[0],
                "height": self._size[1],
                "at": self._at,
                "bytes": len(self._shot),
                "serial": self._serial,
                "last": self._last_action,
            }

    def shot(self) -> tuple[bytes, str]:
        with self._lock:
            if not self._shot:
                self._capture()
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
                "ok": True,
                "action": self._last_action,
                "at": self._at,
                "width": self._size[0],
                "height": self._size[1],
            }
