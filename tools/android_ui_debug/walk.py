"""Open every workspace on a device, touch its controls, and report what broke.

A scenario asserts what an author already knows to look for; this instead *explores*: it taps
each control the screen offers, types into each field it finds, and judges the result from
what the app did (screen changed? error in logcat?) rather than from an expectation. Findings
are posted to the parity preview server's live log so a reviewer watches the same session.

    python3 -m tools.android_ui_debug.walk --debug-url http://127.0.0.1:12000
"""

from __future__ import annotations

import argparse
import base64
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request
from dataclasses import dataclass, field
from pathlib import Path
from typing import Iterable, Optional

from .adb import Adb
from .ui import UiNode, parse_ui_xml, summarize

PACKAGE = "io.apexkit.client.terminal"
ACTIVITY = f"{PACKAGE}/com.example.MainActivity"

# Logcat lines that mean the card asked for something the engine could not do. These are the
# codes AGENTS.md documents as real defects, not noise.
ERROR_PATTERNS = (
    ("Unknown operation", "engine refused an operation the card asked for"),
    ("missing .* argument", "a card action omitted a required argument"),
    ("Record .* not found", "an action ran before the record it needs existed"),
    ("Unable to start activity", "an intent could not be resolved"),
    ("FATAL EXCEPTION", "the app crashed"),
    ("java.lang.IllegalStateException", "an illegal state reached the engine"),
    ("org.json.JSONException", "a card payload was not valid JSON"),
)

# Controls that navigate away from the thing under test; touching them ends a pass.
LEAVE_LABELS = re.compile(r"^(Return to Hub|Hub|Back|Close|Cancel|Dismiss)$", re.I)


@dataclass
class Finding:
    workspace: str
    action: str
    target: str
    effect: str
    verdict: str = "ok"
    note: str = ""

    def as_payload(self, shot: Optional[bytes] = None) -> dict:
        payload = {
            "workspace": self.workspace,
            "action": self.action,
            "target": self.target,
            "effect": self.effect,
            "verdict": self.verdict,
            "note": self.note,
        }
        if shot:
            payload["shot"] = base64.b64encode(shot).decode("ascii")
        return payload


