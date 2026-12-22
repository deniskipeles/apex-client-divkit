# ios_ui_debug

Text-only UI debugging harness for the Apex iOS app — the iOS counterpart of
[`tools/android_ui_debug`](../android_ui_debug/README.md). No third-party Python packages.

A simulator has no `uiautomator`, so the accessibility tree is read from inside a UI test:
`apps/ios/UITests/ScenarioRunner.swift` executes a scenario and, after every step, writes the
tree it saw plus a screenshot. Python owns the scenario, the report and the failure message.

## Quick start (macOS with Xcode)

```bash
# from the repository root
python3 -m tools.ios_ui_debug list
python3 -m tools.ios_ui_debug scenarios

# Build once, then drive the app (the dev channel has every tool wired)
./apps/ios/scripts/sync-workspaces.sh
(cd apps/ios && xcodegen generate)
python3 -m tools.ios_ui_debug run tools/ios_ui_debug/scenarios/smoke.json \
  --device "iPhone 16 Pro" \
  --build-setting APEX_CHANNEL=dev

# Or reuse an app you already built
python3 -m tools.ios_ui_debug run tools/ios_ui_debug/scenarios/apex_pos_tools.json \
  --app apps/ios/build/DerivedData/Build/Products/Debug-iphonesimulator/ApexClient.app
```

Offline tests (no simulator, run on Linux too):

```bash
python3 -m unittest discover -s tools/ios_ui_debug/tests -t . -v
```

## Scenario format

Same vocabulary as the Android harness, so a flow reads the same on both platforms:

```json
{
  "name": "smoke",
  "app": "io.apexkit.client.terminal",
  "steps": [
    { "action": "launch", "settle": 4 },
    { "action": "wait", "id": "launcher_table", "timeout": 90 },
    { "action": "tap", "contains": "Apex POS Terminal", "settle": 6 },
    { "action": "assert", "contains": "Mode: HYBRID" },
    { "action": "screenshot" }
  ]
}
```

| Action | Meaning |
| :--- | :--- |
| `launch` / `relaunch` / `terminate` | app lifecycle |
| `tap` / `type` / `clear` | interact with the first element matching the selector |
| `swipe` | `up` (default), `down`, `left`, `right` |
| `scroll_to` | swipe until the selector is hittable (`max_swipes`, default 10) |
| `wait` / `wait_gone` | poll until the element appears/disappears (`timeout`, default 15 s) |
| `assert` / `assert_gone` | fail unless the element is present/absent (`"scroll": true` to swipe first) |
| `assert_value` | the element's `value`/label contains `equals` |
| `screenshot` | write a PNG for this step |
| `back` | tap the navigation bar's first button |
| `sleep` | pause `seconds` |

Selectors: `id` (accessibility identifier, exact), `text` (exact label or value),
`contains` (substring), `regex` (matches label or value), `label` (exact label), `index`
(nth match, default 0).

## What a run leaves behind

`--artifacts build/ios-ui-artifacts` (default) receives one directory per run:

| File | Contents |
| :--- | :--- |
| `report.json` | Python's report: per-step status, verification and the failure text |
| `summary.md` | the same as a table, which the workflow copies into the job summary |
| `step_NN.json` / `step_NN.png` | the accessibility tree and screenshot after each step |
| `failure_NN.json` / `failure_NN.png` | the tree and screenshot of the step that failed |
| `xcodebuild-test.log` | the `xcodebuild test` log |
| `result.xcresult` | the XCTest result bundle |
| `final-state.png` | a `simctl` screenshot of the simulator after a failure |

The tree is the artifact that matters: it is the same information a `uiautomator dump` gives on
Android, so a card that renders nothing, a tap that lands on the wrong row or a sheet that never
opens is visible without a screen recording.

## Identifiers the app exposes

| Identifier | Where |
| :--- | :--- |
| `launcher_table`, `launcher_cell_<workspace id>` | launcher list and rows |
| `workspace_card`, `workspace_tabs`, `workspace_diagnostics` | workspace screen |
| `camera_hint`, `camera_cancel`, `camera_shutter` | camera viewfinder |

Card text is reachable by `contains`, which is how the scenarios assert that a workspace
rendered (`Mode: HYBRID`, `ACTIVE TERMINAL CAPABILITIES`).

## CI

`.github/workflows/openhands-ios-debug.yml` builds the dev app, launches it once, then runs
`smoke.json`, `apex_pos_tools.json` and `hub_about.json` through this harness and uploads the
reports with the debug build. `workflow_dispatch` takes a `scenarios` input to run a different
set.

## Live screenshots

The step PNGs can be published to a small Flask store while the run is still going, so a human
watches `/view/<session>` instead of downloading the artifact afterwards:

```bash
BASE=https://8000-xxxx.studios.litng.ai
SID=run-123-1

# 1. one gallery per run
python3 -m tools.ios_ui_debug session --base "$BASE" --session "$SID"   # upload_url + view_url

# 2. publish as the run goes: the XCUITest writes `step_NN.png` after every step, and the
#    watcher posts each one as it appears
python3 -m tools.ios_ui_debug run tools/ios_ui_debug/scenarios/smoke.json \
  --app path/to/ApexClient.app \
  --upload-url "$BASE/api/upload/$SID" --upload-view-url "$BASE/view/$SID"

# 3. sweep what the watcher never saw (final-state.png, a launcher screenshot, an agent's captures)
python3 -m tools.ios_ui_debug upload build/ios-ui-artifacts build/launcher.png \
  --base "$BASE" --session "$SID"
```

Behaviour worth knowing:

- **Every POST sends `Origin`.** The Lightning router in front of the studio answers
  `403 no_access` ("Open its address directly, then try again") to a POST whose `Origin` is not
  the app's own host — a CSRF gate, not auth. A bare `curl -X POST` fails exactly the same way.
- **Published names carry the scenario** (`smoke-20261222-1--step_02.png`). Every scenario writes
  `step_01.png`, and the gallery is one flat directory, so without the prefix the last scenario
  would overwrite the first. The gallery sorts by filename, which is why the prefix is the
  scenario folder and not a counter.
- **The service converts PNG to WebP** (quality 70) when Pillow is installed — it is, per
  `/healthz`. Screenshots land as `.webp` and `.png` uploads of the same step do not double up.
- **Publishing can never fail a debug run.** Session creation and uploads retry a cold start
  three times, log and give up; `--upload-url` is simply not passed when no store is configured.
- The store has **no auth** — the URL is the secret. Do not publish screenshots that show tokens
  or personal data, and rotate by redeploying the studio if a URL leaks.
