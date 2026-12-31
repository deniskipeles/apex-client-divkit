"""Every shipped workspace bundle must resolve, not just parse.

A workspace is data, so nothing type-checks it: a card that names a tool file which does not
exist, a `custom_type` no host draws, an `@{}` call outside DivKit's function table, or a
variable the bundle never declares all render as a blank region on the device and cost a
simulator round trip to find. This walks all six bundles on Linux instead.
"""

from __future__ import annotations

import json
import re
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parents[3]
WORKSPACES = REPO / "apps/dev-server/client/public/workspaces"
CONTRACT = REPO / "packages/contract/custom-blocks.json"

NODE_TYPES = {
    "container", "gallery", "grid", "text", "button", "input", "separator", "image",
    "json_list", "state", "custom", "div",
}
FUNCTIONS = {
    "len", "round", "min", "max", "getArrayString", "toString", "toInteger", "contains",
    "substring", "upper", "lower", "trim", "now", "coalesce", "abs", "floor", "ceil",
    "formatDate", "formatTime", "formatDateAsRelative", "dayOfWeek", "toBoolean",
    "getInteger", "getNumber", "select", "addMillis", "interval", "size",
}


def div_nodes(node: dict) -> list[dict]:
    """DivKit nesting only.

    Walking every dict would read `{"type": "solid"}` (a background) or
    `{"type": "match_parent"}` (a size) as a node type.
    """
    found = [node]
    for child in node.get("items") or []:
        if isinstance(child, dict):
            found.extend(div_nodes(child))
    for state in node.get("states") or []:
        body = state.get("div") if isinstance(state, dict) else state
        if isinstance(body, dict):
            found.extend(div_nodes(body))
    for key in ("div", "row_card", "content", "page"):
        if isinstance(node.get(key), dict):
            found.extend(div_nodes(node[key]))
    return found


def declarations(document: dict) -> set[str]:
    body = document.get("card", document) if isinstance(document, dict) else {}
    raw = body.get("variables") or []
    raw = raw.values() if isinstance(raw, dict) else raw
    return {item.get("name") for item in raw if isinstance(item, dict) and item.get("name")}


def expressions(text: str) -> list[str]:
    return re.findall(r"@\{([^}]*)\}", text or "")


# `owner.scan_found`, `chama.cycle_amount` — a dotted variable path, not a bare word or a literal.
ACTION_IDENTIFIER = re.compile(r"(?<![\w.])([A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)+)")
QUOTED = re.compile(r"'[^']*'|\"[^\"]*\"")


def unwrap_action(action: dict) -> dict:
    typed = action.get("typed")
    return typed if isinstance(typed, dict) else action


def action_writes(action: dict) -> set[str]:
    """The variables an action publishes: its typed name, its `output` map and any `out=`."""
    body = unwrap_action(action)
    names: set[str] = set()
    name = body.get("variable_name")
    if isinstance(name, str) and name:
        names.add(name)
    payload = body.get("payload")
    output = payload.get("output") if isinstance(payload, dict) else None
    if isinstance(output, dict):
        names.update(value for value in output.values() if isinstance(value, str) and value)
    url = body.get("url")
    if isinstance(url, str) and "?" in url:
        for pair in url.split("?", 1)[1].split("&"):
            key, _, value = pair.partition("=")
            if key == "out" and value:
                names.add(value)
    return names


def action_lists(node, out: list[list[dict]] | None = None) -> list[list[dict]]:
    """Every `action`/`actions` list in a document, in document order."""
    out = [] if out is None else out
    if isinstance(node, dict):
        actions: list[dict] = []
        if isinstance(node.get("action"), dict):
            actions.append(node["action"])
        for item in node.get("actions") or []:
            if isinstance(item, dict):
                actions.append(item)
        if actions:
            out.append(actions)
        for value in node.values():
            action_lists(value, out)
    elif isinstance(node, list):
        for value in node:
            action_lists(value, out)
    return out


def chained_guard_problems(name: str, document: dict) -> list[str]:
    """An `is_enabled` must not read a value a URL action earlier in the same list writes.

    DivKit checks `is_enabled` before it calls the host handler, so an app-dispatched
    (`local-db://`, `tools://`) action has not run yet: the guard is still its seed value, the
    action is dropped, and the engine never sees it. A typed `set_variable` is applied
    synchronously by DivKit, so guarding on one is fine.
    """
    problems: list[str] = []
    for actions in action_lists(document):
        written: set[str] = set()
        for action in actions:
            guard = action.get("is_enabled")
            if isinstance(guard, str):
                for reference in ACTION_IDENTIFIER.findall(QUOTED.sub("''", guard)):
                    if any(
                        reference == variable
                        or reference.startswith(variable + ".")
                        or variable.startswith(reference + ".")
                        for variable in written
                    ):
                        problems.append(
                            f"{name}: {action.get('log_id') or action.get('url')} guards on "
                            f"{reference}, which an earlier URL action in the same list writes "
                            "after DivKit has already evaluated is_enabled"
                        )
            body = unwrap_action(action)
            if isinstance(body.get("url"), str) and body.get("url"):
                written |= action_writes(action)
    return problems


