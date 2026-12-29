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

## Where a scenario runs

Locally, against a simulator that is already booted:

```bash
python3 -m tools.ios_ui_debug run tools/ios_ui_debug/scenarios/smoke.json --app <ApexClient.app>
```

No CI job runs a scenario on a schedule. The simulator is debugged **live** —
`.github/workflows/ios-live-device.yml` serves the real device to a browser through a Cloudflare
tunnel, so a bug is diagnosed by clicking it and reading the frame, not by re-running a scenario
and reading a tree. Keep a scenario for a regression you want to replay by hand on a machine with
Xcode.

## Live screenshots (Apex Drive)

Step PNGs are published to an **Apex Drive** — an ApexKit instance plus the
[drive UI](https://apexkit-drive.pages.dev/) — as the scenario runs, and the workflow appends the
gallery to its job summary:

```bash
export APEX_DRIVE_URL=https://<instance>/tenant/<tenant>   # the tenant-scoped base
export APEX_DRIVE_TOKEN=<bearer token>            # a drive login's token

python3 -m tools.ios_ui_debug drive ping --url "$APEX_DRIVE_URL"
python3 -m tools.ios_ui_debug run tools/ios_ui_debug/scenarios/smoke.json \
  --app path/to/ApexClient.app --drive-url "$APEX_DRIVE_URL" --ledger build/shots.json
python3 -m tools.ios_ui_debug drive upload build/ios-ui-artifacts build/launcher.png \
  --url "$APEX_DRIVE_URL" --ledger build/shots.json          # whatever the watcher missed
python3 -m tools.ios_ui_debug drive summary --ledger build/shots.json \
  --drive-app https://apexkit-drive.pages.dev/ >> "$GITHUB_STEP_SUMMARY"
```

The contract, all of it verified against a real ApexKit (`v0.1.0-beta.3`):

| Route | Auth | Used for |
| --- | --- | --- |
| `POST /api/v1/storage/upload` (multipart `file`) | Bearer | `{"id", "url", "filename"}` |
| `GET /api/v1/storage/file/<filename>` | **none** | the image itself, `?thumb=360x&format=webp` resizes |
| `GET /api/v1/storage/files` | none | the listing, `original_name` keeps the posted name |
| `GET /api/v1/auth/me` | Bearer | `drive ping`: 200 with the account, 401 without |

Why this beats a session store: a file URL is permanent and public, so nothing has to be created
first, nothing expires, and the summary can embed the images directly (GitHub renders them).
Only the *upload* needs the token, which is why a token is a secret and a gallery link is not.

Behaviour worth knowing:

- **The token is the only setup.** It is a drive login's token: open the drive, sign in, and read
  `apex_token` from `localStorage` (or take `?token=…` off the URL the drive hands you after
  login). The workflows read it from the `APEX_DRIVE_TOKEN` secret; when it is absent they fall
  back to the artifact upload and the run is unchanged.
- **Published names carry the scenario** (`smoke-20261222-1--step_02.png`). Every scenario writes
  `step_01.png`, and a drive listing is one flat namespace, so without the prefix the second
  scenario overwrote the first. The drive keeps the posted name as `original_name`.
- **A published name is never posted twice.** The ledger (`--ledger`) is per run, so the final
  sweep skips the frames the watcher already streamed and only adds `final-state.png`, the
  launcher frame and anything written after the last step.
- **Publishing never fails a debug run.** Uploads retry a cold start three times, then log and
  give up; `actions/upload-artifact` still carries everything.

### The older session store (opt-in)

`session` / `upload` / `run --upload-url` talk to the Flask store behind a Lightning studio
instead. It works, but it needs a session created up front and the studio router gates writes:

- a POST without `Origin: <the app's own origin>` answers `403 no_access` ("Open its address
  directly, then try again"), so a plain `curl -X POST` or `urllib` request fails;
- the session document is built from the request, so it comes back `http://` and the client has to
  rebase it on the `https://` base it was given;
- the gallery is a session that lives on the studio, so it disappears when the studio is
  redeployed.

Both workflows still honour `screenshot_base` for it; leave it blank to use the drive.