@dataclass
class Walker:
    adb: Adb
    debug_url: Optional[str] = None
    artifacts: Optional[Path] = None
    settle: float = 1.2
    text_waits: float = 25.0
    findings: list[Finding] = field(default_factory=list)
    _errors_seen: int = 0
    _names: dict[int, str] = field(default_factory=dict)

    # ---------------------------------------------------------------- plumbing
    def post(self, finding: Finding, shot: Optional[bytes] = None) -> None:
        self.findings.append(finding)
        marker = {"ok": "  ", "warn": "!!", "bad": "XX", "info": ".."}[finding.verdict]
        print(f"{marker} [{finding.workspace}] {finding.action}: {finding.target} -> {finding.effect}", flush=True)
        if not self.debug_url:
            return
        try:
            body = json.dumps(finding.as_payload(shot)).encode("utf-8")
            request = urllib.request.Request(
                f"{self.debug_url.rstrip('/')}/api/debug/step",
                data=body,
                headers={"Content-Type": "application/json"},
                method="POST",
            )
            urllib.request.urlopen(request, timeout=20).read()
        except (urllib.error.URLError, OSError, ValueError) as error:  # noqa: BLE001
            print(f"[walk] preview post failed: {error}", flush=True)

    def frame(self) -> bytes:
        if not self.artifacts:
            return b""
        target = self.artifacts / "walk-latest.png"
        try:
            self.adb.screencap(target)
            return target.read_bytes()
        except OSError:
            return b""

    def dump(self) -> list[UiNode]:
        return parse_ui_xml(self.adb.dump_ui())

    def dismiss_blocker(self) -> bool:
        """Clear an ANR / "app stopped" dialog, which otherwise eats every tap.

        A slow emulator raises the system ANR dialog while a card is still laying out; input
        then goes to the dialog, so a tap reads as "screen did not change" and the walk reports
        an inert control that is not inert. Tapping Wait resumes the app under test.
        """
        for node in self.dump():
            label = (node.label or "").strip()
            if label in ("Wait", "Close app") or "isn't responding" in label:
                if label == "Wait" and node.bounds is not None:
                    x, y = node.center
                    self.adb.tap(x, y)
                    time.sleep(2.0)
                    return True
        return False

    def wait_idle(self, timeout: float = 30.0) -> str:
        """Waits until two consecutive dumps match, so a verdict is not judged mid-render."""
        deadline = time.time() + timeout
        previous = self.adb.dump_ui()
        while time.time() < deadline:
            self.dismiss_blocker()
            time.sleep(2.0)
            current = self.adb.dump_ui()
            if current and current == previous:
                return current
            previous = current
        return self.adb.dump_ui()

    def tap(self, node: UiNode) -> None:
        self.dismiss_blocker()
        x, y = node.center
        self.adb.tap(x, y)
        self.pause()

    def pause(self, seconds: Optional[float] = None) -> None:
        time.sleep(self.settle if seconds is None else seconds)

    def wait_for_text(self, text: str, timeout: Optional[float] = None) -> bool:
        deadline = time.time() + (timeout if timeout is not None else self.text_waits)
        while time.time() < deadline:
            self.dismiss_blocker()
            if any(text.lower() in (node.label or "").lower() for node in self.dump()):
                return True
            time.sleep(1.5)
        return False

    # ------------------------------------------------------------------ checks
    def new_errors(self) -> list[str]:
        """Logcat lines matching a defect pattern since the last check."""
        try:
            out = self.adb.app_error_log(PACKAGE)
        except Exception:  # noqa: BLE001 - diagnostics must not end a walk
            return []
        hits = []
        for line in out.splitlines():
            for pattern, meaning in ERROR_PATTERNS:
                if re.search(pattern, line):
                    hits.append(f"{meaning}: {line.strip()[:200]}")
        fresh = hits[self._errors_seen :]
        self._errors_seen = len(hits)
        return fresh

    def judge(self, workspace: str, action: str, target: str, before: str, after: str, *, shot: bool = True) -> None:
        errors = self.new_errors()
        changed = before != after
        if errors:
            self.post(Finding(workspace, action, target, errors[0], "bad", "; ".join(errors[:2])), self.frame() if shot else None)
            return
        if not changed:
            self.post(
                Finding(workspace, action, target, "screen did not change", "warn", "the control may be inert"),
                self.frame() if shot else None,
            )
            return
        self.post(Finding(workspace, action, target, "screen changed", "ok"), self.frame() if shot else None)

    # ------------------------------------------------------------------- walk
    def interactive(self, nodes: Iterable[UiNode]) -> list[UiNode]:
        """Text-bearing nodes, deduplicated by label.

        Compose reports `clickable=false` on the Text itself — the tap target is an ancestor
        the tree does not attribute, so the label is what gets tapped and the app decides
        whether that coordinate is live. Judging that is the whole point of the walk.
        """
        seen: set[str] = set()
        out: list[UiNode] = []
        for node in nodes:
            label = (node.label or "").strip()
            if not label or label in seen or len(label) > 60:
                continue
            if node.bounds is None or node.bounds.height < 20:
                continue
            if node.bounds.top < 180:  # the app bar's own controls are not the card
                continue
            if node.class_name.endswith("EditText"):
                continue
            seen.add(label)
            out.append(node)
        return out

    LAUNCHER_SIGNATURE = "Search workspaces"

    def open_launcher(self) -> bool:
        """The launcher, not the workspace a cold start resumes.

        The engine restores the last workspace on launch, so a walk has to leave it the way a
        user does: the standout pill opens the workspace app bar, and its Hub button lands on
        the launcher. Back is not an exit — it pops the card stack — so it is only a fallback.
        """
        self.adb.force_stop(PACKAGE)
        time.sleep(1.0)
        self.adb.clear_logcat()
        self.adb.start(PACKAGE)
        for _ in range(6):
            if self.wait_for_text(self.LAUNCHER_SIGNATURE, timeout=25):
                return True
            pill = next(
                (n for n in self.dump() if n.clickable and "Workspace menu" in (n.content_desc or "")),
                None,
            )
            if pill is not None:
                self.tap(pill)
                time.sleep(3.0)
                hub = next((n for n in self.dump() if (n.text or "").strip() == "Hub"), None)
                if hub is not None:
                    self.tap(hub)
                    time.sleep(4.0)
                    continue
            self.adb.keyevent(4)
            time.sleep(2.0)
        return self.wait_for_text(self.LAUNCHER_SIGNATURE, timeout=20)

    CARD_MIN_WIDTH = 400
    CARD_MIN_HEIGHT = 250

    def cards_in(self, nodes: list[UiNode]) -> list[tuple[UiNode, str]]:
        """`[(card rect, title)]` for the launcher grid.

        The title is the widest text node in the card's top third: the badge and the version
        pill sit above it and are narrow, so "first text node" named a card "2" or "v1.0.0".
        """
        width, height = self.adb.screen_size()
        out: list[tuple[UiNode, str]] = []
        for card in nodes:
            if not (
                card.clickable
                and card.bounds
                and card.bounds.width >= self.CARD_MIN_WIDTH
                and card.bounds.height >= self.CARD_MIN_HEIGHT
                and card.bounds.top > 430
                and card.bounds.bottom < height - 40
            ):
                continue
            titles = [
                n
                for n in nodes
                if (n.text or "").strip()
                and n.bounds
                and n.bounds.height >= 40
                and card.bounds.left <= n.bounds.left
                and n.bounds.right <= card.bounds.right
                and card.bounds.top + 20 <= n.bounds.top <= card.bounds.top + 340
            ]
            if not titles:
                continue
            widest = max(titles, key=lambda n: n.bounds.width)
            out.append((card, widest.text.strip().splitlines()[0]))
        return out

    def scroll_home(self) -> None:
        width, height = self.adb.screen_size()
        for _ in range(3):
            self.adb.swipe(int(width / 2), int(height * 0.35), int(width / 2), int(height * 0.8))
            time.sleep(1.5)

    def workspaces(self) -> list[UiNode]:
        """Every launcher card, discovered by scrolling, each re-found by name before use."""
        names: list[str] = []
        width, height = self.adb.screen_size()
        for _ in range(5):
            for _, title in self.cards_in(self.dump()):
                if title not in names:
                    names.append(title)
                self._names[title] = title
            before = list(names)
            self.adb.swipe(int(width / 2), int(height * 0.8), int(width / 2), int(height * 0.35))
            time.sleep(2.0)
            if names == before:
                break
        self.scroll_home()
        cards: list[UiNode] = []
        for name in names:
            card = self.find_card(name)
            if card is not None:
                cards.append(card)
        return cards

    def find_card(self, name: str) -> Optional[UiNode]:
        """Scrolls to the card titled `name`, because a swipe invalidates every rect."""
        width, height = self.adb.screen_size()
        self.scroll_home()
        for _ in range(5):
            for card, title in self.cards_in(self.dump()):
                if title == name:
                    self._names[id(card)] = name
                    return card
            self.adb.swipe(int(width / 2), int(height * 0.8), int(width / 2), int(height * 0.35))
            time.sleep(2.0)
        return None

    def open_workspace(self, card: UiNode) -> bool:
        workspace = self.name_of(card)
        live = self.find_card(workspace) or card
        self.tap(live)
        found = self.wait_for_text(workspace.split()[0], timeout=45)
        self.wait_idle()
        self.post(
            Finding(workspace, "open workspace", workspace, "hub rendered" if found else "hub did not appear", "ok" if found else "bad"),
            self.frame(),
        )
        return found

    def name_of(self, card: UiNode) -> str:
        return self._names.get(id(card)) or (card.text or "").strip()

    def tabs(self) -> list[UiNode]:
        """Bottom nav labels: text nodes in the lower eighth of the screen."""
        width, height = self.adb.screen_size()
        out = []
        for node in self.interactive(self.dump()):
            if node.bounds and node.bounds.top > height * 0.86:
                out.append(node)
        return out

    def sweep(self, workspace: str) -> None:
        tabs = self.tabs()
        if not tabs:
            self.post(Finding(workspace, "find tabs", "bottom nav", "no tab labels in the tree", "warn"), self.frame())
        for tab in tabs:
            label = tab.label.strip()
            before = self.wait_idle()
            self.tap(tab)
            after = self.wait_idle()
            self.judge(workspace, "open tab", label, before, after)
            self.sweep_controls(workspace, tab=label)

    def sweep_controls(self, workspace: str, tab: str = "") -> None:
        """Taps each control on the current screen once, judging what it did."""
        controls = self.interactive(self.dump())
        # Re-dumping after every tap invalidates coordinates, so re-find each label by name.
        for index, control in enumerate(controls):
            label = control.label.strip()
            if LEAVE_LABELS.match(label):
                continue
            nodes = self.dump()
            match = next((n for n in self.interactive(nodes) if n.label.strip() == label), None)
            if match is None:
                continue
            before = self.wait_idle()
            self.tap(match)
            after = self.wait_idle()
            self.judge(workspace, f"tap{tabs_suffix(tab)}", label, before, after, shot=index < 12)
            self.fill_fields(workspace, label)
            if index >= 24:
                break

    def fill_fields(self, workspace: str, after: str) -> None:
        nodes = self.dump()
        fields = [n for n in nodes if n.class_name.endswith("EditText") or n.resource_id.endswith("edit")]
        for node in fields[:2]:
            if node.bounds is None:
                continue
            self.tap(node)
            self.adb.input_text("5")
            self.pause(1.5)
            self.judge(workspace, "type 5", node.label or node.resource_id, "", self.adb.dump_ui())
            self.adb.keyevent(4)  # close the keyboard
            self.pause(1.0)

    def back_to_hub(self) -> None:
        for _ in range(6):
            self.adb.keyevent(4)
            time.sleep(1.0)
            if self.wait_for_text("Select a workspace", timeout=6):
                return
        self.open_launcher()


