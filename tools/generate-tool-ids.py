#!/usr/bin/env python3
"""Generate the Android `ToolIds` fixture from packages/contract/tools.json.

`CapabilityContractTest` drives `TerminalApp.registry` from these tables, so a capability
added to the contract without a handler fails the Android suite instead of shipping.

    python3 tools/generate-tool-ids.py           # write the file
    python3 tools/generate-tool-ids.py --check   # exit 1 when it is stale
"""

import json
import pathlib
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
CONTRACT = ROOT / "packages/contract/tools.json"
TARGET = ROOT / "apps/android/src/test/java/com/example/contract/ToolIds.kt"

HEADER = """package com.example.contract

// Generated from packages/contract/tools.json by tools/generate-tool-ids.py. Do not edit by hand.
object ToolIds {"""


def render() -> str:
    caps = json.loads(CONTRACT.read_text())["capabilities"]
    ids = ",\n".join(f'        "{cap["id"]}"' for cap in caps)
    aliases = ",\n".join(
        '        "{id}" to listOf({alias})'.format(
            id=cap["id"], alias=", ".join(f'"{a}"' for a in cap["aliases"])
        )
        for cap in caps
    )
    return (
        f"{HEADER}\n"
        f"    val ALL: List<String> = listOf(\n{ids}\n    )\n\n"
        f"    val ALIASES: Map<String, List<String>> = mapOf(\n{aliases}\n    )\n"
        f"}}\n"
    )


def main() -> int:
    expected = render()
    check = "--check" in sys.argv[1:]
    if check:
        current = TARGET.read_text() if TARGET.exists() else ""
        if current != expected:
            print(f"{TARGET.relative_to(ROOT)} is stale: run tools/generate-tool-ids.py")
            return 1
        print(f"{TARGET.relative_to(ROOT)} in sync")
        return 0
    TARGET.write_text(expected)
    print(f"wrote {TARGET.relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
