"""Accessibility-tree helpers for the iOS UI debug harness.

The XCUITest runner writes one snapshot per step: a JSON list of nodes with ``type``,
``identifier``, ``label``, ``value``, ``frame`` and ``enabled``. These helpers turn a snapshot
into typed nodes and answer the same selector vocabulary the Android harness uses, so a
scenario reads the same on both platforms.
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Iterable, Optional


@dataclass(frozen=True)
class UiNode:
    type: str
    identifier: str
    label: str
    value: str
    x: float
    y: float
    width: float
    height: float
    enabled: bool = True

    @property
    def center(self) -> tuple[int, int]:
        return int(self.x + self.width / 2), int(self.y + self.height / 2)

    def __str__(self) -> str:  # pragma: no cover - debugging aid
        parts = [self.type]
        if self.identifier:
            parts.append(f"id={self.identifier}")
        if self.label:
            parts.append(f"label={self.label!r}")
        if self.value:
            parts.append(f"value={self.value!r}")
        return " ".join(parts)


def parse_nodes(raw: Iterable[dict[str, Any]]) -> list[UiNode]:
    """Turns the runner's snapshot list into nodes."""
    nodes: list[UiNode] = []
    for entry in raw:
        frame = entry.get("frame") or {}
        nodes.append(
            UiNode(
                type=str(entry.get("type", "")),
                identifier=str(entry.get("identifier", "")),
                label=str(entry.get("label", "")),
                value=str(entry.get("value", "")),
                x=float(frame.get("x", 0.0)),
                y=float(frame.get("y", 0.0)),
                width=float(frame.get("width", 0.0)),
                height=float(frame.get("height", 0.0)),
                enabled=bool(entry.get("enabled", True)),
            )
        )
    return nodes


def load_snapshot(path: Path) -> list[UiNode]:
    payload = json.loads(path.read_text(encoding="utf-8"))
    return parse_nodes(payload.get("nodes", []))


def selector_from_step(step: dict[str, Any]) -> dict[str, Any]:
    """Extracts the selector keys from a scenario step."""
    keys = ("id", "text", "contains", "regex", "label")
    return {key: step[key] for key in keys if key in step}


def find_nodes(
    nodes: Iterable[UiNode],
    *,
    id: Optional[str] = None,
    text: Optional[str] = None,
    contains: Optional[str] = None,
    regex: Optional[str] = None,
    label: Optional[str] = None,
) -> list[UiNode]:
    pattern = re.compile(regex) if regex else None
    found: list[UiNode] = []
    for node in nodes:
        if id is not None and node.identifier != id:
            continue
        haystack = (node.label, node.value)
        if text is not None and text not in haystack:
            continue
        if contains is not None and not any(contains in part for part in haystack):
            continue
        if pattern is not None and not any(pattern.search(part) for part in haystack):
            continue
        if label is not None and node.label != label:
            continue
        found.append(node)
    return found


def matches(nodes: Iterable[UiNode], step: dict[str, Any]) -> list[UiNode]:
    selector = selector_from_step(step)
    if not selector:
        return []
    return find_nodes(nodes, **selector)


def summarize(nodes: Iterable[UiNode], limit: int = 40) -> str:
    """The visible-tree block a failure message carries, like the Android harness."""
    lines: list[str] = []
    for node in nodes:
        if not node.label and not node.identifier:
            continue
        lines.append(f"  - {node}")
        if len(lines) >= limit:
            lines.append("  …")
            break
    return "\n".join(lines) if lines else "  (no labelled elements)"


def describe_selector(step: dict[str, Any]) -> str:
    selector = selector_from_step(step)
    if not selector:
        return "<no selector>"
    return " ".join(f"{key}={value!r}" for key, value in selector.items())
