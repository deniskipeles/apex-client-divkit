# Live devices from a browser (GitHub Actions + Cloudflare tunnels)

The live preview lets you click, scroll and type on a real iOS simulator and a real Android
emulator from a web page. Building the APK, booting the emulator and driving the simulator is
slow on a laptop, so the devices run on GitHub Actions and this Flask app only proxies them.

```
browser ──> local Flask (:12000) ──> Cloudflare quick tunnel ──> runner's preview server
            /live          hub                                     /api/live/<action>
            /live/<side>   one device                              /live/shot.png
            Stop/Restart   gh CLI
```

## Start it

```bash
python3 -m pip install flask pillow     # the preview server's dependencies
gh auth status                          # Actions read/write; a classic token also needs `workflow`

python3 -m tools.ui_parity.preview --remote --port 12000
```

Open <http://127.0.0.1:12000/live>. Each pane is one side:

| control | what it does |
| --- | --- |
| **Restart** | `gh workflow run <side>-live-device.yml` — the new run cancels the old one |
| **Stop** | `gh run cancel <run>` for the run holding the tunnel |
| **Open tunnel** | the runner's own `/live` page, on the public URL |

A fresh run needs a few minutes: the iOS side builds and installs the app, boots the simulator
and starts the portal; the Android side builds the dev APK, boots the emulator and installs it.
The pill reads `queued` → `starting` → `live`, and the pane reloads itself when the tunnel
appears. Until then it shows why there is no device yet.

The same controls are a CLI, if you would rather not use the page:

```bash
python3 -m tools.ui_parity.remote status                 # both sides, state + URL
python3 -m tools.ui_parity.remote restart --side android --minutes 60
python3 -m tools.ui_parity.remote stop --side all
```

## How the URL is found

A hosted runner has no inbound network, so each live job opens a Cloudflare quick tunnel and
publishes the URL as an artifact:

1. the job writes `live-url.txt` and uploads it as `ios-live-url` / `android-live-url`;
2. `tools/ui_parity/remote.py` takes the newest `in_progress` run of that workflow, downloads
   that one artifact with `gh run download`, and reads the URL.

Discovery asks the runs API (`gh api repos/<slug>/actions/runs`) and filters each run's `path`.
`gh run list --workflow <file>` looks the file up on the **default branch**, so a workflow that
only exists on a feature branch answers `HTTP 404: workflow … not found on the default branch`
and the pane reads as broken. `--remote-ref <branch>` (or `APEX_LIVE_REF`) follows and
dispatches that branch's runs instead.

`workflow_dispatch` itself is the exception that cannot be worked around: GitHub only dispatches
a workflow that is already registered on the default branch, so a brand-new `*-live-device.yml`
has to be merged once. Restart says exactly that instead of showing the raw 404.

An artifact is downloadable while its run is still going, which is what makes this work without
a callback service or a secret. The job summary has the same link for a human.

Both workflows use one concurrency group per side with `cancel-in-progress: true`, so **Restart**
replaces the live run instead of queueing behind it. The tunnel dies with the job; `live_minutes`
(dispatch input, or `--remote-minutes` on a restart) is how long it stays up.

## Notes

- `gh workflow run` is the dispatch call: a fine-grained token needs **Actions: read and write**
  on the repository, and a classic token needs the **`workflow`** scope in addition to `repo`.
  A token without it answers `HTTP 403: Resource not accessible by integration` when you press
  Restart, which the pill shows verbatim.
- **A run that ended without a tunnel is not "idle".** The pane reports `run failed` with the
  conclusion and a **Run** link; the run's `Serve the live device` step prints `preview.log`
  (a missing Flask, say) or the tail of `tunnel.log` instead of a bare curl error.
- **The tunnel is public.** Anyone with the URL can drive that runner's device for the window.
  Do not start a session you would not show on a shared screen.
- The local page still owns `/debug` and `/api/debug/prompt`, so prompts you write while clicking
  land in `.agent_tmp/ui_parity/debug/` beside the parity screenshots.
- `--remote` is a mode of the same server: without it, `/live` drives an attached device over
  adb (or an iOS simulator through `--portal-url`), exactly as before.
- The iOS job launches the app through the portal (`POST /inputs/launch`). The portal's XCUITest
  session prepares a *clone* of the simulator, so `xcrun simctl launch` on the original UDID
  never reaches the device the page is showing.
- **The app's own log is in the artifact.** `Capture the app log` streams
  `log stream --style compact --level info --predicate 'process == "ApexClient"'` from every
  booted device into `apps/ios/build/ui-live/app.log`, so `ApexClient card: tap ids=[…]`,
  `ApexClient workspace: action …` and `rendered <page> WxH` are readable after a cancelled run.
  A `log show` afterwards cannot substitute: the app runs on the portal's clone, which is deleted
  with the job. The stream runs under `script -q` because a plain redirect block-buffers and a
  half-hour session uploads an empty file. When a control looks drawn but dead, this log is the
  first thing to read: `ApexClient card: actions …` says whether the gesture existed at all.
- The Android job boots the emulator itself rather than through
  `reactivecircus/android-emulator-runner`, which tears the device down when its `script`
  returns — the URL has to be published while the device is still up.