def tabs_suffix(tab: str) -> str:
    return f" in {tab}" if tab else ""


def main(argv: Optional[list[str]] = None) -> int:
    parser = argparse.ArgumentParser(prog="android_ui_debug.walk", description=__doc__)
    parser.add_argument("--serial", default=None)
    parser.add_argument("--debug-url", default=os.environ.get("APEX_UI_DEBUG_URL"))
    parser.add_argument("--artifacts", default=".agent_tmp/walk")
    parser.add_argument("--settle", type=float, default=1.2)
    parser.add_argument("--only", default=None, help="substring of a workspace name to walk")
    parser.add_argument("--max-workspaces", type=int, default=0)
    args = parser.parse_args(argv)

    adb = Adb(serial=args.serial)
    adb.ensure_device()
    artifacts = Path(args.artifacts)
    artifacts.mkdir(parents=True, exist_ok=True)
    walker = Walker(adb=adb, debug_url=args.debug_url, artifacts=artifacts, settle=args.settle)
    if not walker.open_launcher():
        walker.post(Finding("hub", "launch", ACTIVITY, "launcher never rendered", "bad"), walker.frame())
        return 1
    walker.post(Finding("hub", "launch", ACTIVITY, "launcher rendered", "ok"), walker.frame())

    cards = walker.workspaces()
    if args.only:
        cards = [c for c in cards if args.only.lower() in c.label.lower()]
    if args.max_workspaces:
        cards = cards[: args.max_workspaces]
    if not cards:
        walker.post(Finding("hub", "list workspaces", "launcher grid", "no workspace cards found", "bad"), walker.frame())
        return 1
    walker.post(Finding("hub", "list workspaces", f"{len(cards)} card(s)", ", ".join(walker.name_of(c) for c in cards), "info"))

    for card in cards:
        name = walker.name_of(card)
        if not walker.open_workspace(card):
            walker.back_to_hub()
            continue
        walker.sweep(name)
        walker.back_to_hub()

    bad = [f for f in walker.findings if f.verdict == "bad"]
    warn = [f for f in walker.findings if f.verdict == "warn"]
    print(f"\n{len(walker.findings)} steps, {len(bad)} defect(s), {len(warn)} suspicious", flush=True)
    for finding in bad + warn:
        print(f"  [{finding.verdict}] {finding.workspace} · {finding.action} · {finding.target}: {finding.effect}", flush=True)
    return 0


if __name__ == "__main__":  # pragma: no cover - CLI
    sys.exit(main())