def audit(slug: Path) -> list[str]:
    problems: list[str] = []
    workspace = json.loads((slug / "workspace.json").read_text())
    documents = {"hub": json.loads((slug / "card.json").read_text())}
    for path in sorted((slug / "tools").glob("*.json")):
        documents[path.stem] = json.loads(path.read_text())

    def stem_of(name: str) -> str:
        return str(name).removesuffix(".json").removeprefix("tools/").removeprefix("tool_")

    order = (workspace.get("cards") or {}).get("order") or []
    for entry in order:
        name = entry if isinstance(entry, str) else entry.get("file") or entry.get("id")
        if stem_of(name) not in documents:
            problems.append(f"cards.order names {stem_of(name)!r} with no tools/{stem_of(name)}.json")

    catalogue = slug / "tool_catalog.json"
    if catalogue.exists():
        loaded = json.loads(catalogue.read_text())
        entries = loaded.get("entries") or loaded.get("tools") or [] if isinstance(loaded, dict) else loaded
        for entry in entries:
            entry = {"file": entry} if isinstance(entry, str) else entry
            name = entry.get("file") or entry.get("card") or entry.get("id") or ""
            if name and stem_of(name) not in documents:
                problems.append(f"tool_catalog names {stem_of(name)!r} with no tools/{stem_of(name)}.json")

    index = slug / "collections" / "index.json"
    schemas: set[str] = set()
    if index.exists():
        loaded = json.loads(index.read_text())
        entries = loaded.get("collections", loaded) if isinstance(loaded, dict) else loaded
        for entry in entries:
            name = entry if isinstance(entry, str) else entry.get("name")
            name = str(name).removesuffix(".json")
            schemas.add(name)
            if not (slug / "collections" / f"{name}.json").exists():
                problems.append(f"collections/index.json names {name!r} with no collections/{name}.json")

    # One controller serves the hub and every page of a workspace, so a variable declared in
    # either document resolves in both.
    declared = set().union(*(declarations(document) for document in documents.values()))
    blocks = set(json.loads(CONTRACT.read_text())["blocks"])

    for name, document in documents.items():
        problems.extend(chained_guard_problems(name, document))
        body = document.get("card", document)
        nodes = div_nodes(body.get("div", body) if isinstance(body, dict) else {})
        for node in nodes:
            node_type = node.get("type")
            if node_type and node_type not in NODE_TYPES and node_type not in blocks:
                problems.append(f"{name}: unknown type {node_type!r}")
            custom = node.get("custom_type")
            if custom and custom not in blocks:
                problems.append(f"{name}: unknown custom_type {custom!r}")

        for node in nodes:
            for value in node.values():
                if not isinstance(value, str) or "@{" not in value:
                    continue
                for expression in expressions(value):
                    code = re.sub(r"'[^']*'|\"[^\"]*\"", "''", expression)
                    for call in re.findall(r"([A-Za-z][A-Za-z0-9_]*)\s*\(", code):
                        if call not in FUNCTIONS:
                            problems.append(f"{name}: unknown function {call}() in @{{{expression}}}")
                    for root in re.findall(r"(?<![\w.'])([A-Za-z_][A-Za-z0-9_]*)\.[A-Za-z_]", code):
                        if root == "user" or root in schemas:
                            continue
                        if any(declared_name.startswith(root + ".") for declared_name in declared):
                            continue
                        problems.append(f"{name}: @{{{expression}}} reads undeclared {root}.*")
    return problems


class WorkspaceBundleTest(unittest.TestCase):
    def test_every_workspace_resolves(self):
        slugs = sorted(path for path in WORKSPACES.iterdir() if path.is_dir())
        self.assertGreaterEqual(len(slugs), 6, "the bundle tree is missing workspaces")
        failures: dict[str, list[str]] = {}
        for slug in slugs:
            problems = audit(slug)
            if problems:
                failures[slug.name] = problems
        self.assertEqual(failures, {}, f"{len(failures)} workspace(s) would render incompletely")

    def test_the_audit_catches_a_broken_reference(self):
        """The check is only worth having if it fails on the defect it describes."""
        slug = sorted(path for path in WORKSPACES.iterdir() if path.is_dir())[0]
        catalogue = slug / "tool_catalog.json"
        self.assertTrue(catalogue.is_file(), f"{slug.name} ships no tool_catalog.json")
        original = catalogue.read_text()
        try:
            loaded = json.loads(original)
            entries = loaded.get("entries") if isinstance(loaded, dict) else loaded
            entries.append({"title": "Ghost", "file": "ghost_card"})
            catalogue.write_text(json.dumps(loaded))
            problems = audit(slug)
        finally:
            catalogue.write_text(original)
        self.assertTrue(any("ghost_card" in problem for problem in problems), problems)


    def test_the_audit_catches_a_guard_on_a_chained_url_write(self):
        """`is_enabled` cannot see what a URL action earlier in the same list writes."""
        document = {
            "card": {
                "div": {
                    "type": "container",
                    "actions": [
                        {
                            "log_id": "lookup",
                            "url": "local-db://op/lookup.resolve",
                            "payload": {"output": {"ok": "owner.scan_found"}},
                        },
                        {"log_id": "append", "url": "local-db://op/db.append_child", "is_enabled": "@{owner.scan_found}"},
                    ],
                }
            }
        }
        problems = chained_guard_problems("probe", document)
        self.assertTrue(any("owner.scan_found" in problem for problem in problems), problems)

        # DivKit applies a typed `set_variable` itself, so a guard on one is not this defect.
        document["card"]["div"]["actions"][0] = {
            "log_id": "mark",
            "typed": {"type": "set_variable", "variable_name": "owner.scan_found"},
        }
        self.assertEqual(chained_guard_problems("probe", document), [])


if __name__ == "__main__":
    unittest.main()
