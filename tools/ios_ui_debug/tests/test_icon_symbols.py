"""Every glyph a shipped card asks for must have an SF Symbol.

`icons://native/<name>` resolves through the shared catalog to a canonical name, and the host
draws whatever `IconSymbols` answers for it — a name it does not list draws a neutral dot. That
is invisible on Linux and costs a simulator round trip to spot, so it is checked here: each
reference in the shipped bundles must resolve to a canonical name the Swift table lists.
"""

from __future__ import annotations

import json
import re
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parents[3]
WORKSPACES = REPO / "apps/dev-server/client/public/workspaces"
CATALOG = REPO / "packages/contract/icons/native-icons.json"
SYMBOLS = REPO / "apps/ios/App/IconSymbols.swift"


def icon_references() -> set[str]:
    found: set[str] = set()

    def walk(node) -> None:
        if isinstance(node, dict):
            for key, value in node.items():
                if key in ("icon", "image_url") and isinstance(value, str):
                    if not value.startswith("@{") and not value.startswith("http"):
                        found.add(value)
                walk(value)
        elif isinstance(node, list):
            for entry in node:
                walk(entry)

    for path in WORKSPACES.glob("*/**/*.json"):
        walk(json.loads(path.read_text()))
    return found


def canonical_names() -> dict[str, str]:
    icons = json.loads(CATALOG.read_text())["icons"]
    lookup: dict[str, str] = {}
    for icon in icons:
        lookup[icon["name"].lower()] = icon["name"]
        for alias in icon.get("aliases", []):
            lookup[alias.lower()] = icon["name"]
    return lookup


def symbol_keys() -> set[str]:
    return set(re.findall(r'"([^"]+)":\s*"[^"]+"', SYMBOLS.read_text()))


class IconSymbolCoverageTest(unittest.TestCase):
    def test_every_referenced_glyphHasASymbol(self) -> None:
        lookup = canonical_names()
        keys = symbol_keys()
        missing = []
        for reference in icon_references():
            name = reference.split("/")[-1]
            canonical = lookup.get(name.lower(), name)
            if canonical not in keys:
                missing.append(f"{reference} -> {canonical}")
        self.assertEqual(missing, [], f"no SF Symbol for: {sorted(set(missing))}")

    def test_theSymbolTableHasNoDuplicateKeys(self) -> None:
        # Swift traps on a dictionary literal with duplicate keys at launch.
        keys = re.findall(r'^\s*"([^"]+)":', SYMBOLS.read_text(), re.M)
        duplicates = {key for key in keys if keys.count(key) > 1}
        self.assertEqual(duplicates, set())


if __name__ == "__main__":
    unittest.main()
