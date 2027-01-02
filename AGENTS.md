# AGENTS.md

Repository-specific knowledge for the Apex Client DivKit SDUI POS app.

## Build & test

- `apps/android` is a **self-contained, single-module Gradle project**: that directory is
  the Gradle root and the app is the root project, so the sources live at
  `apps/android/src` (no nested `:app` module). Run all Gradle commands from
  `apps/android`, and drop the `:app:` task prefix (`assembleDebug`, not
  `:app:assembleDebug`).
- The former KMP `shared/` module has been **removed**. Cross-platform contract identity is
  now enforced by shared fixtures + mirrored implementations under `packages/contract/`
  (Android tests, iOS `Sources/Contract`, Web `src/contract`), not by shared Kotlin.
- Toolchain: Gradle 9.3.1, AGP 9.1.1, Kotlin 2.2.10, compileSdk/targetSdk 36, minSdk 24, Java 11.
- The installed `applicationId` is `io.apexkit.client.terminal`. The Kotlin `namespace` stays
  `com.example`, so adb and UI scenarios use
  `io.apexkit.client.terminal/com.example.MainActivity`; do not replace the namespace.
- `./gradlew` runs are slow (30s–2min). Prefer running them in the background and
  polling a log file; foreground commands are capped below the idle timeout.

```bash
cd apps/android
./gradlew compileDebugKotlin          # fast compile check
./gradlew testDebugUnitTest           # unit + Robolectric tests
./gradlew assembleDebug               # produces APKs (universal + per-ABI)
```

### Environment

`apps/android/build-apks.sh` is self-bootstrapping: it needs only `bash`, `curl` (or `wget`)
and `tar`. On a bare machine it downloads Eclipse Temurin 21 and the Android command-line
tools into `~/.apex-toolchain` (override with `APEX_TOOLCHAIN_DIR`), installs
`platform-tools`, `platforms;android-36.1` and `build-tools;36.0.0`, and writes the SDK
licence hashes. Zip extraction falls back to `python3`/`jar` when `unzip` is missing.

Provisioning is additive — a usable `JAVA_HOME`/`ANDROID_HOME`/`java` on `PATH` always wins
and is never overwritten, and only missing SDK packages are installed. `local.properties`
`sdk.dir` is rewritten only when the recorded path no longer exists.

`assembleRelease` needs `STORE_PASSWORD`/`KEY_PASSWORD` (see `build-apks.sh`; the default
keystore `my-upload-key.jks` uses `storepass123`). R8 itself runs fine without them —
only `packageRelease` fails when the passwords are unset. The release workflow decodes the
`ANDROID_KEYSTORE_BASE64` secret into `$RUNNER_TEMP/upload-key.jks` and exports
`ANDROID_KEYSTORE_PATH` plus `STORE_PASSWORD`, `KEY_PASSWORD` and `KEY_ALIAS` (the alias is read
from the keystore when the secret is absent). A PKCS12 keystore protects its key with the store
password — `keytool` cannot store a distinct key password in PKCS12 — so the workflow and
`build-apks.sh` use `STORE_PASSWORD` as the key password for PKCS12 and only probe
`KEY_PASSWORD`/`STORE_PASSWORD` per alias for a JKS. A mismatched key password is what fails
`packageRelease` with "Given final block not properly padded". `build.gradle.kts` accepts
`KEYSTORE_PATH` or `ANDROID_KEYSTORE_PATH`, `build-apks.sh` fails a supplied path it cannot open
rather than quietly signing with the demo key, and the workflow asserts the packaged APK is not
signed by `CN=SDUI POS Terminal`.

The prod channel also needs `APEX_WORKSPACE_KEY` (64 hex chars) or `-PapexWorkspaceKey=…`;
without it `encryptWorkspaces` fails the build. `build-apks.sh` forwards the env var as a
Gradle property, and the release workflow reads the `APEX_WORKSPACE_KEY` secret — minting a
per-run key when the secret is absent so the pipeline still ships encrypted bundles.
`build-apks.sh --channel prod` builds only the prod variants, so the plaintext dev APKs never
reach a GitHub Release. The workflow still publishes **one** dev build — the `arm64-v8a` debug
split, as the `divkit-sdui-pos-dev-arm64-v8a-<ref>` workflow artifact — because that is the
authoring client: install it once, then pull card edits from `apps/dev-server` (see
[Gateway API](#gateway-api-appsdev-server) below).

To provision the toolchains by hand instead (e.g. to share them across projects):

```bash
sudo apt-get install -y openjdk-21-jdk-headless unzip curl
# cmdline-tools → $ANDROID_HOME/cmdline-tools/latest
sdkmanager --licenses
sdkmanager "platform-tools" "platforms;android-36.1" "build-tools;36.0.0"
```

ML assets (`src/main/assets/*.tflite`) are fetched on demand by the script and gitignored;
set `SKIP_ML_ASSETS=true` to reuse whatever is already there.

### Desktop (Tauri v2) and iOS Swift builds

Both toolchains are absent by default and can be installed into `$HOME/toolchain`:

```bash
# Rust (desktop): install with rustup, then PATH=$HOME/toolchain/cargo/bin:$PATH
# Tauri Linux deps (needs sudo):
sudo apt-get install -y libwebkit2gtk-4.1-dev libgtk-3-dev libsoup-3.0-dev \
  libjavascriptcoregtk-4.1-dev libayatana-appindicator3-dev librsvg2-dev \
  build-essential pkg-config libssl-dev
cargo check --manifest-path apps/desktop/src-tauri/Cargo.toml
cargo test  --manifest-path apps/desktop/src-tauri/Cargo.toml --lib

# Swift (iOS): download swift-6.x-RELEASE-debian12 from swift.org into $HOME/toolchain
sudo apt-get install -y binutils-gold libcurl4-openssl-dev libncurses-dev libsqlite3-dev libxml2-dev
cd apps/ios && swift build && swift test   # Engine + Contract build/test on Linux
```

The iOS Xcode app target (`apps/ios/*.swift`, `apps/ios/App/**`) cannot be compiled on Linux;
only the SwiftPM `Contract`/`Engine` package under `apps/ios/Sources` is verifiable there, so
`Tests/EngineTests/HostRenderTests` reproduces what the host does with a bundle (load, provision,
render the hub and every tab, resolve every `@{…}`) and fails on a node type or expression the
host cannot draw. `.github/workflows/ios-live-device.yml` builds the target on `macos-15` — dispatch
only — so the UIKit layer is compiled when someone asks for a live session.

### iOS host app (`apps/ios/App`)

The Xcode project is generated by XcodeGen from `apps/ios/project.yml` (do not commit
`ApexClient.xcodeproj`); it links the local `Engine`/`Contract` package and has no DivKit
dependency. `EngineCustomBlockFactory`/`DivNavigationViewController`/`BottomSheetPresenter`
were removed: they were written against a DivKit iOS API that no released version provides
(`DivView(components:)`, `DivCustomBlockFactory.makeBlock(data:) -> UIView`, Combine publishers
on the variable storage), and nothing could compile them. The engine's `DivCardRenderer`
already rewrites the workspace dialect into standard nodes (`container`, `text`, `image`,
`input`, `gallery`, `state`, `box`, `separator`), so `App/CardRenderer.swift` draws that subset
with UIKit — a `CardContainerView` that measures and positions children itself because the card
dialect is a flex model (`match_parent` + `weight`) Auto Layout cannot express.

- `App/AppEnvironment.swift` — `WorkspaceRepository.dev(filesDir:)` (plaintext bundles from the
  app resources + `filesDir/workspaces/<id>` imports) or `.prod(...)` when
  `ApexChannel == prod`, one `WorkspaceManager` over `Documents/databases`, and the launcher
  entries. It logs `ApexClient launcher: <n> workspaces` at startup, which the debug workflow
  asserts is non-zero.
- `App/LauncherViewController.swift` / `App/WorkspaceViewController.swift` — the picker and the
  workspace host: tabs, `nav://push|pop` into a tool card, `div-action://set_variable`, sheets
  the engine lifted (`bottom_sheet`), and a diagnostics sheet with the revision, origin, derived
  client id and workspace key.
- `Sources/Engine/Render/Expression.swift` — `DivExpression.resolve`/`bool`/`resolvePayload`.
  Without DivKit the host owns `@{…}`, so this evaluator covers the cards: `+` (concatenation
  and arithmetic), comparisons, `&&`/`||`/`!`, the ternary, dotted variables and the function
  table (`toString`, `toInteger`, `round`, `len`, `min`, `max`, `coalesce`, `contains`,
  `substring`, `upper`, `lower`, `trim`, `now`). A payload value that is exactly one expression
  keeps its type, so a long digit-only id stays text instead of rounding through a Double.
- `scripts/sync-workspaces.sh` copies the dev-channel bundles from
  `apps/dev-server/client/public/workspaces` into `apps/ios/Workspaces` and writes
  `workspaces.json` (folder names are the dev-server slugs, ids stay the manifest ids). The
  folder is generated and gitignored; `--build` runs `pnpm workspaces:build` first.
- The dev channel is the debugging build: it ships the plaintext `acme-pos` / `owner-pos` /
  `motorbike` bundles with the full tool inventory wired, so a card edit is a resource copy,
  never an engine rebuild. `APEX_APP_KEY` comes from `Info.plist` (`ApexAppKey`), blank by
  default, which derives no identifier.

- **No native tool subclasses.** `AppDelegate` installs only the platform sinks
  (`DeviceSinks.install()`, `CameraHost.install()`, `ImagePipelineHost.install()`); every
  capability dispatches through `NativeToolsSuite`, which is the one implementation shared with
  Android.
  The former `Ios*Tool` classes were unregistered duplicates, and two of them fabricated
  hardware results — `IosCameraTool` returned a solid grey bitmap as a "photo" and
  `IosScannerTool` invented a barcode from `simulated_code`. A tool without a sink must answer
  `UNSUPPORTED`, never a made-up result.
- **`value as? Bool` is not a type check on Darwin.** `Any` holding `1` or `1.0` bridges through
  `NSNumber` and answers `true`, so a cosine score of `1.0` arrived at the card as `true` (read
  as `0`) and canonical JSON rendered `1` as `"true"` — a signature mismatch against Android and
  the web that Linux CI cannot see. `Contract/ExactValue.swift` compares `type(of:)` (unwrapping
  `AnyHashable`) and classifies `NSNumber` inputs by `objCType`; `CanonicalJson`, `JsonValue.fromAny`,
  `ToolSupport.hashable` and `NativeToolsSuite.toDivValue` all dispatch through it.
  `ValueCoercionTests` pins the behaviour.
- **Hardware parity lives in sinks, not in new tools.** `App/CameraHost.swift` owns one
  `AVCaptureSession` and answers four engine sinks: `CameraTool.captureSink` (photo → a real
  JPEG in `Documents/workspaces/<id>/media/`, same result keys as Android),
  `NativeToolsSuite.liveScanSink` (Vision barcode detection on throttled frames),
  `NativeToolsSuite.textRecognitionSink` (Vision text on throttled frames through
  `OcrFrameConsensus`, so one blurred frame cannot report a line) and
  `NativeToolsSuite.imageDecodeSink` (a still image, decoded by `VNDetectBarcodesRequest`).
  `App/ImagePipelineHost.swift` implements `ImageManipulationTool.sink` with CoreImage
  (smooth / colour / threshold / geometry — no background removal) and installs the
  picker for `NativeToolsSuite.imageSourceSink`. `App/DeviceSinks.swift` answers haptics,
  tone playback (`AVAudioEngine`), keep-awake, supervisor authorization (`LAContext`) and the
  clipboard. A sink that is absent makes its tool fail closed — never a fabricated result.
- **A chart block is drawn, not downgraded to text bars.** `DivCardRenderer.chart` used to emit
  rows of `▇` characters, which showed a bar chart as text and a line/area/donut/pie chart as
  nothing. It now resolves its data — inline `points`, or rows named by `data_var` (watched like
  any list) — and emits a `custom` node with `custom_type: "sdui_chart"`, a fixed `height` and
  `custom_props` (`chart_type`, `title`, `subtitle`, `points[{label,value,color}]`,
  `accent_hex`, `value_prefix`, `show_grid`, `show_legend`). `App/ChartView.swift` draws bar,
  line, area, donut and pie from that model. `ChartRenderTests` pins the transform, and
  `WorkspaceBundleTests.testRendererTurnsButtonsAndChartsIntoStandardNodes` asserts the block
  survives rather than the `▇` fallback.
- **`date_input` is a picker, not a text field.** Every bundle's date is a `date_input` block, and
  the block dispatches `date://pick`; iOS refused that op ("needs a host date picker"), so every
  date field was inert. `Sources/Engine/Date/DatePickHost.swift` is the sink (`pick:
  ((Request) async -> Picked)?`, the mirror of Android's `DatePickerHost`) and
  `App/DatePickSheet.swift` installs a `UIDatePicker` sheet for it. `EngineRouter.handleDate`
  awaits the sink, formats with the block's `format` (else `DateOps.defaultFormat(mode:)`) and
  publishes `date`, `iso`, `epoch_ms` and `user.date_status = PICKED`, so
  `DateOpsTests.testThePickerWritesItsResultThroughTheHost` runs the whole path with a fake host.
  The host runs the block's `on_change` **after** the pick (`dispatchSequenced`, each `@{…}`
  resolved against the variables the previous action left), because the label formatter reads the
  ISO the picker just wrote — `App/CardRenderer.swift`'s `date_input` hands the URL and the chain
  to the host together for exactly that reason.
- **`search_input` narrows while typing.** The block writes every keystroke to its variable and
  fires `on_search` after `debounce_ms`; `WorkspaceSearchTests` drives the shipped motorbike
  search through the engine, so a query that stops filtering is a test failure, not a device
  surprise.
- **The contract lists every capability, and every runtime routes all of them.**
  `vision.generate_code@1` (`CodeGenerateTool`), `data.codec@1` (`CodecTool`), `device.screen@1`
  (`ScreenTool`) and the `embedding` / `embeddings` aliases of `vectorize` resolve through
  `TerminalApp` + `ToolRegistry` + `NativeToolsSuite`, pinned by `CodeGenerateToolTests`,
  `CodecAndScreenToolTests` and `NativeToolsSuiteTests`. All of them are declared in
  `packages/contract/tools.json` now, so four things move together when a capability changes:
  the contract entry, `TerminalRegistry.aliases` (iOS), the Android `TerminalApp` alias map and
  desktop `tools::route` — `ContractTests.testAliasesMatchToolsJson`,
  `CapabilityContractTest` and `every_contract_capability_routes` each fail when one lags.
  `ToolIds.kt` is generated (`python3 tools/generate-tool-ids.py`, `--check` in CI-style
  review), and `apps/web/src/contract/registry.ts` reads the contract instead of restating it,
  so the dashboard cannot advertise a capability set the handsets do not have.
  Desktop `codec.rs` and `screen.rs` are the two that used to be missing: the codec is complete
  (Base64/Base45 and the `C1` chunk envelope, with the mobile limits), and screen answers
  keep-awake for real while screenshot/recording report `UNSUPPORTED`.
- **A symbology is decoded, never inferred.** iOS `executeScan` used to map 13 digits to
  `EAN_13`; it now reports a format only from a decoder or an explicit `format`/`symbology`
  argument, and `UNKNOWN` otherwise (`ScanFormat`). `ScanConsensusTests` pins the rule.
- **The live workflow is one macOS job.** `ios-live-device.yml` does XcodeGen, the simulator
  build, install, launch, the portal, the preview server and the tunnel in a single job, and caches
  `apps/ios/.build`, the SwiftPM caches, Homebrew and `build/DerivedData`. Two dependent macOS
  jobs sat queued for 15 minutes each and were cancelled before a runner picked them up; one job
  also reuses the warm cache inside the run. The launch step greps
  `ApexClient launcher: <n> workspaces` from the device log and fails on zero, which is the check
  that the `Workspaces` folder reference reached the bundle.
- **Text-only UI debugging on a simulator is an XCUITest.** A simulator has no
  `uiautomator`, so `apps/ios/UITests/ScenarioRunner.swift` executes a JSON scenario and writes
  the accessibility tree plus a screenshot after every step; `tools/ios_ui_debug` boots the
  simulator, installs the app, runs `xcodebuild test -only-testing:ApexClientUITests/ScenarioRunner`,
  and turns the recorded snapshots into `report.json` + `summary.md` with the failing selector
  and the visible elements. `TEST_RUNNER_IOS_UI_DEBUG_SCENARIO` / `..._OUT` are how the paths
  reach the test process. The scenarios are the same vocabulary as
  `tools/android_ui_debug/scenarios`. `python3 -m unittest discover -s tools/ios_ui_debug/tests -t .`
  runs the selector/report logic on Linux, so the harness is not macOS-only to test.

The iOS Xcode app target (`apps/ios/*.swift`) cannot be compiled on Linux; only the
SwiftPM `Contract`/`Engine` package under `apps/ios/Sources` is verifiable there. When
editing `Sources/Contract/TerminalRegistry.swift` or `Sources/Engine/Tools/TerminalApp.swift`,
keep `aliases` byte-identical to `packages/contract/tools.json` — `ContractTests.testAliasesMatchToolsJson`
and the Android `CapabilityContractTest` both assert this.

- `apps/ios` is a SwiftPM package (`Package.swift`) that builds and tests on Linux CI:
  `swift build` / `swift test`. The `CSQLite` system-library target binds the platform
  `libsqlite3`, so `libsqlite3-dev` (for `sqlite3.h`) must be installed. A Swift 6.x toolchain
  plus `libncurses6` are required; download from swift.org and add its `usr/bin` to `PATH`.

  Linux portability that bites (Swift 6.2 + glibc 2.41): `SOCK_STREAM` is typed
  `__socket_type`, so `addrinfo.ai_socktype` needs `Int32(SOCK_STREAM.rawValue)`; corelibs
  foundation has no `URLSession.bytes`, so `RealtimeWsTool` reads SSE with
  `session.data(for:)` under `#if canImport(FoundationNetworking)` and feeds the shared
  `EventStreamParser`; `URLSession` needs `import FoundationNetworking`; a default argument
  cannot reference another parameter (`publicClientId` defaults to `nil` and is derived in
  the initialiser).


### iOS app host and the `openhands/*` debug workflow

`apps/ios/App` is the UIKit host: `LauncherViewController` lists the bundles, and
`WorkspaceViewController` renders one workspace, runs its actions through `EngineRouter` and
switches pages. `CardRenderer` turns the document `DivCardRenderer` produced into views; the
engine's transform owns the workspace dialect, the host owns DivKit's node semantics only.

`.github/workflows/ios-live-device.yml` (dispatch only) builds the XcodeGen app for the simulator
with the **dev** channel (plaintext bundles, every tool card wired), launches it through the
portal and serves it to a browser. SwiftPM, Homebrew and DerivedData are cached, so a warm run is
a compile plus a simulator boot. There is no scheduled scenario run any more: the iOS checks that
must be automatic live in `swift test` on Linux (`HostRenderTests`), and everything that needs a
real simulator is driven live, because a scenario job burns a macOS runner to guess what a frame
would have told you.

Five things in this host cost a debugging round each — keep them true:

- **A gesture's target is weak.** `CardRenderer` is an `NSObject` and the controller (and the
  sheet) hold it for as long as its views are on screen. Built as a local, it died with the
  call and every tap and text-field edit was silently dropped.
- **`container()` must return `decorate(box, node)`.** The wrapper carries the node's
  background, paddings, border, `min_height` and actions; returning the bare box dropped all of
  them, so the hub's dark hero rendered white and a container-level action was inert.
- **A container installs its children.** `CardContainerView.children` adds the views in
  `didSet`; `arrange` only positions what is already a subview, so a container measured its
  children (the hub was 402x206) and drew nothing.
- **Measure a wrapping row against the space it has.** A label measured with an infinite width
  made its decorating box report that width, which pushed a sibling off screen.
- **`custom button` carries no box.** The Compose block pads 14/10, bolds its label and asks for
  48dp, so `DivCardRenderer.button` emits those and the host honours `min_height`.
- **`print` is block-buffered** in an app XCUITest launches, so diagnostics never reach the
  unified log; use `NSLog` (the launcher's `ApexClient launcher: N workspaces` line the workflow
  asserts is an `NSLog` for the same reason).

`DivCardRenderer.splicingCatalog` mirrors Android's `DemoCardRepository.hubCard`: the bundle's
`tool_catalog.json` is spliced into the container flagged `tool_catalog_after`, one
`nav://push?id=tool_<file>` per entry. The host resolves `card=`, `page=` and `id=` (with the
`tool_` prefix stripped). `HostRenderTests.testEveryNavActionResolves` and
`testHubSplicesTheToolCatalog` fail the suite when a link names nothing.

### Vision UI debug agents (`android-ui-debug.yml`, `ios-ui-debug.yml`)

Two headless workflows drive the **dev** build with a Gemini vision model through
[Mobilerun](https://docs.mobilerun.ai/) and write what they see into the job summary and an
artifact. Both run on `pull_request` and `workflow_dispatch` (prompt, model, steps, rpm inputs),
skip the agent when `GEMINI_API_KEY` is absent (fork PRs) and still build, install and launch.

- `android-ui-debug.yml` builds `assembleDevDebug`, boots a Pixel 6 API 34 emulator through
  `reactivecircus/android-emulator-runner` (after the udev rule that makes `/dev/kvm` writable;
  without it the action falls back to `-accel off`, which the emulator refuses) and hands the
  whole flow to `tools/android_ui_agent.sh`. That script, not the YAML, owns Portal setup
  (`mobilerun device setup` writes `enabled_accessibility_services` over adb), the install and
  launch, the proxy, and `mobilerun agent run --android --device emulator-5554`: the emulator
  action runs each line of `script:` in its own `/usr/bin/sh -c`, so shell state cannot span
  lines. `apps/android/debug.keystore` is gitignored and `build-apks.sh` generates it, so the
  build step generates it too or `validateSigningDevDebug` fails on a clean checkout.
- `ios-ui-debug.yml` builds the dev channel exactly like `ios-live-device.yml`, then serves
  the simulator through the `droidrun/ios-portal` XCUITest server (`./simulator.sh`, pinned commit,
  `GET /device/date` on `:6643`) and runs `mobilerun agent run --ios --device http://127.0.0.1:6643`.
  The portal is archived upstream, so a portal that never answers skips the agent with a warning
  rather than failing the job; `portal.log` is in the artifact. The flow itself lives in
  `tools/ios_ui_agent.sh`, which re-checks the portal and restarts it: an XCTest session prepares
  a *clone* of the simulator and can drop between steps. XCTest drives that clone, so the agent
  starts on the clone's home screen and opens ApexClient itself — `simctl launch` on the original
  UDID never reaches it, and tapping the `Droidrun-Runner` icon only shows a black screen.
- A run that acts and then reports a defect exits 0 with a `::warning::` — the report is the
  point of the job. Only a run that never takes a step fails.

Two things that will bite when editing them:

- **The CLI is `mobilerun agent run`.** `mobilerun run` is retired, `agent` lives in the
  `mobilerun-agents` add-on, and a tool environment must install both
  (`uv tool install mobilerun --with mobilerun-agents`) or `agent` is missing. Credentials and
  models are configured non-interactively with `agent providers add gemini --api-key-stdin`,
  `agent profiles add <name> --provider gemini --model … --vision on` and
  `agent configure <name> --selector <profile>`; `run --setup <name>` selects it. `-y` is
  required without a TTY.
- **Free-tier pacing is `tools/llm_rate_proxy.py`, not a model flag.** The agent builds its
  clients with `max_retries=0`/`attempts=1`, so a `429` ends the run. The proxy is a stdlib
  sliding window (`--rpm 15`) that the Google GenAI SDK reaches through
  `GOOGLE_GEMINI_BASE_URL=http://127.0.0.1:8765`; it retries `429`/`5xx` itself. It also
  **unwraps chunked responses**: `streamGenerateContent` answers `Transfer-Encoding: chunked`
  and the proxy re-sends with a `Content-Length`, so leaving the chunk sizes in the body makes
  the SDK's parse fail as `RuntimeError: LLM request failed (TypeError)` from
  `_GenerateContentResponse_from_mldev` — the real symptom of a broken proxy, not a bad model.
  `python3 tools/llm_rate_proxy.py --self-test` checks the window arithmetic and the chunked
  SSE path against a fake upstream.

## iOS ⇄ Android frame parity (`tools/ui_parity`)

Both UI workflows run the same `tools/ui_parity/scenarios/*.json` and upload one PNG per label, so
parity is a picture comparison, not a description of one. `python3 -m tools.ui_parity.fetch` fills
`.agent_tmp/ui_parity/{ios,android}` and `python3 -m tools.ui_parity.preview` serves them side by
side (`--selftest` proves every listed frame is served).

- **The Android side is committed.** `tools/ui_parity/baseline/android/*.png` is the reference:
  `fetch` copies it into the dump, so an iOS push costs one simulator job, not an APK build plus an
  emulator boot. `--capture-android` downloads a fresh set and `--save-baseline` replaces the
  committed one; `--only ios` fetches a single side.
- **A tap must land on what is visible.** Android's uiautomator dump lists only on-screen nodes, so
  a `wait` for a card below the fold times out; use `scroll_to` then `tap` with `"scroll": true`.
  The iOS runner taps recorded frames, so its `tap` scrolls the row clear of the tab bar first —
  without that the tap hit the chrome and the "hub" frame was the launcher.
- **Settle long enough to see a card.** A card switch repaints well after the tap on the emulator;
  the parity scenarios settle 8 s after `launch`, `tap` and `swipe`. A shorter settle screenshots
  a blank card and reads as a layout bug.
- `tools/ui_parity/preview.py --selftest` is the check that the gallery serves the frames a run
  produced; it is cheap and catches the relative-path regression that made every image a 500.
  `--baseline` serves the committed frames instead of a fetched dump, so the gallery works on a
  fresh clone with no artifact download.
- **Every route revalidates on a content hash.** `ETag` is the md5 of the bytes served (memoised
  on path + mtime + size), `Cache-Control: no-cache`, and `If-None-Match` answers an empty `304`
  for `/`, `/img`, `/raw`, `/meta.json` and `/refresh`. Flask's own `send_file` tag mixes in the
  mtime, so a re-fetch that rewrote identical frames invalidated every cached image and the
  gallery re-downloaded megabytes per refresh; the selftest re-saves a frame and fails when the
  tag moves.
- **A software-emulated device needs longer than CI.** With no `/dev/kvm` the emulator runs under
  TCG, where a tap repaints in 30-60 s and `uiautomator dump` answers "null root node" for several
  seconds at a time. `tools.android_ui_debug` reads `APEX_UI_TIMEOUT_SCALE` (dump retries, `wait`
  timeouts, polling) and `APEX_UI_SETTLE_SCALE` (every `settle`), so the committed scenarios run
  unchanged: `APEX_UI_TIMEOUT_SCALE=8 APEX_UI_SETTLE_SCALE=4 python3 -m tools.android_ui_debug run
  tools/ui_parity/scenarios/02-hub-apex-pos.json --apk …`.

### Live preview on the runners (`preview --remote`)

A local machine is too slow to build an APK, boot an emulator and drive a simulator at once, so
the devices live on GitHub Actions and this Flask app only proxies them:

```bash
python3 -m tools.ui_parity.preview --remote --port 12000   # /live: both panes + Stop/Restart
python3 -m tools.ui_parity.remote status|stop|restart --side ios|android|all
```

- **The tunnel URL is an artifact, not a summary.** `ios-live-device.yml` and
  `android-live-device.yml` write `live-url.txt` and upload it as `<side>-live-url` the moment
  cloudflared answers. An artifact is downloadable while the run is still going, so
  `RemoteSessions` needs nothing but `gh`: newest `in_progress` run of the workflow → `gh run
  download` → the URL. The job summary is for humans; do not try to parse it.
- **`/live` is the hub; `/live/<side>` is one device.** Each pane is an iframe of the ordinary
  live page, with `shot_src`/`act_base` pointed at `/live/<side>/…` and `/api/live/<side>/…`, so
  the page, the frame and the presses stay on this origin while `TunnelDevice` forwards
  `state`/`shot`/`act` to the runner's own `/api/live/state`, `/live/shot.png` and
  `/api/live/<action>`. The runner needs no change to serve a browser on the other side.
- **Restart is `gh workflow run`; Stop is `gh run cancel`.** Both workflows use one concurrency
  group per side with `cancel-in-progress: true`, so a dispatch replaces the live run instead of
  queueing behind a session that would hold its tunnel until the timer expired. A queued run
  newer than an in-progress one therefore reads as `queued`, not `live` on the tunnel that is
  about to die.
- **The Android emulator is booted by hand.** `reactivecircus/android-emulator-runner` tears the
  device down when its `script` returns, and the URL artifact has to be uploaded while the
  device is still up; a background `emulator` process from one step is alive for the rest of the
  job. Keep the KVM udev rule or the emulator refuses to boot.
- **A failed tunnel invalidates the session**, so the hub re-reads `gh` on the next request
  instead of showing a dead run as live for the whole 45 s TTL.
- **The tunnel is public.** Anyone with the URL can drive the runner's device for the window;
  `live_minutes` (dispatch input, `--remote-minutes` on a restart) is the only bound.
- `gh` must be authenticated with Actions write (dispatch + cancel) and read (runs, artifacts).

## Workspace packages (dev / prod channels)

A workspace is data, not Kotlin. A bundle is `workspace.json` (identity, `tools` flags, `urls`,
`cards.order`, `collections.files`), `card.json` (hub + every `user.*` variable),
`tool_catalog.json`, `tools/<card>.json` and `collections/*.json` (schema + `"seed"` rows).
`engine/workspace/WorkspaceRepository` loads them and `WorkspaceProvisioner.defaultWorkspaces`
maps each bundle to a `TenantWorkspaceSpec`, so adding a workspace is a folder plus a
`demo/workspaces.json` entry, never a Kotlin change.

The only committed copy is `apps/dev-server/client/public/workspaces/<slug>/`. The
`apps/android/src/dev/resources/demo/<id>/` tree the APK reads is generated from it by the
`syncDemoWorkspaces` Gradle task (gitignored), so a bundle is authored once and never duplicated
in the repository.

- Channel `dev` ships the plaintext folders; `prod` ships only
  `assets/demo/<id>/workspace.bin` (`APXW` | version | nonce | AES-256-GCM(gzip(json))).
  `encryptWorkspaces` (in `buildSrc`) runs for prod variants and fails without
  `-PapexWorkspaceKey=<64 hex>` / `APEX_WORKSPACE_KEY`; `BuildConfig.WORKSPACE_KEY` is empty in
  dev, and `WorkspaceRepository.loadEncrypted` fails closed when it is missing.
- **A workspace declares its channels in the bundle**, `workspace.json`'s
  `targets.channels` (`['dev']`, `['prod']`, or both — the default when the key is absent, which
  keeps a bundle shipping until it says otherwise). The generator writes it from
  `workspaces/<slug>/index.ts` (`targets: { android: true, channels: ['dev'] }`) or from
  `src/workspace.ts`. Both Gradle tasks read the catalogue's `index.json` instead of listing the
  tree, so the two channels ship different sets: `syncDemoWorkspaces` materialises the `dev` set
  into `src/dev/resources/demo`, and `encryptWorkspaces` packs the `prod` set straight from the
  bundle tree into `build/generated/workspace/demo` (it does not read the synced dev tree, which
  would be the wrong set). `acme_pos` is the dev-only showcase; `motorbike` ships in both.
  `WorkspaceCatalogue.kt` in `buildSrc` is the one parser both tasks use.
- Tasks are channel-qualified: `testDevDebugUnitTest`, `assembleDevDebug`, `assembleProdDebug`
  (there is no `testDebugUnitTest`/`assembleDebug` any more).
- **The version name comes from a local, not from `versionName`.** Inside a `productFlavors`
  block `versionName` is still null (it is populated later), so
  `versionNameSuffix = if (versionName!!.contains("-dev")) …` fails the whole build with
  `java.lang.NullPointerException` before a task runs — that is how the `v0.1.0-dev.2` release job
  died at `build.gradle.kts:100`. `apexVersionName` is a file-level `val` read by both
  `defaultConfig.versionName` and the flavor suffix. `:processDevDebugMainManifest` /
  `:processProdReleaseMainManifest` are the cheap way to see the merged `versionName` without
  packaging an APK.
- Dev authoring lives in the launcher's `top_bar_dev_tools_button` dialog
  (`ui/DevWorkspaceTools.kt` + `engine/workspace/DevWorkspaceImport`). Imports materialise the
  workspace under `filesDir/workspaces/<id>`, shadow the packaged copy (`DemoCardRepository`
  checks `importedBundle` first), and `unload` deletes the folder.
- A downloaded update lands in `filesDir/workspace_updates/<id>/` (`WorkspaceUpdate`), carries
  the encrypted `workspace.bin` plus `update.json` (`version` as `{major,minor,patch}`,
  `versionLabel`, `appliedAt`, `source`, `sha256`), and outranks both the packaged copy and a
  dev import in `WorkspaceRepository.loadAll`. The workspace `⋮ → Update workspace` action pulls
  it from the gateway, re-signs the fetched hub card and rebuilds the specs, so the card and the
  `v…` chip move together. Deleting `workspace_updates/<id>` is how you go back to the built-in
  card.
- `WorkspaceUpdate.installedIds(filesDir)` scans `workspace_updates/` for `workspace.bin` or
  `workspace.json`, and `WorkspaceRepository.loadAll` appends ids the packaged index does not
  list, so a peer- or gateway-installed workspace appears without a rebuild. In dev an
  encrypted update still returns `null` because `WorkspaceRepository.key()` is blank, preserving
  the plaintext-only boundary. Disconnecting a non-built-in workspace clears its update folder
  and dev import so it cannot reappear on the next reload.
- `WorkspaceUpdate.apply` evaluates `WorkspaceAccessPolicy` before `store(...)`, so an expired
  or device-pinned gateway update cannot overwrite a working local workspace.
- `GATEWAY_URL` (`.env`, gitignored; documented in `.env.example`) is the default authoring/
  update gateway. `WorkspaceUpdate.endpoint` reads `manifest.urls.updates.baseUrl` →
  `BuildConfig.GATEWAY_URL` → `urls.tunnel + /workspaces` (the shipped tunnel hosts are demo
  placeholders, so they are only the last resort); the published slug comes from
  `manifest.urls.updates.slug` (`owner_pos` → `owner-pos`). `WorkspaceUpdate.apply` tries
  `<base>/<slug>/workspace.bin` first and falls back to `<base>/<slug>/index.json`, so a static
  `python3 -m http.server` over `client/public` is a complete gateway in dev, and
  `<base> = <origin>/api/workspaces` is the dev-server's live one.
  `usesCleartextTraffic` is enabled by `src/dev/AndroidManifest.xml`, so only dev builds may
  talk plain HTTP.
- `WorkspaceRepository.loadAll()` defaults `filesDir` to `currentAndroidContext.filesDir`, so
  `WorkspaceProvisioner.defaultWorkspaces` (and therefore the startup spec list) already sees an
  applied update or import — a chip that says "Built-in Demo" after an update means that
  default was lost. `workspace.json`'s `version` (`{major,minor,patch}`; the legacy
  `schemaVersion` string still parses) carries into the chip, the launcher pill and the update
  outcome, so bumping it in TypeScript is the version handshake.

### Workspace data migration (`workspace.json` → `migration`)

A custom workspace can inherit an existing one's records without copying SQLite files. The
contract is data in the **target** bundle's `workspace.json`:

```json
"migration": {
  "from": ["owner_pos"], "mode": "once_if_empty",
  "replace_seeds": true, "copy_files": true, "retire_source": "keep",
  "collection_map": { "inventory": "inventory" },
  "field_map": { "inventory": { "old_col": "new_col" } },
  "defaults": { "inventory": { "tax_code": "VAT16" } }
}
```

`engine/workspace/WorkspaceMigration.kt` copies rows **by collection name** (never by the
source's numeric `collection_id`), applies field renames/defaults, rewrites
`workspaces/<source>/` inside every string value (including packed JSON), copies the source
sandbox, and rebuilds `_relations` through `ApexKitDatabaseEngine.importRecord`. One target
transaction covers schema import, rows and the audit row; a unique/constraint failure rolls
the target back and leaves the source untouched. `importRecord` applies the schema's own field
defaults and aborts when a required field is still missing, so a bad map fails the whole copy
instead of writing a partial row. `_workspace_migrations` is the idempotency
guard, so a later `Update workspace` only syncs schema and new collections.

Seeds are deliberately inserted **after** the row copy and after `_record_id_sequence` is
advanced, otherwise a new collection's demo rows would take ids 1..N and collide with the
source's preserved numeric ids. `WorkspaceProvisioner.ensureTenantSchemaAndSeed` resolves the
first configured source whose `workspace_<id>.db` exists, and `SduiEngineViewModel` carries
visit history to the target and forgets the source's usage for `disconnect`/`archive`;
deleting the source bundle itself remains an operator action, so `keep` is the shipped example.

Cross-device moves use `engine/workspace/WorkspaceDataSnapshot.kt`: an
`apex.workspace.data/1` JSON document (`{sourceId, exportedAt, collections, files}`) sealed
with `WorkspaceCipher` and imported through the same `copyInto` transform.

`workspaces/client-1-pos/` is the worked example (`manifest.id = client_1_pos`, migration
from `owner_pos`, `retire_source: "keep"` so the operator can verify before disconnecting).
`ApexKitDatabaseEngine.importTenantSchema` updates an existing collection in place; it must
never return to `INSERT OR REPLACE`, which cascade-deletes every record via
`records.collection_id`.

### Identity, pairing and the workspace key

Nothing identifies an install by hardware id, and no id is hard-coded in Kotlin.

- `engine/crypto/WorkspaceIdentity.kt` — three HMAC-SHA256 values with domain-separation
  prefixes, mirrored byte-for-byte by `apps/dev-server/server/utils/workspaceIdentity.ts` and
  `apps/ios/Sources/Contract/WorkspaceIdentity.swift`:

  ```
  appId        HMAC(key = APP_KEY, msg = "app-id:v1:"    + deviceId) → app_<32 hex>
  clientId     HMAC(key = appId,   msg = "client-id:v1:" + uid)      → workspace://<32 hex>
  workspaceKey HMAC(key = APP_KEY, msg = "ws-key:v1:"    + uid)      → wskey_<32 hex>
  ```

  `packages/contract/fixtures/identity/workspace-identity.json` is the shared vector
  (`WorkspaceIdentityContractTest`, `ContractTests.testWorkspaceIdentityMatchesTheSharedVectors`,
  `workspaceGateway.test.ts` all read it). `APP_KEY` comes from `-PapexAppKey=` /
  `APEX_APP_KEY` (`BuildConfig.APP_KEY`); a blank key derives **no** identifier, so pairing is
  unavailable, the workspace key row stays hidden and the settings sheet says so.
- `com/example/enginehost/DeviceIdentity.kt` — the only input is
  `Settings.Secure.ANDROID_ID`; it never leaves the app, only its HMACs do.
- `engine/workspace/WorkspaceQrResolver.kt` + `SduiEngineViewModel.handleScannedQr` — one
  scanner for every code shape: a desktop pairing payload fills the Connect sheet, a `wskey_` /
  `workspace://` / `https://…/workspace.bin|.zip|index.json` code installs the workspace.
  `installScannedTarget` fetches, `installScannedBundle` classifies by container (`APXW` →
  `WorkspaceUpdate.store` on both channels; zip → `DevWorkspaceImport.importZip`, plaintext →
  `importBundleText`, both dev-only), then `reloadWorkspacePackages` rebuilds the specs so the
  workspace appears without a restart. An already-installed id/key opens instead of re-fetching.
- The workspace key is **public** (it is what a QR carries). Show it, do not derive a secret
  from it: it names a workspace for this app, and the gateway still authorises by its own
  token.
- Collection `"seed"` rows are inserted by `ApexKitDatabaseEngine.importTenantSchema` when the
  collection is empty; that is why the demo workspaces need no Kotlin seed data.
- **Declare `canonical.fields` explicitly when a collection packs a document.** Omitting it makes
  `build-workspaces` derive the list from every schema field, so a packed `payload_json` is
  re-embedded into the next pack and the chunk count grows on every tap. `orders` lists its
  receipt header fields for exactly this reason.
- **Offline licence.** `workspace.json` may carry an `access` block (`issuedAt`,
  `expiresAt`/`ttlDays`/`ttlHours`, `pinnedAppIds`). `engine/workspace/WorkspaceAccessPolicy`
  evaluates it against a monotonic clock watermark, and a workspace that fails the check renders
  `engine/workspace/WorkspaceAccessPage` instead of its hub — its cards, collections and
  `seed_ops` never run. The gateway can stamp the block per request:
  `/api/workspaces/<slug>/workspace.bin?ttlDays=1&pinnedAppIds=app_…`. No `access` block means
  open and permanent, so old workspaces are unaffected.
- **CI identity and signing.** `build-release.yml` forwards the `APEX_APP_KEY` secret (a per-run
  stand-in otherwise) so `app_<32 hex>` / `wskey_…` stay stable across builds, and decodes
  `ANDROID_KEYSTORE_BASE64` into `$RUNNER_TEMP/upload-key.jks` (`ANDROID_KEYSTORE_PATH`) so
  releases are signed with the operator's upload key; without it the committed
  `my-upload-key.jks` (storepass123) is used.
- Custom icons travel as base64 PNG/JPEG in `icons/icons.json` (dev zip import supported) and
  land in `engine/icons/CustomIconRegistry`.

### Gateway API (`apps/dev-server`)

The dev-server answers the three documents the handset decodes under one base,
`<origin>/api/workspaces`, built from `workspaces/**` per request (never a stale snapshot):

| route | consumer |
| --- | --- |
| `GET /api/workspaces` and `/api/workspaces/index.json` | `DevWorkspaceImport.parseCatalogue` (Browse) |
| `GET /api/workspaces/<slug>/index.json` | `DevWorkspaceImport.importFromUrl` / `WorkspaceUpdate.apply` |
| `GET /api/workspaces/<slug>/workspace.bin` | the prod update path; `APXW`, 404 without `APEX_WORKSPACE_KEY` |
| `GET /api/workspaces/<slug>/share` | `{ url, qr }` — the workspace view's QR panel |

`<slug>` resolves by dev-server slug (`owner-pos`) or manifest id (`owner_pos`).
`server/utils/workspaceBin.ts` seals `APXW` exactly like `WorkspaceCipher.kt`
(`APXW` | 1 | nonce | AES-256-GCM(gzip(json))), and
`apps/android/src/test/resources/workspaces/owner_pos.apxw` is a blob it produced that
`WorkspacePackageTest` decrypts — change either side and a test fails.

The QR (rendered with `uqr`) encodes `<base>/<slug>/index.json` for the **Host the browser used**,
so open the dev-server over the workstation's LAN address. On the handset, launcher → dev tools
→ **Scan QR** (or paste into *Share link*) calls `DevWorkspaceImport.importShareLink`, which
normalises the scanned text (`WorkspaceShareLink`), follows a `share` document once, and
materialises the bundle under `filesDir/workspaces/<id>`; the workspace then reloads in place.
A scanned bundle names its own workspace, so the dialog's target selection is not involved.

### Workspace gateway (`apps/gateway`)

The publish path for workspace bundles: a workspace **folder zip** in, a verified `APXW` out. The gateway is an
**ApexKit edge function** — one script uploaded to ApexKit — plus a React dashboard. There is no
Nitro server, no Docker image and no platform preset: ApexKit is the stateful service
(collections, records, file storage, users) and owns the catalogue. Run the **prebuilt binary**
(`pnpm apexkit:fetch` → `artifacts/apexkit/apexkit`); never build the Rust workspace here.
Deployment: [`docs/deployment/gateway.md`](docs/deployment/gateway.md).

Two generations ship the **same HTTP contract**, so the handset and the dashboard cannot tell
them apart. The dashboard is neither generation's: `apps/gateway/client/` is the only source and
`pnpm -C apps/gateway run build:client` the only build (`dist/client`), which `v1:build` and
`v2:build` both call. Never put a `client/` or `public/` under `v1/` or `v2/` — the
`gateway-v1` CI job fails when one reappears, and the dashboard reads only fields both functions
answer (`GET /api/health` → `status`, `runtime`, `collections`, `binKeyConfigured`, `latencyMs`,
`time`; there is no `apexkit` field, which is what left the auth screen stuck at
"probing ApexKit…" against v2).

| | `apps/gateway/v1` | `apps/gateway/v2` |
| --- | --- | --- |
| Target | beta.1-era sandbox | **beta.3+ (current)** |
| Ships as | `v1/edge/dist/gateway.js` (esbuild inlines everything) | `v2/gateway.ts` — ApexKit transpiles it, no build |
| Router | hand-written segment matching | Hono from `https://esm.sh/hono@4.6.14` |
| Crypto | hand-rolled SHA-256 + a `$wasm` AES module | `node:crypto` + `@noble/ciphers` |
| gzip | `$zip`'s deflate + a hand-written gzip header | `fflate` |
| Tests | 50 vitest unit tests + a stubbed smoke test | `v2/e2e.ts`, 96 checks on a real binary |

v2 is the target for new work; v1 stays until every deployment runs the newer binary.

- Route base is `<origin>/api/v1/run/gateway`; the handset wants `<origin>/api/v1/run/gateway/api/workspaces`.
  ApexKit strips that prefix before the script sees `req.url`, so v2's Hono routes are plain
  `/api/...` paths (v1's `pathOf` strips it defensively for direct calls and tests).
- Collections: `apps` (uid, name, description, version, schema_id, verified, manifest_id,
  workspace_key, owner_id, owner_email, expires_at, revoked, plan, webhooks, webhook_log,
  published_at), `json_schemas` (app_id, name, version, json_file, sha256, size, verified,
  verified_at, notes), `workspace_requests` and `complaints`. `deploy.ts` creates them
  (`v2/collections.json` is the same definition as data) and adds fields a stored schema
  predates; a field that exists is never rewritten.
- Verification is the publish gate. `POST /api/apps/:uid/schemas` stores bytes + a row with
  `verified: false`; nothing is served until `POST .../schemas/:id/verify`. Unverified versions
  answer `404` from `index.json`/`workspace.bin` and are absent from `/api/workspaces/index.json`.
  Rejecting the published version unpublishes the app; a published version cannot be deleted.
- **The upload is the workspace folder, zipped.** `apps/gateway/shared/workspace-bundle.ts`
  (inlined into v2 by `deploy.ts`, imported by v1's esbuild bundle) unzips, locates
  `workspace.json` (root or a single folder), scans `card.json`, every `cards.order` entry under
  `tools/` and every `collections.files` entry, rejects a missing/unparseable part, and packs it
  all into one `apex.workspace.bundle/1` document (`manifest`, `hub`, `cards[{name,body}]`,
  `collections[{name,schema,seed,id}]`, `catalog`, `icons`). A broken tree answers `422` with
  `data.issues`. The archive travels base64 (`{bundleBase64}`; see the sandbox note above), which
  `decodeUploadEnvelope` unwraps; a raw `application/zip` answers `422` with that instruction. A
  packed `.json` is still accepted (stored byte-for-byte, warned as unverified) so an existing
  publish script keeps working; the dashboard upload dialog and
  `v1/scripts/publish.ts --bundle <folder|zip|json|url>` zip a folder for you.
- **The gateway stamps the controls, the upload never supplies them.** `workspace.bin` is built
  from the stored document on every read: `manifest.id` becomes the app's manifest id,
  `manifest.access` becomes `{issuedAt, workspaceUid, expiresAt, plan, allowPeerShare}` from the
  `apps` row (the same values `appStatus` enforces, so a licence extension takes effect without a
  re-upload), and `manifest.urls.updates` becomes `{baseUrl: <origin>/api/workspaces, slug}`.
  `issuedAt` is the row's `publishedAt ?? createdAt`, never `now`, or every read would seal
  different bytes and the bin could never answer a 304. The
  sealed bytes therefore differ from `index.json` (which serves the packed document unchanged) and
  carry their own ETag; tests compare with the controls stripped
  (`v1/tests/workspaceBundle.test.ts`, `v2/e2e.ts`).
- `workspace.bin` is sealed on read (`APXW | 1 | nonce | AES-256-GCM(gzip(json))`, byte-compatible
  with `WorkspaceCipher.kt`), so a key rotation needs no re-upload. An app's own `workspaceKey`
  beats `APEX_WORKSPACE_KEY`. v1 seals through `@apex/workspace-bin` (WebCrypto), v2 through
  `@noble/ciphers`; `v2/e2e.ts` decrypts the served bytes with the shared package, which is the
  same implementation the dev-server and the worker use.
- **Both served surfaces carry the controls, not just the sealed one.** `injectWorkspaceControls`
  stamps `manifest.access` / `manifest.id` / `manifest.urls.updates` from the **app row** on read,
  and `workspaceDocument` (the dev plaintext `index.json`) applies it exactly like `workspaceBin`:
  a dev handset installs the plaintext bundle, so an archive's own expiry would otherwise be the
  one the device enforces. The two ETags are therefore namespaced (`apxw:<stamped>` for the bin) —
  two representations of one bundle must not answer each other's `If-None-Match`. E2E compares the
  served document with `withoutControls(...)`, and pins the row expiry reaching `index.json`.
- **The upload is a zip of the workspace folder.** `shared/workspace-bundle.ts#packWorkspaceUpload`
  strips a wrapping directory, ignores build noise, refuses paths outside the root and fails with
  `data.issues` on a tree with no readable `workspace.json`, no hub card or an unreadable card; the
  dashboard's upload dialog runs the same function in the browser so preview and `422` agree. A
  packed single `.json` is still accepted (warned: its tree was not verified).
  `GET /api/apps/:uid/schemas/:id/structure` re-scans a **stored** version and answers its tree,
  the controls that will be stamped and the two install links — the App Studio version row's
  `structure` action renders it, so publishing is not blind.
- Accounts are **ApexKit users**, and v2 keeps none of that machinery: the dashboard posts to
  ApexKit's `/api/v1/auth/login` itself (the SPA is served by ApexKit, so it is same-origin), keeps
  the JWT and sends `Authorization: Bearer`, and `req.auth` is ApexKit's verified identity. There is
  no sign-up, session cookie or password route in `v2/gateway.ts`; create accounts in ApexKit and
  attach a budget. Admin = email in `GATEWAY_ADMIN_EMAILS` or an ApexKit `admin` role.
  (`GATEWAY_ADMIN_TOKEN` opens `/api/apps/**` for CI; v1 keeps its own `/api/auth/*`, which the
  shared dashboard no longer calls, and answers `/api/me` for the session read.)
- **Workspace ownership is a budget, not a flag.** The `developers` collection holds one row per
  workspace-owning ApexKit account: `credits` (licence-days, the pool every licence is drawn from),
  `max_workspaces`, `max_licence_days`, `active`. A caller with an active row is a `developer`
  (`GET /api/me` reports the role); the admin owns the terminal and is uncapped. `POST /api/apps`
  charges its `days`, a licence extension charges the difference, and a request that would outlast
  the pool answers `402` rather than a silently clamped licence. `/api/apps*` is ownership-scoped:
  a developer's list is their own, another owner's uid is a `404` (not a `403`, which would confirm
  the uid), and only the admin may reassign an owner, change a plan or revoke. Suspending a
  developer is `active: false`; their workspaces stay. `max_licence_days` may exceed the pool — the
  cap is per workspace, the pool is the real limit.
- Licensing is evaluated at read time (`appStatus`): `revoked` → 403, `expires_at` in the past →
  410, both absent from the catalogue. `PATCH /api/apps/:uid/license` owns owner/expiry/revoke/plan.
  A request approval provisions the app with the requester as owner and a 30-day licence.
- Admin gates differ: `/api/apps/**` accepts the `GATEWAY_ADMIN_TOKEN` machine token **or** an
  admin session; `/api/admin/**` is **session-only**, so a CI token cannot read the admin UI.
  `/api/workspaces/**` is public because a handset has no credentials — verification, expiry and
  revocation are the access control.
- **Ownership gates the versions and webhooks, not the role.** `download`, `reject`, version
  `DELETE` and the three webhook routes go through `workspaceCaller` + `assertOwns`, so a
  developer manages their own bundle and its hooks while a foreign uid answers `404`; before that
  they were `guardAdminAccess`, which locked the App Studio developer out of the very workflow it
  exists for. `deleteSchema` also deletes the stored `jsonFile`, so a deleted version leaves no
  document behind (`deleteApp` reaches it through `deleteSchemaRecord`, so an app delete frees
  them too). `createApp` records the caller as `owner_id`/`owner_email` (the admin may override),
  which is what makes `listApps` ownership-scoped for a developer.
- `GET /api/admin/users` is the account directory behind the dashboard's pickers: it forwards to
  ApexKit's `/api/v1/admin/users` with the **caller's** bearer (the machine token means nothing to
  ApexKit), so it is a session-admin route and lists every account, whatever its role.
- `GET /api/workspaces/<slug>/share` returns **both** install links: `url`/`qr` for the plaintext
  `index.json` (the dev import path, and still the top-level shape the handset's
  `WorkspaceShareLink` follows) and `bin: { url, qr, sealed }` for the sealed `workspace.bin` a
  prod handset pulls. `sealed` is false and `bin.qr` null when neither the app nor the gateway
  carries a workspace key, because that route answers 404 — the dashboard turns that into an
  amber "set APEX_WORKSPACE_KEY" note instead of a QR that cannot install anything.
- **The Manifest id field cannot hold a dash.** `WorkspaceBundleCodec.validateManifest` refuses
  anything outside `[a-z0-9_]{2,40}`, and the app row's id is stamped into every sealed bundle, so
  the dashboard normalises as you type (`toManifestId`) and `POST/PATCH /api/apps` answers `422`
  with a `suggestion`. A row created before that guard no longer poisons a bundle either:
  `injectWorkspaceControls` keeps the authored id when the row's one is invalid. **The upload is
  the whole folder as one `.zip` and nothing else**: `packWorkspaceUpload` refuses a single JSON
  document (and a zip that only wraps a packed `index.json`) because the tree is what gets scanned,
  the dashboard's dropzone accepts `accept=".zip"`, and `packWorkspaceZip` is the only path into a
  version. Publishing individual JSON files is what breaks a tree.
- **A `Modal` must be portalled.** `Card` uses `backdrop-blur`, which is a containing block for
  `position: fixed`, so a modal rendered inside one was clipped to the card (the install-link QR
  lost its header and footer). `ui.tsx`'s `Modal` returns `createPortal(…, document.body)`; any
  new overlay should do the same rather than rely on `z-50`.
- Webhooks: `app.created|updated|deleted`, `schema.uploaded|verified|rejected|deleted`, plus
  `ping` from the dashboard test button, which **bypasses the subscription filter** (it used to be
  filtered out, so the test button silently delivered nothing on a filtered endpoint).
  `x-apex-signature: sha256=<hmac of raw body>`, three attempts, last 25 deliveries on the app.
  Fan-out runs after the response.
- `:slug` resolves an app `uid` **or** its `manifest.id`, so the handset's `owner_pos` and the
  gateway's `owner-pos` both work.

```bash
pnpm apexkit:fetch
bash apps/gateway/v1/scripts/apexkit-dev.sh   # ApexKit :8090, data in apps/gateway/.data
pnpm -C apps/gateway run v2:deploy            # collections + gateway.ts (GATEWAY_SCRIPT_NAME picks the name)
pnpm -C apps/gateway run v2:check             # tsc --noEmit over the single file
pnpm -C apps/gateway run v2:e2e               # its own ApexKit on :8092, 96 checks
pnpm -C apps/gateway run dev                  # ApexKit + deploy v2 + Vite :3100 (HMR)
pnpm -C apps/gateway run dev:v1               # the same loop against the v1 function
pnpm -C apps/gateway run preview              # vite build + vite preview of dist/client :3100
pnpm -C apps/gateway run build:client         # the shared SPA -> apps/gateway/dist/client
pnpm -C apps/gateway run v2:build             # the shared SPA + v2 typecheck
pnpm -C apps/gateway run v1:dev               # ApexKit + v1 + dashboard :3100
pnpm -C apps/gateway run v1:test              # vitest (50)
pnpm -C apps/gateway run v1:e2e               # live v1 flow
```

- **"The handset rejects my install link" has four causes, and the phone names none of them.**
  `apps/gateway/scripts/probe-workspace-bin.ts <url|--file> [--key …] [--app-id …]` separates
  them: a session/auth gate (`401`/`403` — what a `*.studios.litng.ai` studio URL answers once its
  session ends, so the request never reaches the gateway and no key work matters), a script that is
  not deployed (`404 Script not found`), a JSON answer where the sealed file should be, and the
  container's own verdict — `APXW` magic, GCM authentication with the APK's build key, then the
  manifest's `access` block against `--app-id` (`app_<32 hex>` from `APP_KEY` + device id, or pass
  it directly). Tests: `node --test apps/gateway/scripts/probe-workspace-bin.test.ts`. Two traps
  it encodes: Java's `Cipher` emits `ciphertext||tag`, so the last 16 bytes are the auth tag and
  reach `setAuthTag`; and a **dev** APK has an empty `BuildConfig.WORKSPACE_KEY`, so a sealed
  bundle cannot install on it at all — `⋮ → Developer diagnostics` shows whether the running build
  carries one. A tenant-scoped token reaches `/tenant/<id>/api/v1/…` and gets an empty `403` on the
  root routes; a tenant's own scripts live there too (`GET /tenant/<id>/api/v1/admin/scripts`
  answers `200` where the root answers `403`).
- **"Rejected" is three different failures, and the size of `workspace.bin` is not one of them.**
  The upload is a folder tree (~106 KB zipped, ~117 KB packed JSON) and the sealed bin is that
  same JSON gzipped (~18 KB), so a "too small" bin is normal. `apps/gateway/scripts/probe-workspace-bin.ts`
  now prints the phone's own verdict — `accepted`, `workspace key expired on …`, `pinned to another
  device (your App ID: …)`, `not a workspace bundle (…)` — by porting `WorkspaceBundleCodec.decodeAny`
  (both shapes: packed `cards` array and dev-server `cards` object + `order`) and
  `WorkspaceAccessPolicy`. `packWorkspaceUpload` applies `WorkspaceBundleCodec.validateManifest` at
  upload time (id `[a-z0-9_]{2,40}`, `format` `apex.workspace/1`, array `capabilities`), so a
  `workspace.json` a phone would refuse is a `422` instead of a published version.
- **A proxy that rewrites `Host` puts `127.0.0.1` in every install link.** `originOf` prefers
  `x-forwarded-host`, then `Host`, then the bind address, and `GATEWAY_PUBLIC_URL` overrides the
  lot; cloudflared's default sets `Host` to the origin service, so the served `index.json`/`share`
  documents point at `http://127.0.0.1:<port>` and a handset follows them into nowhere
  (`--http-host-header <public host>` or `GATEWAY_PUBLIC_URL` is the fix). `/api/health` reports
  `publicUrl` plus `publicUrlLoopback` and a `publicUrlWarning` naming the fix. Self-calls to
  ApexKit deliberately keep the loopback origin (`apiBaseUrl`), because routing them out through
  the proxy answered `403` to the function's own sign-in.

**ApexKit sandbox, measured on `v0.1.0-beta.3`** — each fact decides a design choice:

- TypeScript is transpiled **per request and parsed as TSX**: a generic arrow needs `<T,>` and an
  assertion must be `as Foo`. `<T>` / `<Foo>value` are JSX and fail with `expecting ';'`.
- `import 'https://…'` is resolved and cached per process, so a remote import is fetched once per
  server start — **pin the version** (`hono@4.6.14`, `fflate@0.8.2`, `@noble/ciphers@1.2.0`,
  `uqr@0.1.3`). `@/esm/hono` is **not** present on this build; bare `hono` is not resolvable.
- **Module evaluation is charged to the request that triggers it**, against a 1000 ms budget, so
  only Hono may be imported at module scope. Four static imports cost ~600 ms here and over the
  whole budget on a GitHub runner, where `GET /api/health` died with `Error: interrupted` inside
  fflate's top-level code. v2 fetches fflate/noble/uqr through memoised dynamic imports on first
  use; a new remote import belongs there too, not at the top of the file.
- `node:crypto` exports `createHash`, `createHmac`, `randomBytes`, `randomUUID` — and **no
  ciphers** (`createCipheriv` is missing, `timingSafeEqual` is missing). `crypto.subtle` has only
  `digest`/`importKey`/`sign`/`verify`, so **AES-256-GCM must come from a library**: v2 uses
  `@noble/ciphers`' `gcm`, v1 uses its wasm module. Neither can be replaced by `crypto.subtle`.
- `node:zlib` and `CompressionStream` are absent; gzip comes from `fflate` (v1 built the gzip
  header by hand around `$zip`'s raw deflate).
- `$env.get(key)` is **async**; reading it without `await` yields a Promise and every setting
  silently becomes `''` (a deployment with no admin token and no `.bin` key).
- Passing an **`AbortSignal` to `fetch` segfaulted the v1-era runtime**. The webhook dispatcher
  races a timer (`withTimeout`) instead; `v1/tests/webhooks.test.ts` pins "no `signal`".
- `$files.save(name, base64, contentType)` takes three arguments and **returns its own
  `<uuid>.json` filename** — store the returned name, not the one passed in. `$files.read(name)`
  and `$files.delete` are the read paths; `$files.list` is not a function on this build.
- `$db.users` has `get`/`create` only — listing accounts goes through
  `GET /api/v1/admin/users` with the caller's token.
- A JSON request body arrives **re-serialised** (sorted keys, compact): `req.arrayBuffer()`
  returns that, so a served `index.json` is content-equal to the upload, not byte-equal. Compare
  parsed documents in tests (`v1/scripts/e2e.ts` and `v2/e2e.ts` do).
- **A binary request body arrives corrupted.** `req.arrayBuffer()` hands back the body after the
  sandbox decoded it as UTF-8 and re-encoded it, so every non-UTF-8 byte becomes `EF BF BD`: a
  276-byte zip arrived as 320 and fflate read one nameless, empty entry, which surfaced as "the
  archive contains no files". A workspace archive therefore travels **base64** —
  `{bundleBase64, version, notes}` JSON, a multipart `bundle` field, or a bare base64 body — which
  `decodeUploadEnvelope` in `apps/gateway/shared/workspace-bundle.ts` unwraps; a raw
  `application/zip` is refused with the instruction. Response bodies are byte-safe, which is what
  `workspace.bin` relies on.
- `POST /api/v1/admin/scripts` is an upsert keyed by name, so a redeploy needs no PATCH (the
  `/:id` route only answers DELETE).
- A `Uint8Array` body in `new Response(...)` / `c.body(...)` **does** round-trip as bytes, which is
  what `workspace.bin` relies on. `Response` bodies are not streamed; buffer them.
- v1 only: nothing on its request path may import `node:crypto`, `node:zlib`, `node:fs` or
  `node:http` — `v1/edge/src/platform.ts` holds the WebCrypto helpers and `@apex/workspace-bin`
  seals with `CompressionStream` (its `encodeWorkspaceBin` is **async**).

### Peer workspace share (`⋮ → Share workspace`)

The in-tenant share sheet moves a signed `workspace.bin` between handsets without a gateway.
The receiver runs the same licence check the packaged path uses, **before** anything is written.

- `engine/workspace/WorkspaceSharePackager` — `loadShareableBin` reads the existing
  `workspace_updates/<id>/workspace.bin` (or the packaged `demo/<id>/workspace.bin`), decrypts
  it only to inspect the manifest, and returns the **original bytes** unchanged. A plaintext
  dev import/demo has no signed container, so Send fails with "No signed workspace.bin on
  device"; a build with no `WORKSPACE_KEY` also refuses. `verify` checks `APXW`, decrypts,
  decodes and evaluates `WorkspaceAccessPolicy`; a `WrongDevice` / `Expired` / `Unreadable`
  verdict bounces with a reason and never reaches `WorkspaceUpdate.store`.
  `manifest.access.allowPeerShare = false` opts a workspace out.
- `engine/share/PeerShareEngine` — Ktor CIO serves `GET /share/meta`,
  `GET /share/workspace.bin`, `POST /share/bounce`. Opening **Share workspace** starts Send
  automatically: `startLocalOnlyHotspot` (API 26+) first, then the shared Wi-Fi LAN + NSD
  (`_apexws._tcp.`), then Wi-Fi Direct as the OEM fallback. There is no transport chip and no
  Start sharing button. `selectHotspotIpv4` snapshots the site-local addresses before the AP
  starts, polls for 5 s, prefers a new `ap*`/`swlan*`/`softap*`/`wlan[1-9]`/`p2p*` interface,
  then an existing AP `.1`, then a new `.1` (a single-radio device reuses `wlan0`), and only
  after the whole window expires a generic new address — a `wlan0` that renews its router lease
  while the AP comes up is *not* the peer, and a receiver bound to the hotspot cannot route to
  it (`ENETUNREACH`). It ignores `rmnet*`/`ccmni*`/`tun*`/`tap*`/`ppp*`/`dummy*`/`v4-*` and
  point-to-point links, so a cellular/VPN address is never advertised in the QR. The QR is
  `apex-p2p/1` JSON with `url`, `sha256`, `workspaceId`, `title`, `version`, the hotspot
  `ssid`/`psk` when one is used, `sec` (`open`, `wpa2`, `wpa3`) so a WPA3 hotspot is joined
  with `setWpa3Passphrase`, and an optional `lanUrl` (the router LAN address) so a failed
  hotspot join can still reach the sender over shared Wi-Fi. OWE security types carry no
  passphrase and are advertised as `open`. Sender credentials strip the literal quotes older
  Android versions put around `SSID`/`preSharedKey`; a protected hotspot with a blank
  passphrase is rejected and falls through to LAN/Wi-Fi Direct. The receiver binds a
  `WifiNetworkSpecifier` (API 29+, which needs `CHANGE_NETWORK_STATE`) or a legacy
  `WifiConfiguration`, and both wait for a *leased* address: `onLinkPropertiesChanged` with an
  IPv4 address on 29+, `supplicantState == COMPLETED` **and** `dhcpInfo.ipAddress != 0` plus a
  `bindProcessToNetwork` on 21–28. `CONNECT_TIMEOUT_MS` is 45 s (scan → system prompt → tap →
  DHCP). `requestWifiNetwork` reports `JoinOutcome.Failed` for `onUnavailable`, a timeout and a
  `SecurityException` instead of swallowing it, and every callback is guarded by
  `networkCallback === this`, so a late `onLost` cannot clear a newer attempt's binding.
  Gateway resolution never relies on `isDefaultRoute` (a specifier network has none): DHCP
  server address (API 30+) → any gateway route → `WifiManager.dhcpInfo` on the same subnet →
  `inferSubnetGateway(<our ip>)`. `fetchAndVerify` tries the QR URL, that gateway, the inferred
  subnet `.1` and the `lanUrl`, retrying transient `ENETUNREACH`/`ECONNREFUSED` four times
  (400 ms apart) because `netd` installs the per-network route late; when the QR joined a
  hotspot the socket requires `boundNetwork` and fails with "lost the sender's hotspot…" rather
  than falling back to the cellular route. `WorkspaceReceiveSheet` shows Wi-Fi-off gating and a
  Retry button for `NO_NETWORK`/`DOWNLOAD_FAILED`. Peer HTTP uses a raw `Socket` (pinned to
  `boundNetwork` when present), not `HttpURLConnection`, so a prod build's
  `NetworkSecurityPolicy` never blocks the LAN transfer; `RealtimeUrlPolicy.isLanAddress` still
  restricts it to loopback/RFC1918/link-local peers.
  `ShareQr.parse` requires the protocol tag; `WorkspaceQrResolver` returns
  `QrTarget.PeerShare`, which `handleScannedQr` turns into the root receive sheet instead of
  trying to install the QR text as a URL. `fetchBytes`/`notifyBounce` open through
  `boundNetwork` when the QR joined a hotspot; `notifyBounce` is awaited (1.5 s cap) before
  `releaseNetwork()` so the sender sees the reason.
- **One owner per session.** `startSend` bumps a `sendGeneration` and launches a `sendJob` that
  joins the previous job and any queued `stopJob` before taking `serverMutex`, so a teardown
  can never close the server a later start opened; `stopSend()` cancels the job, closes the
  hotspot/NSD/Wi-Fi-Direct group and stops the server under the same lock. Receiving is the
  suspending `receiveFromQrSuspending`, called straight from `WorkspaceReceiveSheet`'s
  `LaunchedEffect`: Retry or a dismissed sheet cancels the join/download structurally, and a
  `receiveGeneration` guard keeps an abandoned attempt's `finally` from unbinding the network a
  newer attempt just joined. `stopSend()`/`stopReceive()` are separate — the share sheet's
  `onDispose` must not tear down the receiver's binding (nor the reverse).
- **A sheet's `dismiss` mirrors its Close button.** `bottomSheet({ dismiss })` takes one action or
  an array, and the QR sheets pass the same typed pair the Close button carries — `…_auto_swap` off
  then `show_…_sheet` closed — so Back / scrim / swipe stops the 600ms carousel instead of leaving
  it ticking. `apps/dev-server/tests/workspaces.test.ts` asserts both dismiss lists.
- `com/example/share/ShareProtocolGate` — pure permission/radio matrix (API 33+:
  `NEARBY_WIFI_DEVICES`; API <33: `ACCESS_FINE_LOCATION` plus location services), Wi-Fi only.
  Bluetooth is deliberately absent from the gate; the terminal keeps those manifest
  permissions for printing. The sheet renders status pills with one-tap fixes and re-inspects
  on `ON_RESUME`, so returning from Wi-Fi/Location settings starts the transfer without a
  manual Recheck.
- `com/example/ui/WorkspaceReceiveSheet` joins/downloads/verifies/installs and offers
  **Open workspace** only after `Granted`. `WorkspaceShareSheet` has two tabs: **Share** (the
  transfer, which starts on open and shows its QR as soon as the server is reachable) and
  **Workspace key** (`share_tab_key`). The key tab is the public `wskey_…` from
  `TenantWorkspaceSpec.workspaceKey` — never the APXW bundle key — drawn as a QR
  (`share_key_qr`), as selectable monospace text (`share_key_text`) with a copy icon
  (`share_key_copy`), and as a PNG the **Download QR image** button writes to
  `Downloads/ApexClient/` through `PublicDownloadHost`. Receiving is still entered from the
  workspace QR scanner buttons, not from a second tab inside Share workspace.
- **Bottom sheets** take the default insets (`contentWindowInsets = { BottomSheetDefaults.windowInsets }`)
  and call `SyncSheetDialogBars(surfaceColor)` instead of adding `navigationBarsPadding()` /
  `imePadding()` inside the content. Compose adds those insets through the sheet's window; adding
  them again left a grey gap above the 3-button navigation bar, and `{ WindowInsets.ime }` alone
  dropped the status-bar inset so the sheet drew under it. `SyncSheetDialogBars` also paints the
  dialog navigation bar with the sheet colour and disables contrast enforcement.
- **A sheet's height is capped on its content, never on the sheet.** `rememberMaxSheetHeight()`
  (87.5% of the window) on the body, with `rememberModalBottomSheetState()` and no
  `skipPartiallyExpanded`: a `Modifier.fillMaxHeight(0.92f)` on `ModalBottomSheet` itself sizes the
  container, and a sized container has no smaller anchor, so every sheet opened fully expanded and
  the handle could not be dragged. The body then caps itself (`heightIn(max = …)` for a scrolling
  column, `fillHeight = false` for `FileManagerTab` / `NotificationsTab` so their `weight` does not
  demand the whole sheet), which leaves the sheet content-sized and half-expanded on open.
  `SyncSheetDialogBars` no longer forces `setDecorFitsSystemWindows(window, false)` on the dialog
  window — that bypassed the inset handling above.

### Date and search inputs (`date_input`, `search_input`)

Both are `DivCustom` blocks in `packages/contract/custom-blocks.json`, with kit builders
`dateInput` / `searchInput` in `workspaces/core/kit/custom.ts`.

- Android `date_input` dispatches `date://pick` with `mode`, `format`, `out`, `value` (initial),
  `min` and `max`, so `DatePickerHost` owns the dialog and `CardVariableSink` owns the write;
  `on_change` runs only on `PICKED`. `search_input` writes every keystroke through
  `CardVariableSink` (card-local names included), debounces `on_search` when `debounce_ms > 0`,
  and falls back to `on_search` when `on_clear` is absent.
- The browser preview mirrors both in `renderModel.ts` + `AndroidCard.tsx`; `validate.ts`
  requires `variable`. Card-local names reach DivKit's controller through `CardVariableSink`;
  `EngineRouter.handleDate` no longer gates the `out` write on `WorkspaceVariableScope`.

### Dev-server authoring (TypeScript-only)

`apps/dev-server/workspaces/**` is the single source for `acme-pos`, `apex-kiosk` (manifest
`owner_pos`), `client-1-pos`, `customer-pos`, `chama-ledger`, `kinyozi-management` and
`motorbike`. It contains no `.json` sources or imports; the
`build-workspaces.ts` guard fails the build if either appears. Shared infrastructure lives in
`workspaces/core/` (`types.ts`, `registry.ts`, `build.ts`, `kit/`, `divkit/`). Each workspace is
`workspaces/<slug>/index.ts` plus a `src/` tree for its cards, collections and variables.
Author cards with the `@divkitframework/jsonbuilder` constructors re-exported by
`workspaces/core/kit` (`DivContainer`, `DivText`, `DivInput`, `divCard`, `fixed`, `matchParent`,
...). Never paste generated JSON into a `.ts` file: the builder classes are the source, the
generated bundle is the output. `hub` is a full `DivCard`;
each `cards[].card` is a raw div body, which `DemoCardRepository.toolCardDocument` wraps
under a Back button. Multi-page navigation uses `sdui_nav` (`nav://push|pop`) and simple
switching uses native `state`; both render in `DivKitMultiplatform` and the browser parity
runtime.

`apex-kiosk` (`owner_pos`) authors its collections with `@apex/query/schema`
(`src/collections.ts` — `defineCollection(...).toJSON()` is the shipped JSON) and its reads as
ApexQuery v2 documents (`src/queries.ts`, spread into a card payload plus that card's own
`output` map). Two reads stay on the v1 form: `db.query_one` for the receipt detail (only the v1
path applies the schema's `canonical` child projection, which is where `lines_json` comes from)
and the stock-value roll-up (v2 requires a `groupBy` for every `aggregate`, and a grand total
has no column to group by). Every v2 document must carry a `select` object — the engine
dispatches on presence, so a `filter`/`orderBy`-only payload would take the v1 path and ignore
`orderBy`. `OwnerPosV2QueryTest` dispatches every packaged `db.query` payload through
`EngineRegistry`, so an uncompilable document fails the Android suite instead of rendering an
empty list.

`motorbike` is the v2 reference workspace and ships on both channels (`targets.channels:
['dev','prod']`), so the dev demo tree and the encrypted prod bundle both carry it: four cards
(`home`, `trip`, `history`, `expenses`) over `routes` / `trips` / `expenses`, a styled `sdui_nav`
footer, and only `icons://native/*` glyphs. Its top-5 route list is `orderBy(use_count.desc())`, and its
per-method / per-category totals are the worked example of a `groupBy` whose empty case is
zero-filled by a one-row `@values` CTE plus a correlated `@query` (`coalesce` -> 0) — a grouped
aggregate returns no row for a method that took no money. `apps/dev-server/tests/motorbike.test.ts`
drives the exact payloads through `WorkspaceMemoryDb`.

`packages/query` is imported directly by `build-workspaces.ts`, so Node's strip-only TypeScript
loader reads it: no `enum`, no `namespace`, and no constructor parameter properties
(`constructor(readonly x: T)`) — those must be declared as fields and assigned in the body.

`pnpm schemas:build` regenerates every committed artefact from the TypeScript sources: the
dev-server bundles (the single copy of a workspace, which the APK's demo resources are derived
from) and the contract icon catalog. Output is always
2-space JSON, so a workspace's web bundle and its Android demo copy are byte-identical and a
stale one shows up as a plain `diff`. `pnpm schemas:check` verifies without writing. Both
workflows run the generator and then fail when `git status` is dirty, so a stale schema can
never be built into a demo APK — commit the regenerated output.

### A date the operator reads is `dd MMM yyyy`

`yyyy-MM-dd` is the storage and filter format, never the display format. Every card shows a day as
`28 Dec 2026` (`dd MMM yyyy`) and a moment as `28 Dec 2026 13:32` (`dd MMM yyyy HH:mm`), so a list
row never reads `2026-12-28` and no stamp reads `MMM dd`.

- **A row carries its own label.** A date written by a card is stored twice: the ISO field the
  query filters and sorts on (`trip_date`, `service_date`, `date`, `due_date`) and a
  `<field>_label` beside it, computed from the same picker (`pickDay` / `date://format`). The row
  card renders `item.<field>_label != '' ? item.<field>_label : item.<field>` (`rowDayExpr`), so a
  record written before the label existed still shows its date instead of a blank cell. Seed rows
  take `labelDay('2026-12-23')` from `core/kit/actions.ts`.
- **"Today" is a stored day, not a timestamp range.** A card cannot compare a display stamp
  (`2:32 PM`, `28 Dec 2026 09:00`) to `@now` in SQL, so the day column is written at insert
  (`format_date(now(), 'yyyy-MM-dd')`) and the query filters `= @{user.today}` after a
  `date://now?format=yyyy-MM-dd&out=user.today` action. That is what makes motorbike's
  cash/M-Pesa/expense tiles mean the day rather than all time (`tests/motorbike.test.ts`).

### Search and date fields (`search_input`, `date_input` in every workspace)

Every search box is the `searchInput` custom block, never a plain `input`: the block writes its
variable on each keystroke and fires `on_search` (debounced), so a list narrows while the operator
types instead of waiting for a blur. `on_search` carries the query action alone —
`<name>QueryAction(logId)` — because the block already wrote the variable; the `setVar` copy in the
older `<name>SearchActions` helper only stays for the Find/blur buttons that still use it.

Every date is entered through `dateInput`, never a text field: the native picker writes ISO
(`yyyy-MM-dd`) into the variable, and its `on_change` publishes a readable label through the
`date://` plane — `pickDay(variable, labelVar)` formats to `dd MMM yyyy`, `todayInto(...)` seeds
today, and `date://add` with `days: 30` is the "In 30 days" chip. `dateAction(op, options)` is the
kit's URL builder: it percent-encodes values, so a format with spaces (`dd MMM yyyy`) survives
`DivActionUrl`.

A form date is a `dateField`, never a bare `dateInput`: the picker takes three quarters of the row
and the last quarter is its shortcut chip — `Today` by default, `shortcut: {label, actions}` for
anything else (`+30 days` is a `date://add`). The readable label sits under the row so a form never
shows `2026-12-28`, and `dateField` writes the field's **own** variable — never a workspace-wide
`today` stamp, which would be the day the tab loaded rather than the day the form saves.

A foreign key is a **picker**, never a typed id: the operator cannot know the store's `mem_4`, and a
typo posts a row against nobody. `chama-ledger`'s `memberPickerField(spec)` renders the closed field
(`Choose`, the picked name or "Club-wide (no member)") and `memberPickerModal(spec)` the sheet —
`search_input` over `listBlock(idJson, memberRow, …, 'No member matches this search')`, mounted
beside the form's own modal in the card root, with `memberPickerVariables(spec)` declaring
`<key>_open` / `_json` / `_count` / `_search`. A row writes the id **and** the name into the form, so
the cell a contribution lands on is the member the operator picked. Somewhere a select list of the
real rows is already the picker: kinyozi's service / barber tiles write the id straight from the
tapped row.

`apps/dev-server/tests/workspaces.test.ts` walks every bundled card and fails when a `*search`
variable is bound to a plain input, when a `search_input` has no `debounce_ms`, when a date entry
is a plain input instead of a `date_input` whose `on_change` formats through `date://`, when a
`date://` URL percent-encodes an `@{…}` span, when a date picker is not `weighted: 3` beside its
`weighted: 1` shortcut, or when a free-text input is bound to a `*_id` / `*_member` variable.

Five engine rules make those blocks usable on a device — each was a shipped bug:

- **A custom block renders inside `WorkspaceTheme`, not inside the card.** The adapter wraps every
  block in the host's `darkColorScheme`, so an `OutlinedTextField`/`OutlinedButton` with no
  `colors` drew near-white text on a white card. `SduiLayoutBlocks.BlockColors` is the default ink
  (`text`, `placeholder`, `surface`, `border`, `icon`), and every block prop overrides it
  (`text_color`, `placeholder_color`, `background_color`, `border_color`, `focused_border_color`,
  `icon_color`). Never style a block from `MaterialTheme` and assume the card's palette.
- **`singleLine` constrains the value, not the placeholder.** `Text(placeholder)` wrapped to two
  rows and grew the field; the placeholder is `maxLines = 1, softWrap = false, Ellipsis`.
- **A block's own write must survive the next state sync.** `DivKitRenderer.writeCardValue`
  mirrors a workspace-scoped name into `EngineStateBridge`: the card declared it, so the bridge
  holds it too, and `pushVariables(EngineStateBridge.state.value)` runs after every action — a
  controller-only write was overwritten with the seed value (the picked date reverted to `""`).
  `EngineRouter.handleDate` pushes a scoped `out=` straight to the bridge for the same reason,
  and because it runs on `Dispatchers.IO` while the controller is main-thread only.
- **The bridge outranks the card mirror, for rendering and for actions.** A block evaluates
  against `blockVariables(bridge, cardState)` — `card + bridge`, so a name both maps hold takes
  the engine's value. `CardVariables` only follows through `ControllerBridgeSync`, so between a
  `local-db://` result and the next controller sync it still holds the authoring seed: the cart
  list rendered `[]` after a scan that had added a line, and only showed the row once the
  operator left the tab and came back (`BlockVariablesTest`).
- **`on_change` / `on_search` must run against fresh variables.** The map a block captures predates
  its own write, so `SduiCustomBlocks.freshVariables()` (`latestVariables` + bridge +
  `CardVariables.snapshot()`, merged the same way) is what goes to `dispatchAllActions` —
  including `dismiss` and the modal's `primary`/`secondary`.
- **A block prop must carry an unwrapped action.** The kit's `setVar()` emits DivKit's typed form
  `{log_id, typed: {type: "set_variable", …}}`. DivKit runs that itself on a real node, but a block
  prop (`dismiss`, `on_change`, `primary`) is dispatched by `runActionChain`, which reads `type` /
  `url` at the top level — so `flattenAction` unwraps `typed` in `extractActions`, `actionListOf`
  and the chain (and `flattenAction` in `packages/pos-ui/src/android-runtime/actions.ts` for the
  preview). Without it a sheet's Back / scrim / swipe closed nothing.
- **`div-action://set_variable` is dispatched from `Dispatchers.IO`.** A workspace-scoped literal
  goes straight to `EngineStateBridge` (`EngineRouter.handleDivAction`); only a card-local name or
  an `@{…}` value reaches `CardVariableSink`, and that call hops to `Dispatchers.Main.immediate`.
- **Telemetry is for the data plane only.** `SduiEngineViewModel.dispatchDivKitActionAwait` refreshes
  `refreshDatabaseTelemetry` only for `local-db://` / `workspace://` (plus the error banner). Every
  other scheme — a tab switch, `set_variable`, `date://`, `icons://` — used to walk `sqlite_master`
  and `PRAGMA table_info` for the whole workspace on a tap that touched no row, which is what made
  a sheet dismiss hang.
- **A `@{…}` in a URL must stay literal.** `dispatchAllActions` evaluates the URL against the
  variables it is handed; `%40%7B…%7D` is not an expression, so `date://format?value=%40%7B…%7D`
  reached `DateOps` as text and fell back to `now()`. `dateAction()` percent-encodes everything
  except the expression spans.

### Motorbike (`motorbike`) route management

- **"Recently used" is a stamp, not the lifetime count.** `routes.last_used` is a sortable
  `yyyy-MM-dd HH:mm:ss` (`lastUsedExpr`), bumped when a route is picked, when a trip is logged and
  when a route is created; `topRoutesQuery` orders `last_used desc, use_count desc, label asc`, so
  the two preview rows are what the rider is doing now and a picked route is always on screen
  (the seeded routes carry no stamp and fall back to the count).
- **Delete is armed by a long press.** A route row's `longtap_actions` write
  `user.route_arm_delete = @{item.id}`; that row then shows a Delete chip (and hides its check
  mark) and only the chip runs `db.delete`. A tap on the row still picks the route, so nothing is
  removed by accident, and deleting the selected route clears the selection instead of leaving a
  dead id in the form.

### Chama register: a cycle is added in a panel

The register's payouts tab carries **New cycle** (next `cycle_no` and a name derived from the list
it already holds), and the panel takes the name, the payee (a `json_list` over `members_json`, so
a typo'd name cannot be saved), the due date (`date_input`) and the expected pot. The card refuses
a half-filled form itself — DivKit's `is_enabled` on the upsert plus a message in the panel — and
the engine's own `errors_json` replaces that message when a write really is rejected. `db.upsert` reports `{}`
for an empty error list, so success clears the message rather than showing `{}`.

Both flows are verified on a device (`emulator-5554`, dev APK): the trip tab renders the two
most-used routes with the selected one check-marked, a long press swaps that row's check mark for
a Delete chip and the delete leaves four `routes` rows in `workspace_motorbike.db`, and the cycle
panel opens with `Cycle 4 of the rotation` pre-filled, highlights the picked payee, and refuses
the save with `Name, recipient, due date and pot are required` without writing a `cycles` row.

- **Injected taps do not reach a Compose `DatePickerDialog` window under TCG.** With no
  `/dev/kvm` the emulator runs software-rendered, and `adb shell input tap` on the picker's
  `OK` is accepted by `dumpsys window` (the app keeps focus) yet the dialog never dismisses, so
  `date_input` cannot be completed from the CLI there. The block itself is fine — the tap that
  opens the picker works, and `DatePickBridgeTest` covers the `date://pick` sink. Drive a
  date-entry flow on a hardware-accelerated device, or assert the write path through the
  dev-server test instead of the picker.

### Kiosk (`owner_pos`) card idioms

- **A scan always reports.** The scanned-item banner follows `owner.scan_state`
  (`idle | found | missing`), not `owner.scan_found`: the scan clears the previous code before
  reading, a miss renders an amber card naming the code (no `+ Add`), and a cancelled scan
  explains itself through `owner.sale_status`. Gating the banner on the lookup hit alone made an
  unknown barcode look like the Scan button had done nothing.
- **A conditional action is DivKit's `is_enabled`, not a second card and not a payload key.**
  `DivActionPerformer` evaluates `DivAction.isEnabled` before any handler runs, so a false value
  skips that action — whatever its scheme, `local-db://` included — and the rest of the chain
  still runs. The terminal needs no support for it: `EngineRouter` never sees a disabled action.
  It is what lets a scan append its line in the same chain
  (`is_enabled: "@{owner.scan_found && owner.scan_add == 'auto'}"`) and write nothing on a miss,
  and what keeps a half-filled form from reaching `db.upsert`. A payload key such as `only_if`
  would be engine surface that only Android understands — the preview (`runActions`) and the iOS
  host dispatch a card's actions themselves and read `is_enabled` instead, and
  `ConditionalActionTest` fails the build when a card guards with anything else. Guard the
  *local* writes too (as an expression that keeps the current value), and order them so a guard
  that reads a flag is evaluated before that flag is cleared.
- **A workspace setting is a `preferences` row, not a card variable.** A card's variables are
  re-seeded on every open, so an operator choice has to be data: `preferences` (`key` unique,
  `value` text) holds one row per setting and the card reads it *before* the action that uses it
  (`readScanViewAction`), then writes it back by the row id it just read. The scan's landing view
  is `scan_view` (`quick_items | cart`), chosen in the gear beside Scan; the read also means a scan
  lands on the stored view immediately instead of one scan late.
- **A fixed tile over an aggregate needs a row even when the aggregate is empty.**
  `aggregate` requires a `groupBy`, and a grouped aggregate emits no row for a group with no
  data. `paymentMethodTotal(method)` solves it with a one-row `@values` method table as the
  outer source and a correlated `@query` into the grouped totals, wrapped in `coalesce(…, 0)`.
  The three settled totals live on the Sales footer (`owner.total_mpesa|cash|card`,
  `owner.count_*`), refreshed when the tab opens; `OwnerPosV2QueryTest` pins the device numbers
  and `localDb.test.ts` / `renderModel.test.ts` pin the same ones in the preview.

### UI iteration loop — do not rebuild the APK for workspace work

Card, layout, copy and interaction work is data. Never run `build-apks.sh` / `gradlew
assemble*` to see a workspace change; rebuild **only** when the terminal engine itself changes
(a `tools://` handler, sheet/nav plumbing, a generic DivKit node or expression function in
`DivKitMultiplatform.kt`, `NativeToolsSuite`, `EngineRouter`). The loop for UI work is:

```bash
pnpm dev:dev-server          # Nitro on :3000, serving /api/workspaces from workspaces/** live
```

then in the running dev APK either

- launcher → `top_bar_dev_tools_button` → **Scan QR** (the workspace view's About tab renders the
  QR) or **Browse** → tap the workspace (imports the gateway's `index.json` into
  `filesDir/workspaces/<id>`), or
- in-tenant `⋮ → Update workspace` (applies `workspace_updates/<id>` and re-caches the schema
  version),

and re-inspect the screen. The emulator reaches the workstation through `10.0.2.2`
(`GATEWAY_URL=http://10.0.2.2:3000/api/workspaces`); a static `python3 -m http.server` over
`client/public` still works when only the built bundles are needed. Both paths reload the
workspace in place, so screenshots and `uiautomator` dumps are the only verification artifacts a
card change needs.

## General-purpose engine: no opinionated ops in app code

The terminal engine is an unopinionated runtime. It knows records, collections, schemas,
documents, lookup and the `tools://*` capabilities - it does **not** know products, carts,
orders, tickets, appointments or any other workspace's nouns. A workspace is data; its
semantics belong in that workspace's cards and JSON, expressed through the general surface.

**Never add a domain-named operation or helper to app code.** Concretely, do not add
`inventory.list`, `pos.checkout`, `cust.save_order`, `orders.*`, `products.*` and friends to
`EngineRegistry`, `EngineRouter`, `Tools`, `engine/db/**`, the desktop Rust `tools`, the iOS
`Engine`, or `packages/pos-ui`. When a card needs data it composes the general ops:

| Need | General op |
| --- | --- |
| filtered / sorted read | `db.query` (`table`/`collection`, `filter`, `order_by`, `limit`, `select`, `json_list_var`, `output._count`) |
| one row | `db.query_one` / `db.query` with `single` |
| count | `db.count` |
| create / update | `db.insert` / `db.update`; blank-id `db.upsert` inserts |
| delete | `db.delete` |
| parent/child rows (cart lines, order items, tags) | `db.append_child` / `db.set_child_qty` / `db.remove_child` (`id`, or `data` matching the schema's `append.merge_key`) |
| roll-ups and commit rules | `db.commit` (declared by the collection schema) |
| documents | `doc.pack` / `doc.chunk` / `doc.unpack` / `doc.assemble` |
| reference lookup | `lookup.resolve` |
| UI state (form fields, filters, toasts) | in-card `set_variable` / array actions - no engine call at all |
| device work | `tools://*` capabilities |

Rules of thumb:

- A new op is only acceptable when it is **general and reusable by any workspace**: it is
  parameterised by collection/field names and returns plain records. If its name contains a
  business noun, it is opinionated - put it in the workspace's card instead.
- Cross-platform parity is **not** achieved by porting an opinionated op to a second runtime.
  `apps/dev-server/client/src/workspace/ownerPosOps.ts` exists only as a migration crutch:
  anything it dispatches that `EngineRegistry` does not is a device-side `Unknown operation`
  failure. Drive both runtimes from the same generic op.
- Renderer code (`DivKitMultiplatform.kt`, `DivKitBitmapNode.kt`, `packages/pos-ui/src/
  android-runtime`) must stay domain-neutral too: implement DivKit *semantics* (a node type, a
  prop, an action), never a workspace special case. Prop names are the vocabulary in
  `vocabulary.ts`, not card-specific keys.
- Checklist before adding engine/app code: (1) can an existing general op plus in-card
  variables express it? (2) if not, is the new op parameterised by data, not by a business
  concept? (3) does it need no per-workspace branch?
- Audit grep - any hit means drift to remove:

  ```bash
  grep -rnE "'(inventory|pos|cust|orders?|products?|cart|tickets?)\.[a-z_]+'" \
    apps/android/src/main apps/ios/Sources packages/pos-ui apps/desktop/src-tauri/src
  ```

## Tool capability architecture (`tools://*`)

New terminal capabilities must be wired through **all** of these:

1. `engine/tools/impl/<Name>Tool.kt` — implements `ToolHandler`
   (`capability`, `requiredPermissions`, `suspend invoke(ToolArgs, ToolContext): ToolResult`).
2. `engine/tools/TerminalApp.kt` — add the handler to the list and register canonical
   capability + shorthand aliases in the `when (h.capability)` map.
3. `engine/tools/ToolRegistry.kt` — add the canonical id to `ProvenanceChecker.publisherAllowlist`
   so `Provenance.Publisher` callers may invoke it.
4. `engine/tools/NativeToolsSuite.kt` — add a `ToolSchema` (toolId, displayName, description,
   supportedOperations, defaultOptions, defaultOutputMapping), add a dispatch branch in
   `execute(...)`, add aliases in the tool-id normalizer, and add an `execute<Name>(...)` helper.
   Stateful tools (open sockets/connections) should be shared instances, not per-call.
5. `apps/android/src/main/AndroidManifest.xml` — declare any new runtime permissions.
6. `README.md` — add a row to the `tools://*` table.
7. `docs/tools/<name>.md` — add a per-tool reference doc and a row in `docs/tools/README.md`.

`NativeToolsSuite.execute(...)` returns output mapped into `user.*` DivKit variables via
`defaultOutputMapping`; types are preserved (IntVal/DoubleVal/Bool/Str).

## Icon scheme (`icons://native/<name>`)

Icons are **not** `tools://` capabilities — they are a resolver over a bundled catalog, wired
through two files:

1. `engine/icons/NativeIconCatalog.kt` — pure-Kotlin catalog (`NativeIcon(name, material,
   category, aliases)`), plus `normalize`/`find`/`findByMaterial`/`uriFor`. No Compose import,
   so it is unit-testable on plain JVM.
2. `engine/icons/NativeIconVectors.kt` — `resolve(material): ImageVector?`, the only file that
   imports `androidx.compose.material.icons.*`.

Consumer points: `DivKitMultiplatform.resolveIcon(name)` (used by `button.icon`, the `icon`
node, and the `image` node) and `EngineRouter.handleIcons()` (the `icons://` action branch,
which publishes `user.icon_name` / `user.icon_material` / `user.icon_category`).

Invariants enforced by `NativeIconCatalogTest` + `ExampleRobolectricTest`:

- Every canonical name and alias is unique across the catalog and resolves to one icon.
- Every `material` id is unique and is not shadowed by another icon's key (keys and material
  ids are both matched case-insensitively).
- Every catalog entry maps to a Compose vector, so a missing `NativeIconVectors` branch fails
  the build.

Adding an icon = append one catalog entry + one `NativeIconVectors` branch. Keep the catalog
asset-free (vectors only) so the APK stays well under the 4 MB budget. The catalog is
**285 icons** (285 unique materials, 670 keys); R8 inlines the vector table, so the whole
scheme adds roughly **64 KB** to the release APK (measured by building with and without
`NativeIconVectors`).

## Demo workspace showcase

The built-in demo tenants (`WorkspaceProvisioner.defaultWorkspaces`) are the live showcase
of the SDUI surface. `acme_pos` renders `demo/apex`; `apex_kiosk` renders
`demo/apex-kiosk` (`demoRoot` + `toolCardOrder` on the spec) and exercises the SQLite data
plane end to end. When a tool gains a user-facing operation, surface it in the appropriate
tenant too:

- `SduiOnFlyBuilder.build<Name>ToolBlock(spec)` — a DivKit container with live `user.*` readouts
  and `buildNativeToolTriggerBlock(...)` trigger buttons.
- `WorkspaceProvisioner.buildDefaultDivKitCardJson(spec)` — declare every `user.*` variable the
  block reads, and `add(...)` the block into the card's item list.
- `SduiEngineViewModel` — seed the same variables in the `EngineStateBridge.pushBatch(...)`
  reset so the card renders populated before the first tool call.
- `SduiEngineViewModel` + `DeveloperDiagnosticsSheet` — the workspace's developer surface is a
  `⋮ → Developer diagnostics` overlay, not a block under the card. It shows the revision
  (`v…`), the origin, the derived client id and the workspace key. There is no on-the-fly
  builder, no manual refresh and no schema-rollback ledger: the card the bundle ships (or the
  applied update) is the only source of truth, and going back means deleting
  `workspace_updates/<id>`.
- `DivKitMultiplatform.resolveIcon(name)` — map any new `icon` names to a Material icon; the
  demo also showcases the `icons://native/<name>` scheme via `buildNativeIconSchemeBlock`.

Demo cards are data (`src/main/resources/demo/apex/tools/*.json`), so nothing type-checks their
action payloads. A handler reads `payload["options"]` as flat string args — a button that omits
one fails at runtime with e.g. `missing url argument` instead of failing the build.
`demoCards_supplyTheArgumentsTheirToolsRequire` dispatches every `tools://` action in every
card and fails on those errors, so add the required argument when you add a button.

Naming: `inventory` is the ApexKit **collection/table** name in `WorkspaceProvisioner` and the
SQL payloads — it is schema and must not be renamed. User-visible demo content (card labels,
`user.*` variables, resource file names, icon refs) uses `catalog`.

`local-db://op/<name>` is the SQLite data plane (insert/query/count/delete), dispatched by
`EngineRouter` and documented in `docs/tools/local-db.md`.

`icons://native/<name>` is the icon resolver scheme, documented in `docs/tools/icons.md`.

### Rendering: real DivKit, not a private interpreter

Cards must be **real DivKit documents**. `engine/divkit/DivKitRenderer.kt` owns a `Div2View` plus
one `DivVariableController` shared with the app's `EngineStateBridge`, so `@{user.*}` reads live
app state instead of authoring defaults:

- The renderer **hoists `variables` out of the document** (root, `states[].div`, every `items[]`
  entry) and declares them on the controller. A card that keeps its own `variables` shadows the
  controller and freezes at its seed values — that is why `setDocument` strips them.
- Order matters: `setData` first, then push state; DivKit re-declares card variables on `setData`.
- DivKit 33.13 expression facts (all of them cost a debugging session):
  - there is **no `if()` function** — use the ternary `cond ? a : b` (nest in the false branch);
  - `visibility` is `Expression<DivVisibility>`, so `"@{cond ? 'gone' : 'visible'}"` works;
    `is_visible` does not exist in this version;
  - `content_description` is not a DivKit field — accessibility is
    `"accessibility": {"description": "..."}`;
  - supported functions are a fixed table (`len`, `round`, `min`, `max`, `getArrayString`,
    `toString`, `toInteger`, `contains`, substrings, date math); `chars`, `replace`,
    `startsWith` are not. `contains(haystack, needle)` is a plain substring test, so a card can
    ask whether a JSON list variable already holds a row (`contains(owner.cart_lines_json,
    '"sku":"' + item.sku + '"')`).
  - **two evaluators, two tables.** DivKit evaluates a typed action's value and every `url`
    itself; the app evaluates `payload` objects and `custom_props` through
    `DivKitExpression.kt`/`expression.ts`, which also accept snake_case aliases. So
    `@{format_date(now(), …)}` in a typed `set_variable` or a `date://` url is an unknown
    function on the handset — the write never lands and the field renders blank — while the same
    text inside a `local-db://` payload works. Use DivKit's names (`nowLocal`,
    `formatDateAsLocal`, `formatDateAsUTC`) on the DivKit-owned surfaces;
    `tests/workspaces.test.ts` walks every built card and fails on any other name
    (the table is `div-evaluable` 33.13.0's `GeneratedBuiltinFunctionProvider`).
- Custom blocks (`custom_type`) render through Compose, so their text is not in the Android view
  tree: card-level assertions must read the payload, not the `TextView`s.
- **`json_list` row variables are namespaced by the list's variable.** A row's fields are
  declared as `<list>_<row>_<field>` (`owner_catalog_json_0_name`), never `item_<row>_<field>`:
  every row container shares one `DivVariableController`, so two lists in one card (the sales
  ledger and the receipt modal over it) used to declare the same `item_0_total_display` and the
  later `setData` overwrote the earlier list's cells. The prefix is derived from `data_var`, not
  from a counter, so it is stable across recomposition.
- **Card-local variables are DivKit's, not the bridge's.** `pos_view`, `qty_1`, `show_add_modal`
  are hoisted onto the `DivVariableController`, and a block that renders card JSON (a nav page, a
  sheet) builds its renderer with `sharedController`, so the page resolves the same names.
  `CardVariables` mirrors the controller for `custom_props` evaluation, and `CardVariableSink` is
  the only way a `div-action://set_variable?name=…` or a tool's `?out=` reaches it —
  `EngineStateBridge` rejects a name without a `<scope>.` prefix. A second controller makes every
  `@{…}` in the page resolve to empty, which reads as "the card ignored the tap".
- **A typed `set_variable` has to reach `CardVariables` too.** DivKit applies a card's typed action
  itself and reports nothing, so `EngineDivActionHandler.mirror` writes the new value into the
  mirror as well as the bridge. Without that write the mirror kept the authoring seed, and because
  a block reads the mirror over the bridge (`bridgeState + cardState`), its panel opened —
  `visibility` follows the controller — while the block inside it stayed on `active == false`:
  the customer scan viewfinder showed a dark frame, and a Workspace Settings save only "fixed" it
  because a workspace switch clears the mirror. `TypedSetVariableActivationTest` clicks the
  shipped customer card's Scan QR button.
- **A guard on a value the same chain writes is `when`, not `is_enabled`.** DivKit answers
  `is_enabled` before it calls the app's handler, so an action guarded on what an earlier
  `local-db://` action produces (the kiosk scan: lookup writes `owner.scan_found`, the upsert and
  append depend on it) is dropped at tap time and the engine never sees it — the cart stayed
  empty while the banner said "Added Blueberry Muffin". `engine/router/ActionGuard.kt` and
  `Sources/Engine/Router/ActionGuard.swift` read a payload `when`, which the handler resolves
  **after** the previous action ran and strips before the op; `packages/pos-ui/…/actions.ts`
  (`gateActionPayload`) and `toolRuntime.ts` mirror it. A false `when` answers `Skipped` /
  `skipped` — no write, no banner. A typed `set_variable` is different: DivKit applies it itself,
  so guarding on one still works. `ActionGuardTest` (both platforms) plus
  `tools/ios_ui_debug/tests/test_workspace_bundles.py` pin it, the latter failing any bundle
  whose `is_enabled` reads a variable an earlier URL action in the same list writes.
- **`div-action://` is DivKit's.** `EngineActionSchemes` owns only
  `div-action://terminal.tool.invoke`; owning the whole scheme meant `set_variable` never reached
  DivKit and every tab, filter and modal stayed inert. The URL form is evaluated in
  `EngineDivActionHandler` (DivKit evaluates only the typed half), which is also where an
  `@{…}` value is resolved against the live controller.
- **`app://noop` claims a tap and does nothing.** A modal panel needs to consume the tap on its
  own surface, or it falls through to the scrim behind it; `EngineActionSchemes.isNoop` answers
  before the URL is queued, so it never reaches the router as an unknown operation.
- **A background card in the nav stack is `INVISIBLE`, not just `alpha(0f)`.** Transparency only
  skips drawing: the hidden page stayed hit-testable and its modal swallowed taps meant for the
  page on top, so `DivView(visible = false)` hides the platform view and keeps the card's state.
- **`tools://<tool>/<op>?a=b&out=<variable>`**: the query is split off before the tool/operation
  split and folded into the flat options (`payload.options` wins), and `out=` receives the tool's
  primary result as a card variable (`PRIMARY_OUTPUT_KEYS`). Reading the query after the split
  sent `image/source` to the scanner and dropped every URL argument. Compose also does not
  surface them as `clickable` in `uiautomator`, so a tap dump cannot tell a working block from an
  inert one — tap it and read the resulting screen or the workspace database instead.
- **Block and nested-page actions are sequential and awaiting.** `EngineCustomBlockAdapter` hands
  blocks `EngineDivActionHandler.dispatchAndSync`, so `dispatchAllActions` waits for each
  `tools://…?out=` / `local-db://` call before it resolves the next action's `@{…}`. A typed
  `set_variable` that follows a pending URL action is queued on the same tail; running it during
  the tap evaluated the *previous* scan's values. Two bugs came from the old fire-and-forget:
  `lookup.resolve` read an empty `owner.scanned_code`, and `db.append_child` ran before
  `db.upsert` had written `owner.cart_id` (`Record '' not found`).
- **The controller holds what the operator typed — push diffs, never the whole map.** A
  `DivInput` writes its text into DivKit's `DivVariableController` and tells nobody, so the bridge
  keeps the value from before the edit. `ControllerBridgeSync` (one per controller, shared by the
  card and every `sdui_nav` page / `json_list` row) records the value both sides last agreed on: a
  key that moved in the bridge is pushed, a key only the controller moved is left alone and
  flushed to the bridge before the next action runs (`EngineDivActionHandler.flushInputs`).
  Re-applying every key reset each untouched field, which is why a typed client name vanished when
  a payment pill was tapped; `FormInputPreservationTest` pins both halves (a background push must
  not clear the field, a tap must send the typed value). `currentVariables()` reads the live
  controller first, so an `@{…}` inside a `div-action://set_variable` URL sees the edit.
- **Card switches must not expose the canvas.** `DivKitRenderer.setDocument`/`setCardJson` take an
  `onReady` that fires after the next layout; `DivView`/`NestedDivDocument` render inside
  `AndroidView(factory = …)` so the first frame already has the document. `SduiNavBlock` and
  `WorkspaceCardHost` keep the outgoing page/card mounted (`View.INVISIBLE` for the incoming one,
  which still lays out) and flip only when `onReady` fires.
- **A `json_list` row variable is declared per row *index*, so its type must not move.**
  `jsonListDocument` declares `<data_var>_<i>_<field>`, and `DivKitRenderer.adoptVariables`
  updates an already-declared name in place. `applyVariableUpdate` used to route every cross-type
  update through `Variable.set(String)`, and an integer variable refuses a decimal string
  (`Failed to convert value to Long: 5.0`); the throw was swallowed, so the row kept the previous
  document's value at that index. A seeded `item_count` (Int) and a computed `sum(quantity)`
  (Double) are exactly that pair: `#RCP-10` read "2 items" under the M-Pesa chip - the unfiltered
  ledger's row 2 - while the record held 5. Updates now convert into the declared type by value,
  `SchemaOps.recompute` keeps a whole roll-up integral, and
  `JsonListRenderTest.aFilteredListDoesNotKeepTheUnfilteredDocumentsCells` plus
  `DivKitVariableBridgeTest.integerVariableAcceptsADoublePushedIntoIt` pin both halves.
- **`json_list` keys on its own variable.** `JsonListBlock` memoises rows on
  `resolveVariable(variables, data_var)` and the document on `(rows, row_card, item_spacing)`;
  keying on the whole variable map rebuilt every row (new `org.json.JSONObject` each time) on any
  status/total push, which is why taps inside a list needed a second click. Only the root
  renderer registers `CardVariableSink`; a nested page shares its card's controller.
- `DivCustom` ignores node-level `action`/`actions`; `DivDocument.mirrorCustomActions` copies
  them into `custom_props` (a dispatch shim, not a visual rewrite), and blocks read them with
  `actionListOf` (a lone action object, the kit's `{actions: […]}` wrapper, or a bare array).
- Robolectric cannot click a Compose-rendered custom button, so `DemoCardRenderTest` asserts the
  payload the card carries plus the DivKit-side variable resolution.
- **A modal panel hugs a short form and fills the scrim around a list.** A card's modal is a
  full-screen scrim with one centred panel, and the panel is the only thing that scrolls.
  `scrollPanel()` in `workspaces/core/kit/div.ts` emits one of two shapes:

  - a statically authored form wraps (`wrap_content` panel + `wrap_content` gallery), so the panel
    hugs its fields and the scrim's padding is the air above and below it;
  - a panel that holds a `json_list` — or one whose author passes `fill: true` — emits
    `match_parent` on the panel and on its gallery, so it stops at the scrim's padding and the
    gallery scrolls inside it.

  `scrollPanel()` picks the second shape by itself when the body holds a list, because a list's
  row count is data and its height is not knowable at author time. **DivKit does not clamp a
  `wrap_content` child to its parent's height** — a wrapping gallery reports its whole content —
  so a wrapping panel around a list is laid out taller than the screen, centred on a scrim taller
  than the screen, and clipped at both ends. That is how the kinyozi "New Walk-in" sheet shipped
  (17 items with two six-row pickers). `tests/workspaces.test.ts` fails on a `wrap_content` panel
  that holds a `json_list` and on a panel/gallery pair that is half-wrapped, and
  `ModalPanelSizingTest` pins both shapes on a real `Div2View` (short form wraps, filled panel
  stays inside the scrim and scrolls). DivKit has no `max_height`, so a tall form with no list
  must ask for `fill: true` — the alternative is clipping.

  Author-side rules that follow:

  - never put a modal inside a page/scroll body; the scrim belongs at the card root (the root
    `overlap` container), beside the page it dims, so its `match_parent` resolves to the viewport;
  - a panel with a picker list (services, barbers, members, catalog rows) is automatically bounded
    — do not wrap a long form in a bare `container` + gallery to "save space";
  - the browser preview mirrors both shapes (`applyDimension` maps `match_parent` to `100%`,
    clamps a `wrap_content` height with `100cqh` against the card viewport — a percentage max
    inside a `match_parent` overlay resolves to `none`, so the panel ran off the screen — and a
    vertical gallery keeps `min-height: 0` + `overflow-y: auto`); the iOS host draws galleries as
    a plain stack with no scroller, so a filled panel still clips there rather than scrolling.
  - **a gallery never squeezes its rows.** Its children are `flex: 0 0 auto`
    (`[data-gallery] > *` in `apps/dev-server/client/src/styles.css`); with the default
    `flex-shrink: 1` the kinyozi walk-in panel fitted itself by crushing its header to zero height
    and overlapping the service rows, so it opened on CLIENT NAME with `Add to Queue` unreachable
    while the device showed the header and scrolled.

### A workspace is its own app

A card owns its screen. The engine edits the **envelope** only — `DivDocument` fills in
`log_id`/`states` and nothing else. Colours, spacing, node types and layout go to `Div2View`
untouched, so a card renders here exactly as it does in the DivKit playground:

- **No theme adaptation.** The renderer does not re-tint cards for the terminal's light/dark
  setting. `engine/ui/WorkspaceTheme.kt` supplies the palette `DivCustom` blocks read
  (`EngineScreen` wraps the card in it), so blocks stay stable whatever the shell theme is.
  Do not add `adapt*ColorForTheme`-style passes back — a light-mode rewrite of a dark-authored
  card is exactly the drift that makes the device and the preview disagree.
- **No node-shorthand rewriting.** `background_color`, `corner_radius`, `item_spacing`,
  `weight`, `size`/`preview_height` and `type: "button"` are authoring shorthands. They are
  expanded at **bundle build time** by `apps/dev-server/scripts/lib/divkit-normalize.ts`, so
  the shipped JSON is DivKit 33. A card that reaches the device with one of them is a generator
  bug: fix the kit/bundle, not the renderer.
- **The host adds one overlay: the standout pill.** `PosTerminalTab` renders the card
  full-viewport (`isFullViewportCard` reads only the root `match_parent`, never a card type) and
  the pill floats above it. No breadcrumb, footer or other host chrome.
- `sdui_nav` is UI-dumb: it renders a tab bar only for the pages the card declares as tabs. A
  pushed page the card did not declare renders with no footer, and the block never injects a
  back/nav bar of its own.
- `sdui_nav` keeps every visited page mounted (`engine/ui/NavPageStack.kt`) and mounts a
  first-visit page *behind* the visible one until it reports its first layout, so a tab switch
  never exposes the canvas. A page that is already mounted is revealed at once — the ready
  callback only fires on a first render, and waiting for it again left a visited tab
  unreachable (`SduiNavTabsTest`).
- The tab bar's chrome is card data: `background_color`, `tab_active_color`,
  `tab_inactive_color`, `tab_indicator_color`, `tab_bar_elevation` and `tab_label_size` in
  `custom_props` (typed as `NavStyle` on the `nav()` kit builder). With none set the bar takes
  the page's own surface plus a palette that contrasts with it.
- Device back inside a workspace is a stack walk, never an exit on one press: popups → card
  stack → back to the start tab → `DoubleBackExit` asks for a second press before
  `activity.finish()`. Back never calls `returnToLauncher`.

`apps/dev-server/scripts/build-workspaces.ts` writes the dev-server bundles
(`client/public/workspaces/<slug>/`) only; Gradle's `syncDemoWorkspaces` derives the APK's
`demo/<id>/` resources from them, so edit the workspace sources and run
`pnpm workspaces:build`, never either copy.


## Query engine (ApexQuery v1 + v2)

`local-db://op/db.query` answers two document shapes. v1 is the flat sibling object
(`collection`, `select[]`, `filter[]`, `sort`, `limit`, `offset`) compiled by
`engine/db/query/QueryEngine.kt`. v2 adds `params`, `queries`, `expand`,
`groupBy`/`aggregate`/`having`, `window`, set operations, `@recursive`, `@values`, `@ref`,
`@query`, `@case`, `@cast`, `@now`/`@interval` and one `$fn` grammar; it is detected by
presence and compiled to a single statement by `engine/db/query/V2Compiler.kt`. v1 is never
migrated.

- **One document, two runtimes.** The handset compiles it to SQL; the dev-server preview
  interprets the same JSON (`packages/pos-ui/src/android-runtime/v2Query.ts`, wired in
  `client/src/workspace/localDb.ts`). Never add query semantics to only one of them.
- **The physical model is `records` + `_relations`.** A collection is
  `records WHERE collection_id = ?`; a ref is the target id in `records.data[<name>]`; a
  `many` is an id array there. `expand` joins on that value. `many` is not a reverse FK edge.
- **Schema is required in v2** for `expand` / `groupBy` / `window` / `@recursive` /
  `$in @ref`; a v2 document against a collection without one is a compile error rather than a
  `data->>'…'` guess. v1 still runs without a schema.
- **`$nin` against `@ref` is `NOT EXISTS`**, never `NOT IN` (a NULL in the set would drop
  every row). `window` cannot share a statement with `GROUP BY`, so a window over a raw
  collection is refused.
- **A `select` entry may name the query's own aggregate.** `select: {"total_spent": {"$fn":
  {"name": "coalesce", "args": ["total_spent", 0]}}}` refers to the `SUM` the same query
  declares in `aggregate`, and a compiler that treats the name as a record field emits
  `json_extract(data,'$.total_spent')` — NULL — beside a second column of the same name, so
  the outer query reads 0 while the rows are right there. Both compilers resolve an aggregate
  alias in a select expression and never emit the alias twice
  (`QueryV2Tests.testGroupedSelectThatNamesItsAggregate`).
- **`@apex/query`** (`packages/query`) builds both documents: `defineCollection`/`field` emits
  the collection JSON (engine types only: `string`, `number`, `boolean`, `date`, `select`,
  `json` — `enum` → `select`, `array` → `json`), and `query()` emits the v2 document with
  typed accessors. It emits no SQL on purpose; `explain()` lists the stages.
- Reference: [`docs/tools/local-db/`](docs/tools/local-db/README.md). Tests:
  `ApexQueryV2Test`, `FilterNodeOperatorsTest`, `apps/dev-server/tests/query/*.test.ts`,
  `packages/query/tests/types.test.ts`.

## Storage engine (SQLite, schema v6)

`engine/db/WorkspaceDatabase.kt` (Android) and `Sources/Engine/DB/WorkspaceDatabase.swift`
(iOS) own the per-workspace SQLite schema. Both are mirrored; keep them in step. The v6
contract is in `packages/contract/docs/schema.md`. Key invariants:

- **`records.id` is `TEXT`** so callers may supply identifiers (`"customer_abc"`, `"42"`).
  A missing `id` is drawn from the `_record_id_sequence` AUTOINCREMENT table. `OpResult.RowId`
  and `Record.id` are therefore `String`.
- **Uniqueness is enforced by schema-generated expression indexes**, not a shadow table. For
  each collection the engine derives `idx_u_<colId>_<field>` (UNIQUE) per `unique` field,
  `idx_c_<colId>_<n>` (UNIQUE) per `composite_unique` list and `idx_n_<colId>_<field>` per
  `sql_indexed` field, each `(collection_id, json_extract(data, '$.<field>'))` **and partial to
  its collection** (`... WHERE collection_id = <colId>`). Without the predicate the index spans
  every row in `records`, so a `unique` sku on `inventory` rejected the same sku on two
  `order_lines` — one table, many collections. `_applied_indexes` records the live set and
  `ensureIndexes` reconciles it (create/drop/recreate) on schema import, refusing a UNIQUE index
  when duplicates already exist. The ledger stores the field set but not the predicate, so the
  reconcile also reads each index's live `sqlite_master.sql` and rebuilds an index whose
  predicate is missing (the v5 layout).
- **`_relations`** holds only the edges that need storage: `cascade_on_target_delete`,
  `relation_type = many`, or `has_properties`. Endpoints are text ids with `ON DELETE CASCADE`
  FKs, so deleting either endpoint removes the edge. A plain single reference lives in
  `records.data` only. Application cascade walks cascade-marked origins in the engine (the FK
  cascade removes the edge rows first); a visited-set guards cycles.
- **The tenant database runs on bundled SQLite** (`androidx.sqlite:sqlite-bundled`, wired in
  `engine/sqlite/DirectSqliteDriver.kt`). JSON1 is a compile flag of the platform library and
  Android below API 31 usually omits it, so every ApexQuery v2 document would fail there with
  `no such function`. One connection per workspace plus a reentrant lock stands in for the
  platform driver's transaction lock; nested `beginTransaction` levels are savepoints. Unit
  tests resolve `sqlite-bundled-jvm` (host natives) through a dependency substitution in
  `build.gradle.kts`, so the suite exercises the same driver the APK ships.
- `SqlDriver` gained `beginTransaction()`/`setTransactionSuccessful()`/`endTransaction()` (and
  `lastErrorMessage()` on iOS). Enable `PRAGMA foreign_keys = ON` per connection — it is off by
  default and is what makes the cascades fire.

## Workspace notifications tray

A native Compose surface (not a `tools://` capability) that groups notifications by workspace
with per-notification actions. Wired through four files:

1. `engine/notifications/NotificationCenter.kt` — pure-Kotlin model (`WorkspaceNotification`,
   `NotificationGroup`, `NotificationType`) plus the reducer (`group`, `markRead`,
   `markAllRead`, `markWorkspaceRead`, `mute`/`muteWorkspace`/`unmuteWorkspace`, `dismiss`,
   `toggleExpanded`, `add`, `relativeTime`). **No Android/Compose imports**, so it is
   unit-testable on plain JVM.
2. `engine/notifications/NotificationSeed.kt` — Android-free demo seed (`demo(now)`,
   `incoming(workspaceId, now, sequence)`), keyed by the demo tenant ids.
3. `com/example/ui/NotificationTray.kt` — Compose UI. `rememberNotificationTrayActions`
   builds the `NotificationTrayActions` bundle shared by both surfaces;
   `NotificationTrayOverlay` renders `NotificationTrayPanel` (the dropdown) and `NotificationFeed`
   is the grouped/expandable list they both reuse. Both panels are **dumb, state-driven**
   composables driven entirely by injected callbacks (so tests render them without a ViewModel).
   Group glyphs use `engine.icons.nativeIconVector(reference)`.
   `com/example/ui/NotificationsTab.kt` adds the full-page surface: `NotificationsTab` wraps
   `NotificationsTabContent` (also state-driven) with a summary header, per-workspace filter
   chips and the same feed. It is reachable from the launcher bottom nav (`nav_notifications`,
   badged with the global unread count) and from the in-tenant app bar bell / overflow menu,
   where it renders inside the host bottom sheet with `showHeader = false` to avoid a duplicate
   title. The launcher has **no** top-bar bell: `NotificationTrayOverlay` (the dropdown) is only
   used where a bell exists, and the launcher's `scaffold` no longer composes it.
   **Inside a workspace the sheet is scoped to it:** `PosTerminalTab` passes
   `workspaceId = spec.tenantId`, so `scopeNotifications(...)` filters the feed, the header
   counts only that workspace, mark-all-read calls `markWorkspaceNotificationsRead`, and the
   per-workspace chip row is dropped because there is nothing to switch between (the chips stay
   on the Hub tab, where `workspaceId == nil`). iOS does the same through
   `NotificationCenter.scoped` in `NotificationsViewController`.
4. `com/example/enginehost/SduiEngineViewModel.kt` — state (`notifications`,
   `expandedNotificationGroups`, `notificationShowRead`, ...) + actions. All mutations funnel
   through `mutateNotifications { ... }`, so unread counts, group ordering and the top-bar
   badge update in one recomposition. `SduiEngineUiState.unreadFor(tenantId, fallback)` feeds
   the launcher cards' unread badges from the live tray count.

Invariants enforced by `NotificationCenterTest` + `NotificationTrayUiTest`:

- Grouping is newest-group-first / newest-item-first; `unreadCount` counts only unread; a group
  is `isMuted` only when every item is muted.
- Reducers are copy-on-write (input list never mutated); `add` drops items whose workspace is
  muted; `relativeTime` clamps future timestamps to `"now"`.
- Every seeded workspace icon and every `NotificationType.icon` resolves through
  `NativeIconCatalog` — a typo'd icon name fails the build.
- The tray panel renders grouped headers, expansion revealing rows with the right-aligned
  workspace glyph (`notification_row_glyph_<id>`) and View/Mark read/Mute actions.
- `NotificationsTabUiTest` pins the tab: header summary copy, the "All" + per-workspace filter
  chips narrowing the feed, the settings panel, embedded (`showHeader = false`) mode, and the
  empty/loading states. The chip row is a `LazyRow`, so those assertions scroll with
  `performScrollToNode` instead of assuming every chip is composed.
- The tray feed and the tab's chip row are lazy, so a group or chip below the fold is **not in the
  tree**: `assertExists` cannot see it and `NotificationTrayUiTest` scrolls with
  `onNode(hasScrollAction()).performScrollToNode(matcher)` first.

Adding a notification source = feed items through `NotificationCenter.add` into
`setNotifications`, or add a seed in `NotificationSeed`. New notification kinds add a
`NotificationType` whose `icon` names an existing catalog icon. Reference:
`docs/tools/notifications-tray.md`.

## Workspace backup and restore (`.zip` / `.apxbak`)

`engine/workspace/WorkspaceBackupManager.kt` packs a workspace as
`backup.json` + `db/workspace.db` + `files/` + optional `offline_cache/` + optional `update/`.
The database is a `VACUUM INTO` snapshot taken through `WorkspaceManager.vacuumInto`, so a
background card action cannot leave a torn file or a `-wal` sidecar in the archive.

- **Plain vs encrypted.** `plain = true` writes a normal `.zip` (dev only). Otherwise the zip is
  wrapped as `APXB | 1 | salt (16) | nonce (12) | AES-256-GCM(zip)`. A non-blank passphrase
  derives the key with PBKDF2-HMAC-SHA256 (100k iterations); a blank one uses
  `WorkspaceRepository.key()`. `inspect` and `restore` try the supplied passphrase first, then
  the build key, so a device-key backup restores without asking again.
- **Restore is validated before it touches live data.** `unpack` rejects Zip Slip entries and
  caps the uncompressed total at 250 MB; every `sha256s` entry is verified; `PRAGMA quick_check`
  must return `ok`; a `user_version` newer than `WorkspaceDatabase.Schema.version` is rejected;
  and an `update/workspace.bin` must decrypt and pass `WorkspaceAccessPolicy` before it is
  installed. `overwrite` is required when `workspace_<id>.db` already exists.
- **Atomic swap.** `WorkspaceManager.replaceFromBackup` closes the live driver, moves the old
  database/sandbox/offline cache/update to `files/restore_bak/<id>/`, installs the staged copy,
  reopens through `driverFactory.create` (which migrates an older schema), and only then deletes
  the rollback. Any failure restores the rollback and rethrows, so a bad archive never empties a
  workspace. `WorkspaceBackupManager` then rewrites `file://…/files/workspaces/<id>/` strings
  in `records.data` (and the offline cache) to the current `filesDir`, covering a different
  `/data/user/<n>/` profile.
- **Where it lives.** `WorkspaceBackupSheet` is opened from the workspace `⋮` menu and the Files
  tab's backup icon. `com.example.fs.PublicDownloadHost` writes to public
  `Downloads/ApexClient/` through `MediaStore.Downloads` on API 29+, falls back to
  `CreateDocument` on 24–28, and uses `OpenDocument` for restore. Its overlay is mounted once in
  `MainActivity`. `WorkspaceBackupTest` covers round-trip, wrong passphrase, checksum tamper,
  newer/older schema, Zip Slip and absolute-path rewriting.

## Storage accounting (Files tab) and the collapsed pill

Android Settings splits the app into **App** (the installed package) and **Data** (`dataDir`),
so the Files tab reports those same two figures plus a disjoint breakdown between them:

- `engine/fs/AppStorageReport.kt` — `AppStorageReportBuilder.build(dataDir, packageFiles)` is a
  pure `java.io` partition: package, workspace sandboxes, tenant databases (incl.
  `-wal`/`-shm`/`-journal`), other databases, `offline_cache`, other `files/`, `cache/`, other
  data. Buckets never overlap, `totalBytes == packageBytes + dataBytes`, and an unreadable entry
  counts as 0 instead of crashing the tab. `AppStorageReportTest` pins the arithmetic.
- `WorkspaceFileManager.WorkspaceFolder` carries `sandboxBytes` and `databaseBytes`
  (`sizeBytes` is their sum), so the UI can say "media … • db …". `databaseFiles(id)` includes
  the SQLite sidecars, and a tenant database whose sandbox folder is gone is still listed as
  `<id> (database only)` rather than disappearing from the total.
- `engine/fs/TempImageStore.kt` bounds the vision-tool source images under
  `cacheDir/image_source/` (keeps the newest 4 on write, 2 at app start) and prunes the legacy
  `picked_*.jpg` / `captured_*.jpg` written at the cache root by earlier builds.
- Tenants run `PRAGMA journal_mode = MEMORY` (no WAL, no `-wal`/`-shm` sidecars) and
  `PRAGMA temp_store = MEMORY`; the read side is `QueryResultCache` (LRU keyed by compiled SQL +
  params, invalidated on every write op). `WorkspaceManager.reclaim` / `reclaimAll` delete legacy
  sidecars and `VACUUM`, and back the Files tab's **Reclaim storage** action. `-wal`/`-shm`
  remain in the storage report only so an older build's leftovers are still counted.
- The Files tab renders `storage_row_*` / `storage_total` / `storage_breakdown` test tags and a
  `file_manager_reclaim_storage` action; `workspace_folder_split_<id>` shows the media/db split.
- File-manager outcomes travel in `SduiEngineUiState.fileManagerMessage` and surface as the tab's
  own `SnackbarHost` (`clearFileManagerMessage` after it shows). File operations used to write
  `statusBannerMessage`, the launcher-wide line, so the tab displayed "Select a workspace to open
  it" in a dark box unrelated to files.
- This screen has no local colour constants. Everything reads `MaterialTheme.colorScheme`, and
  `Theme.kt` fills the full M3 tonal hierarchy — an unset role falls back to the baseline
  lavender `#E8DEF8` (that was the navigation indicator) and to a `surfaceVariant` within a hair
  of white. `ThemeTokensTest` pins both.

### iOS Hub shell: bottom bar, workspace menu, About

The iOS host mirrors the Android launcher's chrome. `App/HubTabBarController.swift` is the root
window controller: **Hub** (`LauncherViewController`, unchanged identifiers), **Files**
(`FilesViewController`) and **Notifications** (`NotificationsViewController`, badged with
`Engine.NotificationCenter.unreadCount`). Each tab owns its own `UINavigationController`, so a
workspace, a folder and the feed push independently.

- The Hub wordmark is a `UIButton` (`launcher_about_button`) that presents `AboutViewController`,
  the same rows as the Android `AboutSheet`: version, architecture, package, then the six links
  from `Engine.AboutLinks` (`AboutLinksTests` pins the URLs the Android `AboutSheetUiTest` pins).
- **The pill opens the app bar, and the bar's overflow opens the menu.** The collapsed pill
  (`workspace_pill`, 56x20 at 65 % inside a 44 pt target) used to carry the menu itself, so the
  only chrome a card had was a menu. It now expands `App/WorkspaceAppBar.swift`, Android's
  `workspace_expanded_appbar` item for item: `appbar_exit_hub_button` (Back + "Hub"),
  `appbar_workspace_title` over `appbar_workspace_origin` ("⚡ Built-in Demo • v…" — the
  entry's `origin` and `versionLabel`), then `appbar_qr_button`,
  `appbar_notifications_button` (with `appbar_unread_dot`, shown when the workspace's scoped
  unread count is non-zero) and `appbar_more_menu_button`. The bar overlays the card (top of the
  screen to 56 pt below the safe area), so opening it never reflows the card, and a tap on the
  card closes it — the same rule as Android ("stays open unless the workspace screen or Exit is
  touched"). `appbar_more_menu_button` carries `WorkspaceMenu.make(devChannel:)`: Workspace
  Settings, Update workspace, Reset Workspace (behind a confirmation alert), Backup & restore,
  Share workspace, Workspace Files, Notifications, About & Support, Return to Hub, and Developer
  diagnostics only when `AppEnvironment.shared.isDevChannel` (`ApexChannel == dev`).
- **Every menu destination is one modal, never a push under the hidden bar.** The workspace
  controller hides its navigation bar (the card owns the viewport), so `Files` and
  `Notifications` pushed onto that stack rendered with no title and no way back — the blank
  screens the menu appeared to open. Settings, Backup & restore, Share workspace, About,
  Notifications and Files all present in a `UINavigationController` with their own close
  affordance (`showsClose:` on the two table browsers), and Developer diagnostics is an alert
  (`developer_diagnostics_sheet`) anchored on the overflow button for iPad. `workspace_chrome.json`
  waits for each screen's own identifier and asserts its content, so a blank destination fails CI.
- **The bar's QR button is the app's one camera path.** It awaits
  `NativeToolsSuite.liveScanSink` (the sink `tools://scan` and the launcher's scan button use),
  classifies the text with the engine's `WorkspaceQrResolver`, and installs a bundle link through
  `WorkspaceInstaller.download` before returning to the Hub; a workspace key is copied, a
  desktop pairing code or a peer-share code explains which entry point handles it, and anything
  else is copied verbatim. It never fabricates an install.
- **Workspace Settings is the alerts switch.** `WorkspaceToolStore.toggles` lists the one row the
  screen shows; it persists `WorkspaceToolPermissions` per workspace in `UserDefaults`,
  `AppEnvironment.reload()` applies them with `WorkspaceEntry.withTools`, and saving rebuilds the
  session so the router's capability set is the one the switch shows. `WorkspaceToolPermissions`
  itself still carries the eight fields in `Sources/Engine` (the bundle's `tools` block feeds
  them); only `backgroundAlertsPush` has a control on either platform.
- **The workspace menu's Notifications is scoped to that workspace.** `NotificationsViewController`
  takes `workspaceId`/`workspaceTitle` and filters through `Engine.NotificationCenter.scoped`
  (nil = the Hub tab's whole feed), titles itself "<workspace> notifications", marks only that
  workspace read and shows an empty state — the same rule as Android's in-tenant
  `NotificationsTab(workspaceId = spec.tenantId)`.
- **The share sheet's key tab shows the public key, never the bundle key.**
  `WorkspaceShareViewController` takes `WorkspaceEntry.workspaceKey` (the derived `wskey_…` a QR
  and the gateway agree on). `AppEnvironment.bundleKey` is the `APXW` encryption key — a secret —
  and is only ever handed to `WorkspaceCipher`/`WorkspaceRepository.prod`, never rendered,
  copied or encoded into a QR.
- **Update workspace is real on both channels.** `WorkspaceRepository.endpoint`/`slug`/`download`
  fetch `<base>/<slug>/workspace.bin`, else `index.json`; a sealed `APXW` goes through
  `WorkspaceUpdate.store` (licence-checked), a plaintext document is written as the update
  folder's `index.json` and decoded by `WorkspaceUpdate.updatedBundle`. `ApexGatewayUrl`
  (`APEX_GATEWAY_URL` in `project.yml`) is the default base.
- Not implemented on iOS, and deliberately absent rather than faked: peer share over Wi-Fi
  (`PeerShareEngine` is Android/Ktor). Backup & restore *is* implemented
  (`App/WorkspaceBackupFlow.swift` over the engine's `WorkspaceBackupManager`, `.apxbak` or a
  dev-only plain `.zip`, share sheet for the file, `UIDocumentPicker` to restore).
- `tools/ios_ui_debug/scenarios/hub_about.json` drives the shell (About sheet, both tabs, pill →
  bar) and `workspace_chrome.json` walks the bar and every overflow destination. Nothing runs them
  on a schedule any more: `python3 -m tools.ios_ui_debug run <scenario> --app …` is a local command
  for a machine that already has a simulator booted.

### About sheet, Hub naming and the dev-only diagnostics entry

`ui/AboutSheet.kt` is one document with two entry points: the `ApexClient` wordmark in the Hub
top bar (`launcher_about_button`) and `⋮ → About` in the workspace app bar. It reports the
version (`BuildConfig.VERSION_NAME` + code), the **architecture the installed APK carries** and
the package, then six outbound links (Discord, the two WhatsApp destinations, the Facebook page,
the Facebook group, the website) that open with `ACTION_VIEW`. `ABOUT_LINKS` is the one list both
entry points read, and `AboutLinksTests` (iOS) pins the same URLs `AboutSheetUiTest` asserts.

- `engine/app/AppInfo.architecture` resolves the ABI from evidence, in order: the extracted
  `nativeLibraryDir` leaf (`…/lib/arm64`), then a `config.<abi>` split, then
  `Build.SUPPORTED_ABIS`. The device's preferred ABI is not the answer — a 64-bit phone runs a
  32-bit split — and `AppInfoTest` pins the mapping.
- The sheet takes `maxHeightFraction`, because the workspace host already spends part of
  `rememberMaxSheetHeight()` on its own title bar.
- The launcher's bottom-nav tab reads **Hub** (the test tag stays `nav_tenants_hub`), the
  workspace menu's cache action reads **Reset Workspace**, and `⋮ → Developer diagnostics` is
  rendered only when `WorkspaceRepository.isDev()`.
- `TEXT_EXTENSIONS` in `engine/fs/WorkspaceFileSystem.kt` (and its Swift mirror) carries both
  `md` and `markdown`, so a `.markdown` file previews in the Files tab.

### Launcher shell

`com/example/MainActivity.kt` owns the launcher chrome; `ui/TenantLauncherScreen.kt` owns the grid.

- The launcher top bar is `Grid/List + QR + (dev) packages + Settings` under a `HorizontalDivider`.
  Notifications are the bottom-nav tab (`nav_notifications`), so the bar carries no bell of its
  own — the duplicate squeezed the title to "Select a workspace…".
- Grid cards are `heightIn(min = 168.dp)` with `Arrangement.SpaceBetween`, not an aspect ratio:
  at a large font scale the card grows instead of crushing `ToolsStatusPill`. The top row is a
  44 dp accent badge (`workspaceIcon(spec)` — one glyph per workspace family) plus either the
  unread badge or the cached-schema version pill; the title has `maxLines = 2` and no `minLines`.
  `TenantLauncherCardUiTest` pins the pill, badge and tap target.
- The search placeholder is a single-line `Text` with `softWrap = false`; a wrapping placeholder
  grew the field to two rows.
- Every `ModalBottomSheet` takes `BottomSheetDefaults.windowInsets` and caps its body with
  `rememberMaxSheetHeight()`; the inset handling is described under *Peer workspace share*.
- **Launcher state lives in `TenantUsageStore`** (SharedPreferences), not in the ViewModel:
  visit counts, `lastOpenedTenantId`, the Grid/List choice (`isGridView()` / `setGridView()`) and
  the **disconnected ids** (`disconnectedIds()` / `markDisconnected()` / `clearDisconnected()`).
  `SduiEngineUiState.isGridView` is seeded from the store, and `disconnectWorkspace` marks the id
  so `initialWorkspaces` and `reloadWorkspacePackages` filter it out — otherwise a disconnected
  packaged workspace respawned on the next launch, import, share or gateway update. Only an
  explicit install (`clearDisconnected` at the install/receive paths) brings it back, and the
  launcher renders its empty state when the last workspace is disconnected.

The collapsed workspace pill is `WorkspaceStandoutPill` in `PosTerminalTab.kt`: the visible bar
is 56x20 dp rendered at 65% opacity (fill, border and handle), and `clickable` sits *outside*
`minimumInteractiveComponentSize()` so the whole 48 dp target opens the app bar.
`WorkspaceStandoutPillTest` asserts the target size, the click callback and the accessible label.

## Web dashboard (`apps/web`), Desktop POS (`apps/desktop`) & DivKit dev server (`apps/dev-server`)

Three independent pnpm-workspace apps consume the same `packages/pos-ui` and `packages/contract`
modules. None renders another's UI. `apps/android` and `apps/ios` are untouched.

- `packages/pos-ui` — shared DivKit render layer: `DivKitView` (wraps `@divkitframework/react`),
  `dispatchTool` (resolves capability ids/aliases from `packages/contract/tools.json`), the
  `ToolBridge`/`ToolResult` interface both apps implement, `EngineStateBridge`, and the
  `sdui_chart` / `sdui_signature` / `sdui_numpad` custom blocks. Exports the `DivJson` type so
  apps never import `@divkitframework/divkit` directly (pnpm isolation would break resolution).
- `apps/web` — Nitro (h3) cloud dashboard. `server/api/**` holds `/api/schema/[tenantId]`,
  `/api/schema/publish`, `/api/sync`; `src/` is the Vite+React SPA. `ToolBridge` is a no-op
  (the dashboard is read-only). Nitro serves the SPA via `publicAssets: [{ dir: '../dist' }]`
  — the path is relative to `srcDir` (`server/`), so the `../` is required.
- `apps/desktop` — Tauri v2 POS. Frontend `src/` uses `TauriToolBridge` (`invoke('tool_invoke')`).
  Rust engine in `src-tauri/`: `commands::tool_invoke` → `tools::dispatch` → one module per
  capability family. `tools::route` maps every canonical id **and alias** to a handler; the
  `every_contract_capability_routes`, `aliases_resolve_to_canonical_handler` and
  `desktop_mirrors_full_mobile_tool_inventory` tests fail the build if a contract capability is
  unrouted or a permission gate is not granted.
  Tauri v2 is deny-by-default: a capability's plugin must be listed in
  `capabilities/default.json` or the call is blocked before it reaches Rust.
- **Desktop tool parity.** The desktop engine is the same terminal as `apps/android` /
  `apps/ios` — it mirrors the **full** mobile tool inventory, one module per family:
  `haptics`, `beeper`, `audio` (shared tone synthesizer), `scanner`, `camera`, `vision`
  (`embed_image` / `identify_product` / `image_manipulation`),
  `security` (`biometrics`), `crypto` (SHA-2/SHA-3 digests, HMAC, HKDF, PBKDF2, AES-GCM,
  ed25519 sign/verify, X25519 ECDH, UUID v4), `vectorize`, `session` (`push` /
  `offline_cache` / `realtime`), `net` (`reqwest` HTTP + in-memory LAN hub registry), `print`
  (ESC/POS), `code_generate` and `support` (shared helpers). Device-model inference, camera
  frames, Bluetooth sockets and the hub server socket are platform concerns; the desktop
  modules reproduce the same **observable result shapes** so DivKit cards render identically.
  When adding a capability, mirror the mobile change in the matching Rust module and add the
  canonical id + aliases to `tools::route`.
- `apps/dev-server` — `@apex/dev-server`, the **workspace** authoring server and gallery. Nitro
  (h3) serves the bundles under `workspaces/**` (`/api/workspaces`, `/api/workspaces/<slug>`,
  `…/index.json`, `…/workspace.bin`, `…/share`) plus the server-mode tool routes (`/api/tools`,
  `/api/tools/invoke`); the Vite SPA in `client/` draws those cards in a device frame with a
  variables inspector and event log. There is **one** renderer — the Compose-semantics port in
  `packages/pos-ui/src/android-runtime` — deliberately no DivKit-native schema renderer, so the
  preview cannot disagree with the handset. The schema playground this app was imported from (a
  standalone Bun project serving `/api/schemas`, `server/utils/schemas/`, `client/src/divkit/`,
  `scripts/build-schemas.*` and `legacy/`) is **gone**: a card exists only as part of a workspace
  bundle. Every script is TypeScript run by Node's type stripping (Node >= 22.18), so imports
  carry explicit `.ts` extensions and `packages/query` avoids `enum`/`namespace`/parameter
  properties. `pnpm -C apps/dev-server run typecheck` (`tsc --noEmit`) is the check.

Commands (root `package.json`):

```bash
pnpm install                 # pnpm workspace (apps/web, apps/desktop, apps/dev-server, packages/*)
pnpm test:web                # vitest: contract fixtures, server libs, shared pos-ui
pnpm build:web               # vite build + nitro build
pnpm dev:dev-server          # Nitro dev server on :3000 (PORT overrides) + live workspace API
pnpm build:dev-server        # workspaces + vite build + nitro build (.output/)
pnpm test:desktop            # cargo test (capability-routing guard)
pnpm apexkit:fetch           # prebuilt ApexKit binary -> artifacts/apexkit/apexkit
pnpm apexkit:dev             # ApexKit :8090 + workspace gateway :3100
pnpm test:gateway            # vitest for apps/gateway
pnpm check:desktop           # cargo check
```

### Dependency / plugin notes (web + desktop)

- There is no repo-owned DivKit JSON schema. Cards are DivKit documents; our blocks are
  `DivCustom` (`packages/contract/custom-blocks.json`). `apps/web` validates the envelope only.
- Tauri plugins are deny-by-default. `tauri-plugin-haptics` and `tauri-plugin-camera` ship
  **no** `permissions/default.toml`, so capabilities must list each `allow-*` id explicitly
  (e.g. `haptics:allow-vibrate`). `clipboard-manager` grants nothing by default.
- `tauri-plugin-barcode-scanner` and `tauri-plugin-camera` are `#![cfg(mobile)]`; the desktop
  build declares them under `[target.'cfg(mobile)'.dependencies]` only.
- `tauri-plugin-camera` v2 does **not** exist on crates.io — the only published crate is a
  third-party `0.1.x` that is Android-only. Do not attempt a v2 bump.
- Nitro/Nitro-pack outputs (`.output`, `.nitro`), `apps/desktop/dist`, and
  `apps/desktop/src-tauri/{target,gen}` are gitignored.

## Tool conformance cases (`apps/dev-server/tests/tools`)

Every `tools://` capability has a declarative case list that three consumers share:

- `apps/dev-server/tests/tools/definitions.ts` — the contract table (operations incl. aliases,
  `outputMapping` mirroring `NativeToolsSuite.ToolSchema`, options, results, statuses, cases).
- `apps/dev-server/tests/tools/expectations.ts` — one `{ success, status, data/outputs
  matchers }` per case, keyed `<slug>/<case>`, plus `STEP_EXPECTATIONS` for intermediate steps.
- `apps/dev-server/tests/cardkit.ts` — turns each case into one button on the module's card.

`apps/dev-server/scripts/build-tool-cases.ts` writes `apps/android/src/test/resources/toolcases/*.json`
(consumed by `ToolConformanceTest`) and the playground's tool cards (`pnpm toolcases:build`,
`pnpm toolcases:check` for drift). `apps/dev-server/tests/toolcases.test.ts` guards the table
itself. `ToolConformanceTest` has four tests: `everyCaseHolds` (drives `NativeToolsSuite`),
`coversEveryOperation`, `mirrorsTheKotlinRegistry` (output mapping + operation drift),
`cardActionsAreCovered`.

Rules that bite:

- Array/object arguments belong at the **payload root**; only flat strings may go in
  `options` (that is what `EngineRouter` builds from a card). `NativeToolsSuite` copies
  payload scalars into the tool args, so `chunks`/`paths`/`keys` must not be nested in
  `options`.
- `$prev.field` binds from the previous step, `$prev[2].field` from an earlier step; both
  resolve through `data`, then `outputs`, then the record root.
- A tool that returns no `status` cannot bind `status` on its card. `clipboard` and
  `biometrics` gained one (`EMPTY`/`SUCCESS`, `AUTHORIZED`) rather than special-casing the
  card test.
- `ToolResult.Unsupported`/`Failed` cards still need their `outputs` mapped, or the card
  readout keeps a stale seed value.

See `docs/tool-cases/README.md`.

## CI: when to trigger and when to wait

Do not spend CI minutes re-proving a change that cannot affect the job.

- **Gateway-only work** (`apps/gateway/**`, `docs/deployment/gateway.md`, gateway docs) is covered
  by the `gateway-v1` / `gateway-v2` jobs. Run them, then merge — do not wait on the Android APK or
  iOS vision-agent jobs, and do not re-run a suite that already passed for the same head commit.
- **Trigger the heavy jobs when the change touches `apps/android`, `apps/ios`, `packages/pos-ui` or
  a shared contract fixture**, or when the user asks for a run. Those are the changes that can
  actually break the terminal.
- "Merge it" means the checks for that change already passed: merge, don't re-trigger.
- **Nothing heavy runs on a push.** `build-release.yml` and `web-desktop.yml` build on a `v*` tag
  (or a dispatch), the live-device workflows are dispatch only, and `android-ui-debug.yml` /
  `ios-ui-debug.yml` lost their `push`/`pull_request` triggers: a vision-agent run is a billed
  macOS or emulator job, so it is started deliberately. What a push gets is the Linux suites —
  `swift test`, the Android unit tests and the workspace-bundle audit.

## Live device machines (`android-live-device.yml`, `ios-live-device.yml`)

A resource-limited workstation cannot run an emulator/simulator and the preview server, so the
devices run **in Actions** and this machine only proxies what the runs publish.

- `python3 -m tools.ui_parity.preview --remote [--remote-ref <branch>] --host 0.0.0.0 --port 12000`
  serves both panes: `/live/android` and `/live/ios` (or `--platform ios|android` for the single
  pane the workflows themselves run). The proxied device page keeps its own relative URLs, so the
  tunnel URL is written once per action (`remote.py`'s ``rewrite``) and the shot is revalidated by
  content hash.
- **Restart / Stop are `gh`**: `POST /api/remote/<side>/restart` dispatches that workflow,
  `POST /api/remote/<side>/stop` cancels it, `GET /api/remote/status` reads the session. A restart
  mints a new run; `--remote-ref` is what makes the run build **the branch under work** instead of
  the default branch (a server started without it silently shows `main`'s APK).
- **A quick tunnel's hostname is not a promise.** After a morning of restarts cloudflared printed
  URLs whose DNS record never existed (`NXDOMAIN` from 1.1.1.1) while the job reported "live".
  Both workflows therefore prefer a **named tunnel** when `LIVE_TUNNEL_TOKEN` (secret) and
  `LIVE_TUNNEL_URL_ANDROID` / `LIVE_TUNNEL_URL_IOS` (repo variables) are set: the dashboard maps
  the hostname to `http://localhost:12000`, the URL is fixed, and it survives a restart. The quick
  tunnel stays the fallback.
- **A dead pane ends the session.** The keep-alive checks adb/portal, the local preview server and
  then the *public* URL; three consecutive misses exit 1 so the artifact uploads and Restart gets a
  fresh hostname. A check guarded by `if [ -z "$reason" ]` *after* the branch that clears
  `$reason` can never run - that is how a dead tunnel once stayed "live" for twenty minutes.
- `live_minutes` (45 Android, 20 iOS) is the budget; both jobs cancel their predecessor through
  `concurrency`, so Restart never queues behind a stale run.

## Testing conventions

- **Drive the device from the browser, not from a guess.** `tools/ui_parity/preview.py`
  serves `/live`: the current screen scaled to the page, with Click (tap at that point) and
  Scroll (drag) armed on it, plus Back/Refresh/type. Each action posts device-space
  coordinates to `POST /api/live/<action>`, `tools/ui_parity/live.py` fires it over adb and
  captures the screen the action left behind, so the frame on the page is the frame on the
  device. `POST /api/debug/prompt` (the same page) writes `debug/prompt-<nnn>.json` beside the
  step screenshots for verdicts a frame cannot carry. There is no polling: every page loads on
  demand. A `uiautomator` dump can contain several stacked windows, so a "screen did not
  change" verdict from a dump is not evidence — the captured frame is.
- **The same page drives the iOS simulator, over the portal.** `--platform ios --portal-url`
  (or `APEX_IOS_PORTAL_URL`) swaps `LiveDevice` for `PortalDevice`, which speaks the
  `droidrun/ios-portal` contract the iOS debug workflow already uses: `POST /gestures/tap`
  (an NSCoder rect), `/gestures/swipe`, `/gestures/back`, `/inputs/type`,
  `GET /vision/screenshot`, `GET /state`. The trap is units — the screenshot is **pixels**
  (1290 wide on a 3x phone) while the gestures take **points** (430, from `UIScreen.main.bounds`)
  — so the adapter divides by the frame-to-bounds ratio before anything reaches the portal; a
  pixel coordinate taps at three times the intended spot and reads as "the tap missed".
  `.github/workflows/ios-live-device.yml` (dispatch only) builds the dev app, starts the portal,
  serves `/live` and opens a Cloudflare quick tunnel to it, because a hosted macOS runner has no
  inbound network: the public URL from the job summary is what a browser can click.
- **A live emulator on a runner costs four fixed rounds.** `android-live-device.yml` boots the
  guest by hand (the `reactivecircus` action tears it down when its `script` returns), and each of
  these failed silently the first time: `avdmanager` writes the AVD under `ANDROID_SDK_HOME` while
  the emulator searches `ANDROID_AVD_HOME` first, so both must share one value
  (`ANDROID_AVD_HOME: /tmp/avd`, a literal — `runner.*` is not allowed in a job-level `env:`);
  `adb wait-for-device` blocks for its whole window when the emulator died, and `set -e` then
  kills the step before `emulator.log` is printed, so watch the pid instead; the AVD defaults to
  two cores, which ANRs the launcher under swiftshader until the frame is "Pixel Launcher isn't
  responding", so pass `-cores 4 -memory 4096` and verify `mCurrentFocus` names the package before
  serving; and a quick tunnel is now regional (`<name>.z1.trycloudflare.com`), so a one-label
  `https://[a-z0-9-]+\.trycloudflare\.com` regex reads a live tunnel as "no URL yet". Run
  `actionlint` on a workflow before pushing: an invalid file creates a run with no jobs, which
  looks like a mysterious instant failure.
- **Live-device panes need the workflow on the default branch — and must not discover through
  `gh run list --workflow`.** GitHub only dispatches a workflow registered on the default branch,
  so a brand-new `android-live-device.yml` on a feature branch answers `404 … not found on the
  default branch` on Restart; `tools/ui_parity/remote.py` turns that into the instruction instead
  of a raw error. Discovery goes through `gh api repos/<slug>/actions/runs` and filters each
  run's `path`, which finds a branch-only session (`--remote-ref`), where `gh run list
  --workflow <file>` would 404. A run that ended without a tunnel reads as `failed` with its
  conclusion and a link, never as `idle` — "booting … idle" is the shape of a silent failure.
- **Text-only APK debugging.** Use `tools/android_ui_debug` and
  `docs/testing/android-apk-debugging.md`. The harness drives the real APK through
  `adb` + `uiautomator dump`, parses the XML tree, taps bounds centers, polls async
  results, and writes UI/logcat artifacts on failure. Do not rely on screenshots.
  `scenarios/crypto.json` and `scenarios/embedding.json` are the device regression
  flows; `python3 -m tools.android_ui_debug run <scenario> --apk <apk>` exits non-zero
  on failure.
- **Embedding tool naming.** The user-facing capability is `tools://embedding`
  (`EmbeddingTool`, schema `toolId = "embedding"`). The shared contract still names the
  canonical id `vectorize`; `VectorizeTool` is a deprecated subclass that keeps that
  handler and its aliases (`vector`, `embed`, `embed-text`, `embed-image`) resolving.
  Both dispatch to the same `executeEmbedding` implementation. The image path returns a
  1000-d MobileNetV4 `class_logits` descriptor, not a metric-learning embedding; do not
  document it as 512-d or as semantic image search. MediaPipe `tasks-text` 0.10.14 ships
  no x86_64 text JNI, so `TextVectorizer` latches the load failure and falls back to
  `HashedTextEmbedding` (512-d word/trigram hashing). The output `model` names the
  fallback; never hard-code `MediaPipe USE-Lite` in a card or doc.

- Tests live in `apps/android/src/test/java/com/example/ExampleUnitTest.kt` (plain JVM) and
  `ExampleRobolectricTest.kt` (Robolectric, for Android APIs).
- Robolectric provides an `Application` context; `engine.db.currentAndroidContext` is set by
  `ApexPosApplication`. Use `androidx.test.core.app.ApplicationProvider` and
  `org.robolectric.Shadows.shadowOf(application)` for permission grants/denials.
- `ShadowBluetoothAdapter` defaults to **disabled** — call `setEnabled(true)` when testing
  Bluetooth scan paths.
- The test task runs `forkEvery = 1` with a 2 GB worker heap (`build.gradle.kts`). Robolectric
  Compose tests otherwise reuse one worker, leak pending frames between classes, and every later
  `composeRule.setContent` dies with `AppNotIdleException`. With the fork the whole suite runs in
  ~4 min; without it, the same suite took 25 min and failed 36 tests.

### iOS on CI: the live device, not a scenario job

`openhands-ios-debug.yml` is gone. It ran `swift test`, an XcodeGen simulator build and a set of
`tools/ios_ui_debug` scenarios on every `openhands/**` push, and it could only tell you that a
scenario's selector matched — the frames were an artifact nobody looked at during the run. The
simulator is debugged live instead: `.github/workflows/ios-live-device.yml` (dispatch only) builds
the same **dev** channel — plaintext bundles, every tool card wired — and serves it through a
Cloudflare tunnel so a browser drives the real simulator, and the frame on the page is the frame
the device is showing. `tools/ios_ui_debug` stays as a local harness for a machine that already
has a simulator; `swift test` is the automatic half.

- **Order matters:** `apps/ios/Workspaces` is generated and gitignored, so
  `apps/ios/scripts/sync-workspaces.sh` must run **before** `swift test` (the `client-1-pos`
  migration tests read that tree). The script copies the committed dev bundles from
  `apps/dev-server/client/public/workspaces`, which is the single source.
- **Two caches, keyed differently.** SwiftPM checkouts and Homebrew key on `Package.resolved`;
  DerivedData keys on the lockfile plus `github.run_id` with a shared prefix, so each run
  restores the newest DerivedData and builds incrementally. Keying DerivedData on the sources
  makes the cache miss on every push, which defeats a warm run.
- **A dead pane must end the job, not outlive it.** The portal is an XCUITest server: its session
  can end on its own, and it ends when the app under test dies. On 2026-12-29 it answered at
  11:58:46, took `POST /inputs/launch`, and was refusing connections 13 s later — while the job's
  keep-alive loop only printed `::warning::` once a minute for the whole 20-minute window, so a
  cancelled run lost `portal.log` and burned the minutes for nothing. The launch step now
  re-checks `/device/date` 8 s later, and keep-alive is one foreground supervisor (no background
  watchdog writing to an unread file): it restarts the portal, relaunches the app into the new
  clone, verifies that relaunch survived, prints its state every minute, and **exits non-zero
  after three consecutive misses or two failed restarts** so the artifact uploads while it still
  describes the failure. `android-live-device.yml` follows the same rule for an emulator or
  preview server that stops answering. Never "keep the link up" over a link that is already down.
- **Screenshots stream to the Apex Drive while the run is going.**
  `tools/ios_ui_debug/drive.py` (stdlib only) posts each `step_NN.png` as the XCUITest writes it,
  and the last step appends a filmstrip to the job summary, so a human watches images in the
  Actions page instead of downloading an artifact. The contract is ApexKit storage:
  `POST /api/v1/storage/upload` (Bearer, multipart `file`) → `{id, url, filename}`, and
  `GET /api/v1/storage/file/<filename>` serves it **to anyone** with `?thumb=360x&format=webp`
  resizing on the server — permanent URLs, no session to create, nothing that expires. Only the
  upload needs `APEX_DRIVE_TOKEN` (a drive login's token, `apex_token` in the drive's
  `localStorage`); the gallery link is public, so treat a published frame as public.
  `GET /api/v1/auth/me` is the token check (`drive ping`). Published names carry the scenario
  (`smoke-<stamp>--step_02.png`) because every scenario writes `step_01.png` into one flat
  namespace, and a per-run ledger (`SHOTS_LEDGER` in `$RUNNER_TEMP`) keeps the final sweep from
  re-posting what the watcher already streamed. Uploads retry a cold start and then log and give
  up: the side channel never fails the build, and the artifact still has everything.
  `tools/ios_ui_debug/README.md` documents the flags and the subcommands (`drive ping|upload|
  summary`, plus the older session store's `session`/`upload`). The session store is opt-in via
  `screenshot_base`; its Lightning router answers `403 no_access` ("Open its address directly,
  then try again") to a POST without `Origin`, and it hands back `http://` URLs built from the
  request — both cost a debugging round, which is why the drive is the default.
- **A drive that lives in a tenant is addressed through `/tenant/<id>`.** `APEX_DRIVE_URL` is the
  tenant base (`https://<instance>/tenant/apexkit-drive`), not the instance root: a token minted
  for a tenant answers an empty `403` on the root `/api/v1/...` routes, and the same token answers
  `200` one segment deeper — `drive ping` prints the account so the base is proven before a run
  matters. The upload response carries that prefix itself
  (`/tenant/<id>/api/v1/storage/file/<uuid>.png`), so `drive.resolve_url` joins a root-relative
  answer with the **origin**; `${base}${path}` doubles the tenant segment and serves 404s.
- **`tools/ios_ui_debug/scenarios/all_workspaces.json` opens every bundled workspace** (title from
  each `workspace.json`, `scroll_to` first because the launcher grid scrolls, `wait
  id workspace_pill`, `assert_gone "Application crashed"`, a screenshot, then
  `workspace_pill → appbar_more_menu_button → Return to Hub`).
  Run it locally against a booted simulator, or open each workspace by hand on the live page.
- **`tests/test_workspace_bundles.py` is the Linux half of that sweep.** A workspace is data, so
  nothing type-checks it; the test walks all six bundles and fails on a `cards.order` or
  `tool_catalog` entry with no `tools/<file>.json`, a `collections/index.json` entry with no
  schema, a node `type`/`custom_type` outside the vocabulary, an `@{}` call outside DivKit's
  function table, and an `@{}` that reads a scope the bundle never declares (a declaration in
  `card.json` reaches every tool page, because one controller serves them all). Its second test
  plants a ghost catalog entry and asserts the audit reports it, so the check cannot rot into a
  no-op.

### Path prefixes on macOS (the `/var` symlink)

`FileManager.enumerator` resolves `/var` to `/private/var` while the folder handed to it keeps
the link, so `entry.path.hasPrefix(root.path + "/")` fails and every entry collapses to
`lastPathComponent`. Use `URL.relativePath(from:)` (`Sources/Engine/FS/WorkspaceFileSystem.swift`),
which resolves both sides — it is what keeps `files/media/a.jpg` from becoming `files/a.jpg` in a
backup archive, a migration sandbox copy or a data snapshot. Linux CI cannot catch a regression
here (`/tmp` is not a symlink); `WorkspaceFileManagerTests.testAnEntryUnderASymlinkedRootKeepsItsSubdirectory`
does, by walking a real symlink.

### Verifying every platform from Linux

The Android and desktop suites run natively; iOS needs a toolchain that is not preinstalled.

```bash
# Android (needs JDK 21 + the SDK)
cd apps/android && ./gradlew :testDebugUnitTest :assembleDebug
# iOS: install Swift 6.1.2 for Linux, then `swift build` / `swift test` in apps/ios
# Desktop: rustup + Tauri Linux deps (libwebkit2gtk-4.1-dev, libgtk-3-dev, libsoup-3.0-dev)
cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml --lib
```

A fresh sandbox may ship without a JDK or the Android SDK. `apps/android/local.properties`
expects `sdk.dir=$HOME/.apex-toolchain/android-sdk`, so restore both there:

```bash
sudo apt-get update && sudo apt-get install -y --no-install-recommends openjdk-21-jdk-headless
# then unpack commandlinetools into $HOME/.apex-toolchain/android-sdk/cmdline-tools/latest
yes | sdkmanager --sdk_root=$HOME/.apex-toolchain/android-sdk --licenses
sdkmanager --sdk_root=$HOME/.apex-toolchain/android-sdk \
  "platforms;android-36" "build-tools;36.0.0" "platform-tools"
export JAVA_HOME=/usr/lib/jvm/java-21-openjdk-amd64 ANDROID_HOME=$HOME/.apex-toolchain/android-sdk
```

- Running Gradle by hand on a fresh sandbox: `apps/android/build-apks.sh` provisions the
  toolchains into `~/.apex-toolchain`, so export them before `./gradlew` (it is not on `PATH`):

  ```bash
  export JAVA_HOME=$HOME/.apex-toolchain/jdk/current
  export ANDROID_HOME=$HOME/.apex-toolchain/android-sdk
  export PATH=$JAVA_HOME/bin:$PATH
  ```

  The first run also downloads the Gradle 9.3.1 distribution and every dependency, so it takes
  several minutes; later runs are incremental.
- The only expected compiler warnings are Compose `Icons.Filled.*` deprecation notices
  ("Use the AutoMirrored version"). Anything else is new and should be fixed.
- Stateful tools must be registered as one instance. `NativeToolsSuite` owns `netTool` and
  `printTool` and `TerminalApp` registers those exact objects, so a hub started through
  `tools://net/serve` is the one `div-action://…tool=network.transfer@1` reports on.

- The desktop `storage.files@1` sandbox lives under the app-data dir
  (`app_data_dir()/workspaces/<tenantId>`), not the temp dir, so written files survive a
  restart. Tests call the operation helpers directly with a temp root, so they need no
  `AppHandle`.
- `storage.files@1` refuses to return a text body for non-UTF-8 or NUL-containing bytes on all
  three native platforms; callers must pass `encoding=base64`. Android's
  `ByteArray.toString(Charset)` substitutes U+FFFD instead of failing, so the Android tool
  decodes through a strict `CharsetDecoder`.
- iOS `ToolResult.success` only carries `AnyHashable`, so `files/list` returns `entries_json`
  (a string) where Android and desktop return a structured `entries` array. Keep `listing`,
  `count`, `total_bytes` and `truncated` identical across platforms so cards stay portable.

## Dependency notes

- Ktor 3.3.1 powers `tools://net`. Use the **CIO** engine (pure Kotlin); the OkHttp engine
  would pull OkHttp 5.x and conflict with the project's OkHttp 4.10.0 in `engine/sync/SyncEngine.kt`.
- ZXing `com.google.zxing:core:3.5.3` powers `tools://code-generate`. It is pure JVM with no
  Play Services dependency, so `CodeGeneratorEngine` renders bitmaps and encodes symbols in
  plain JVM unit tests (`Bitmap`/`Color` are Robolectric shadows there).

## APK packaging (ABI splits)

- `splits.abi.include(...)` in `app/build.gradle.kts` only constrains the **per-ABI split
  APKs**. It does not filter the **universal** APK, which packages every ABI found in
  dependencies. `ndk.abiFilters` therefore also restricts the universal APK to the shipped
  ABIs; without it x86 (emulator-only) creeps back in and the universal APK grows ~25 MB.
- Release builds run R8 with `isMinifyEnabled`. Ktor's debugger detector references JVM-only
  `java.lang.management` types, so `proguard-rules.pro` carries matching `-dontwarn` rules;
  without them `minifyReleaseWithR8` fails with "Missing class" errors.
- `-repackageclasses` is enabled, so anything loaded **by name** must have a keep rule. The
  former `org.whispersystems.curve25519.**` providers were the example: `Curve25519` resolved
  `NativeCurve25519Provider` with `Class.forName`, so R8 stripped it and the release APK threw
  `NoClassDefFoundError` while the debug APK worked. When adding a dependency that loads
  classes reflectively, add a keep rule and confirm the class is still in the minified dex
  (`unzip -p app-release.apk classes.dex | strings | grep <name>`).
- Keep rules pulled in for classes that are only *referenced* (not reflectively loaded) can
  break the build: `-keep class com.google.mediapipe.framework.Graph { *; }` dragged in
  `com.google.mediapipe.proto.GraphTemplateProto$CalculatorGraphTemplate`, which is not on the
  classpath, and `minifyReleaseWithR8` failed. MediaPipe/TFLite/CameraX already ship consumer
  ProGuard rules, so they need no project-side keeps.
- **A `-keep` rule does not preserve constructors.** This caused the long-lived "release APK
  crashes instantly on open" bug. Library rules such as Room's
  `-keep class * extends androidx.room.RoomDatabase` keep the *class* but let R8 drop the
  implicit no-arg `<init>`; the class is then instantiated by reflection with
  `getDeclaredConstructor(new Class[0])` and dies with `NoSuchMethodException: <init> []`.
  The startup chain was `WorkManagerInitializer` → `WorkManager.initialize` →
  `WorkDatabase_Impl`. The same shape broke ML Kit's component registrars (silently disabling
  OCR/barcode/text recognition) and `androidx.startup` initializers. Rules that are easy to
  get wrong:

  ```proguard
  -keep class * extends androidx.room.RoomDatabase { *; }
  -keepclassmembers class * extends androidx.room.RoomDatabase { <init>(...); }
  ```

  Always use `{ *; }` or an explicit `<init>(...);` member list. Plain `-keep class X` keeps
  only the class, not members.
- **How to debug a release-only crash properly.** Static reading of `mapping.txt` is not
  enough — R8 vertical class merging makes obfuscated frames ambiguous, and a name that looks
  present can belong to a merged sibling. Reproduce instead: run an x86_64 emulator, install
  the release APK, and read `adb logcat -b crash`. To confirm a specific class kept its
  constructor, parse the APK's dex directly:

  ```bash
  python3 -c "
  import zipfile, logging; logging.disable(logging.CRITICAL)
  from androguard.core.dex import DEX
  z = zipfile.ZipFile('app-release.apk')
  for n in z.namelist():
      if n.endswith('.dex'):
          for c in DEX(z.read(n)).get_classes():
              if c.get_name() == 'Landroidx/work/impl/WorkDatabase_Impl;':
                  print([m.get_descriptor() for m in c.get_methods() if m.get_name() == '<init>'])
  "
  ```

  An empty list means the constructor was stripped. Absence of a `<init>` in
  `mapping.txt` is the same signal. There is no `/dev/kvm` in this environment, so the
  emulator must run with `-accel off` (`ANDROID_I_WANT_MY_TCG=yes`); the android-30 image's
  `system_server` crashes, android-28 boots.

- Verifying native-tool demos headlessly: swipe to scroll (tapping buttons never scrolls), then
  `uiautomator dump`. Async tools such as ML Kit OCR finish tens of seconds after the tap that
  starts them, so an immediate dump still shows the seed variable values - re-dump before
  concluding a tool failed. `PipelineManager: OCR process succeeded` in logcat is the real
  signal that recognition ran.

## Demo showcase contract

- `WorkspaceProvisioner.buildDefaultDivKitCardJson` is the built-in showcase and must exercise
  the **full** tool inventory. `ExampleUnitTest.demoCard_surfacesEveryRegisteredNativeTool`
  asserts every `NativeToolsSuite.registeredSchemas` toolId appears as a `tools://<id>/` trigger.
  Adding a tool to the registry without a demo block fails that test.
- `resolveJsonExpressions` coerces only short numeric literals (`isSafeNumericLiteral`).
  A long digit-only identifier is an identifier: parsing it as a `Double` rounds it, so a card
  that displays an id and then acts on it sends a different value.
  `DemoCardRenderTest.longNumericIdentifierReachesTheActionAsText` pins this.

## Workspace tool permissions (`WorkspaceToolPermissions`)

Workspace Settings is one switch, `Background Alerts & Push`. The sheet used to list eight
native-bridge toggles that gated the tools themselves; the operator surface is now the alerts
decision only, and a workspace's tool inventory is whatever its bundle declares.

- `WorkspaceToolPermissions` is a single `backgroundAlertsPush` flag; `toCapabilitiesSet` applies
  it in both directions (alerts on lists `push`, off withdraws it) so a card cannot reach
  `tools://push` on a workspace whose alerts are off.
- `WorkspacePermissionStore` persists that flag per workspace in SharedPreferences. It writes a
  `_saved` marker, so "the operator switched alerts off" is distinguishable from "never saved" —
  without it a fresh install would read as off and the bundle's own default would be lost.
- `WorkspacePermissionGate` maps only the push family (`push`, `alerts`, `network.push`,
  `network.push@1`) to the switch and answers `null` — always allowed — for every other
  capability. A tool the operator cannot switch off must still run: the camera sink, the
  biometric prompt and the OS clipboard are the checks that remain, and a stale entry in this
  table would silently disable a bundle's tool.
- `EngineRouter` gates both `tools://…` and `div-action://terminal.tool.invoke` before the handler
  runs. A denial is not silence: it applies the tool's own `defaultOutputMapping` with
  `status = DENIED`, sets `user.engine_error`, and names the switch.
- `?optional=true` turns a denial into a silent `Handled`, which is what the viewfinder's implicit
  beep uses.
- The store is hydrated at startup, re-read on `reloadWorkspacePackages`, saved before a
  workspace re-renders, and forgotten when a workspace is deleted.
- The bundle's `workspace.json` still carries all eight `tools` flags. Only
  `backgroundAlertsPush` seeds a switch; `WorkspaceProvisioner.toSpec` ignores the rest, and the
  `WorkspaceToolPermissions` fields for them no longer exist.

`⋮ → Delete Workspace` (launcher: long-press a card) and `⋮ → Reset Workspace` are destructive,
so both go through `ui/ConfirmActionDialog`: the action runs on the confirm button, never on the
menu tap. `Delete Workspace` removes the device's copy (update folder, dev import, saved
settings) and remembers the id as disconnected; `Reset Workspace` deletes the tenant database and
re-provisions the bundle's baseline.

## Push: registration, realtime stream, FCM wake-up

The gateway (`apps/gateway`, the ApexKit `apexapp-push` script — its deployed schema and script
are in `apexkit-*-tenant-apexapp-push-20261224.*` at the repo root) and the handset agree on:

| route | client |
| --- | --- |
| `POST /device/install` | `AppRegistrationManager.registerInstall` |
| `POST /device/client-id` | `registerWorkspace` (mints/caches the gateway `pk_live_…`) |
| `POST /device/mute` | `setWorkspaceMute` (the Background Alerts switch, server-side) |
| `GET /device/sync-pending?deviceId=` | `drainPending` |
| `POST /dispatch` (Bearer `APEXAPP_GATEWAY_KEY`) | the diagnostics sheet's curl snippet |
| SSE `/api/v1/realtime/sse?channel=<wskey_…>` | `RealtimeEngine` |

- **Three ids, three jobs.** `deviceId` is the install's `app_<32 hex>`; `origin` is the
  workspace's public `wskey_…`; the gateway mints its own `pk_live_…` client id per
  `(deviceId, origin)` pair, and *that* is what `/device/mute` and `/dispatch` take. Sending
  `workspace://…` where a client id is expected answers `404 Unknown or expired clientId`.
- **A blank `fcmToken` must be omitted, not sent.** The gateway stores a unique token, so two
  installs sending `""` collide. `registerInstall` omits it, and `fetchToken` returns null on a
  build with no `google-services.json` (`FirebaseApp.getApps` is empty) instead of throwing.
- **Nothing leaves the device without `APEX_APP_KEY`.** No `appId` means no registration, no
  client id, no drain: `AppRegistrationTest.withoutAnAppKeyNothingLeavesTheDevice` pins it.
- `AppFirebaseMessagingService` receives a data-only `{action: "SYNC_PENDING"}` poke (the
  gateway's `sendSilentWakeupPoke`), drains the queue and delivers. It checks each workspace's
  Background Alerts switch before posting — a mute that only silences the in-app tray would still
  light the status bar.
- `PushInbox` is the hand-off between a background drain and the tray: persisted, because the
  gateway deletes the queue on read, so losing the drained items loses the alert.
  `SduiEngineViewModel.consumePushInbox` merges it into `NotificationCenter` on resume.
- `RealtimeEngine` is one SSE subscription per workspace whose **Realtime (WS/SSE)** switch is on,
  carrying `x-device-id` (the header ApexKit's `watch-conn-open` hook reads to mark the install
  online — that presence flag is what makes `/dispatch` choose realtime over the queue). A
  dropped stream reconnects with exponential backoff. `RealtimeHost` owns the process-wide
  instance so the stream outlives a rotation.
- `NetworkMonitor` re-registers and drains when a network appears: an install that booted offline
  was never seen by the gateway, so the poke that should have woken it was never sent.
- `GatewayConfig` is the only place a push URL lives (`-PpushGatewayUrl=` /
  `PUSH_GATEWAY_URL` → `BuildConfig.PUSH_GATEWAY_URL`, falling back to the deployed host). The
  hardcoded FCM token that used to ship in `SduiEngineUiState` is gone; the diagnostics sheet
  shows what Firebase actually minted, or says the build has no Firebase configuration.
- The service is kept by name in `proguard-rules.pro` **with its constructor** (`-keep class …
  { <init>(); *; }`): Firebase instantiates it from the manifest, and `-repackageclasses` would
  otherwise leave it unconstructable.

## Realtime channels (`tools://realtime`)

`engine/tools/impl/RealtimeTool.kt` is a **stateful singleton** (`NativeToolsSuite.realtimeTool`):
`connect` opens a channel and starts a reader job, `read` drains what it buffered, `send`
writes a frame, `status` reports, `disconnect` closes. A card therefore acts on a channel
across many taps, which is why `EngineRouter.handleClearAll()` calls
`disconnectWorkspace(tenantId)` before deleting the tenant.

- **CIO, not OkHttp.** The prod manifest has no `usesCleartextTraffic`, and OkHttp consults
  `NetworkSecurityPolicy`, so `ws://192.168.1.20` would fail in a prod build. Ktor CIO opens
  its own sockets; `RealtimeUrlPolicy` then enforces the rule: TLS always, cleartext in dev,
  cleartext in prod only with `allow_cleartext=true` **and** every DNS answer in
  loopback/RFC1918/link-local/ULA.
- **Variables.** `message_var` / `events_var` / `status_var` push the newest event and the
  state; a `user.` prefix goes through `EngineStateBridge`, a card-local name through
  `CardVariableSink` on `Dispatchers.Main` (a bridge write to an unscoped name is rejected).
- **Conformance.** Eight declarative cases cover all eight operations; the loopback tests in
  `RealtimeToolTest` host a real `ktor-server` WS/SSE endpoint, so a regression in the client
  transport fails without a device. `sse` + `send` is refused (`send is websocket-only`).
- Desktop answers `UNSUPPORTED` with the same result keys; iOS uses
  `URLSessionWebSocketTask` and is only compiled on macOS.

## Camera and hardware capabilities

- Tools cannot own hardware. `CameraTool` and `NativeToolsSuite.executeScan` run without an
  Activity, lifecycle, or surface, so frame acquisition is delegated through `captureSink` /
  `liveScanSink`. `MainActivity` installs both, backed by `com.example.camera.CameraHost`, and
  `CameraHostOverlay()` renders the real CameraX preview at the root of the composition.
  Both sinks are null in unit tests; tests that need a frame install a stand-in.
- Never synthesise a hardware result. `CameraTool.executeCapture` previously returned a
  solid-colour bitmap, which looked like a successful capture and shipped a blank photo. It now
  returns `UNSUPPORTED` with no host and `FAILED` when the user cancels.
- The connect-workspace sheet takes **one address** (LAN URL or tunnel URL) or a scan of the
  desktop app's pairing QR. `DesktopPairing.parse` reads the code and `WorkspaceAddress` derives
  the host (used as the workspace name) and the LAN/tunnel slot. It used to ask for four values,
  fill them from a hard-coded preset, and toast that the schema was "verified" — nothing there
  verifies anything; the gateway fetch afterwards is what validates a workspace. `handleHardwareCapability`
  likewise no longer invents scanner hits, NFC tokens, or cash-drawer pulses.
- `InternalToolResult.success` is derived from `FAILURE_STATUSES` (a denylist), not an allowlist,
  because tool statuses are domain-specific (`ENCRYPTED`, `ALREADY_PAIRED`, `CANCELLED` for a
  successful `haptics/stop`). Add new failure statuses there rather than enumerating successes.
- **OCR reads the analysis stream, not a still.** `tools://scan/ocr` with no `uri` and the
  camera allowed runs `OcrAnalyzer` (`com.example.camera`) on the `ImageProxy` media image:
  no JPEG in `cache/`, no `Bitmap`, no shutter. Reads are throttled and one-shot, and
  `engine/tools/ocr/OcrFrameConsensus` (pure Kotlin) only reports when `frames` consecutive
  reads agree within `similarity` (normalized Levenshtein, default 2 of a 3-frame window at
  0.90) — a single frame turns `TOTAL 12.50` into `TOTAL 12.5O`. `camera=false` keeps the
  picker, `continuous=false` restores the still-image path, and the inline
  `camera_viewfinder` block with `mode: "ocr"` uses the same sampler (reporting each *new*
  text once, since an unchanged read is not a second scan). Without a host the tool still
  refuses with `NO_INPUT` rather than inventing text.
- Generated 1D symbologies need a quiet zone: `CodeGeneratorEngine.effectiveMargin` raises the
  ZXing margin to at least 10 modules for linear formats. At the old default of 4, generated
  EAN-13 images did not decode back. `codeGenerateTool_barcodeIsScannableBackByTheDecoder`
  guards this with a real encode/decode round trip.
- Do not publish the raw module matrix to DivKit. A 512px QR matrix serialises to ~262k
  characters and bloats every state push; only `user.code_matrix_rows` is bound.

## No fabricated ML, auth, or fallback results

- `mobilenetv4_small_int8.tflite` is a real **ImageNet-1k** classifier (UINT8 `1x224x224x3` in,
  UINT8 `1x1000` out), not a POS SKU model. `ImageClassifier` runs the graph and maps outputs to
  `assets/imagenet_labels.txt` (1000 lines, index-aligned). The card must not claim SKU detection.
  When no image is supplied the tool opens the real camera via `CameraTool.captureSink`; with no
  sink and no image it returns `UNSUPPORTED` rather than a canned prediction.
- The MobileNetV4 output tensor holds **logits**, not probabilities: quantization is
  `(scale=0.0807, zero_point=213)`, giving a dequantized range of about -17..+6. Run a softmax
  before reporting a confidence, or the card shows negative scores and values above 1. Verified
  end-to-end with a real image (Samoyed at 92%): the `imagenet_labels.txt` order is TF/ImageNet
  (index 0 `tench`), matching this graph.
- `ImageVectorizer` had a latent crash: it declared a `FloatArray(1024)` output while the graph
  emits 1000 `UINT8` scores, so `Interpreter.run` threw on every call. Both the output type and
  the dimension must match the graph; read `getOutputTensor(0).quantizationParams()` for
  dequantization instead of assuming float logits.
- **There is no segmentation model, background-removal or upscaler.** The `u-2-Net.tflite`
  entry point (`vision.remove_background@1`, previously an alias of the
  `image-manipulation/remove_background` op) is gone from the contract and every runtime, so
  `image-manipulation` is a pure pixel pipeline (smooth, colour, threshold, geometry). A
  workspace that needs a cutout must supply its own pipeline; `owner-pos` / `chama-ledger`
  keep only `resize`.
- `auth.biometrics@1` must be able to refuse. It previously authorised everyone via
  `pin == null || pin == "1234" || pin.isNotBlank()`, so every refund and void was "supervisor
  approved". Verification now goes through `BiometricsTool.sink`, installed by `MainActivity` and
  backed by `com.example.auth.CredentialGate` (OS `createConfirmDeviceCredentialIntent`). With no
  sink or no lock screen it fails closed. `handleHardwareCapability("biometrics")` routes through
  the same tool instead of asserting success.
- `executeGenericFallback` returns `UNSUPPORTED`: an unknown tool id previously reported `SUCCESS`,
  which made typos and unimplemented capabilities look like they had run. Same for
  `vision.embed_image@1`, which returned `SecureRandom` floats unrelated to the image.
- JVM unit tests cannot load `tflite_jni`, so `ImageClassifier.classify` is exercised only on
  device. The pure scoring path is `ImageClassifier.rank(scores, scale, zeroPoint, ...)` and is
  unit-tested directly. Inference failures are caught as `Throwable`, because
  `UnsatisfiedLinkError` is an `Error` and would otherwise crash the terminal.
- Demo cards must describe what the tool really does. Tests previously asserted the fabrications
  (`biometricsTool_authorizesSupervisorRole`,
  `nativeTools_mobileNetV4DetectsSkuInLowLatency`); they now assert `UNSUPPORTED`/denial and real
  ranking instead. `DEMO_CARD_REVISION` is not the refresh trigger - `needsDemoCardRefresh` compares
  card content - so edited cards re-seed on the next launch.

## Dev-server Android parity runtime (`packages/pos-ui/src/android-runtime`)

Cards are DivKit documents: standard nodes are DivKit's, our own blocks are `DivCustom`
(`packages/contract/custom-blocks.json`, normalised at bundle time). Android still renders
them with a hand-written Compose interpreter, so the workspace preview runs a browser port of
that interpreter (`DivKitMultiplatform.kt`), kept React-free in `packages/pos-ui` (subpath
export `./android-runtime`) because the dev-server has React 19 and the package declares
React 18 — a second React copy would break hooks. Replacing the Android interpreter with
DivKit itself is `docs/adr/0001-android-divkit-core-renderer.md`. The React renderer lives in
`apps/dev-server/client/src/android/AndroidCard.tsx`.

Wired through:

1. `vocabulary.ts` — the node/block/chart/action/scheme lists, mirrored from the `when`
   branches in `RenderDivNode`/`RenderLayoutBlock`/`dispatchAllActions`.
2. `expression.ts` + `values.ts` — `@{...}` parser, function table, number/row/display
   semantics (`formatNumber` expands exponents like `BigDecimal.toPlainString`).
3. `actions.ts` — `action` then `actions`, folded in order so a later action sees an earlier
   write; `set_variable`/array ops are local, everything with a `url` goes to the host.
4. `renderModel.ts` — card JSON → render tree; `gone` nodes are removed from children,
   unknown types and `custom` blocks other than `json_list`/charts become `nothing`
   (`buildCardModel` returns `null` when the root renders nothing).
5. `validate.ts` — preview-side authoring check (unknown node types, undispatchable schemes,
   undeclared writes, `data_var: "@{...}"`). `pnpm workspaces:build` no longer calls it:
   component types are DivKit's own and `tsc` checks them against jsonbuilder.
6. `packages/contract/icons/native-icons.json` — generated from `NativeIconCatalog.kt` by
   `apps/dev-server/scripts/build-icon-catalog.ts` (`pnpm icons:build` / `icons:check`).
7. `packages/contract/custom-blocks.json` — the block names this repo implements as
   `DivCustom`; `apps/dev-server/scripts/lib/divkit-normalize.ts` rewrites every card
   document in `build-workspaces` to `{type: "custom", custom_type, custom_props}` so the
   bundle parses with DivKit. There is no hand-maintained DivKit schema: the subset schema
   and its generator were deleted.

### Previewing a card exactly as the device draws it

`#/workspace?ws=<slug>&bare=1` renders the card at the viewport with no playground chrome, and
`tools/ui_parity/devserver.py` screenshots that route headlessly and lays it beside the committed
Android frame (`side-<label>.png`, `diff-<label>.png`, `report.json` under
`.agent_tmp/ui_parity/devserver`). See `docs/testing/dev-server-parity.md`.

- The preview must keep the device's layout model, not a browser approximation of it: the card
  owns the viewport (no host padding/scroller), an `overlap` container stacks its children, a
  `match_parent` child of a row takes what is left (a flex basis, never `width: 100%`), `image`
  draws a photo for any source except `icons://`, `separator` draws `delimiter_style`, and text
  uses the font's own metrics unless the card authors `line_height`.
- `sdui_nav` takes the page's own surface unless the card authors chrome, so a light page never
  gets a dark tab bar; the preview bundles Roboto (`@fontsource/roboto`) because the device draws
  cards in it, and an icon the catalog does not know draws the device's own `FlashOn` bolt rather
  than a labelled chip.
- `sweep` deletes each target before capturing: a Chromium that fails to load writes nothing, and a
  leftover PNG otherwise compares as if it were this run's frame.

Behaviour that bites:

- **The playground serves the *built* SPA, so a renderer change needs a rebuild.** `pnpm dev`
  runs `ensure-client.ts` (a one-shot `vite build` into `apps/dev-server/public`) and then
  `nitro dev`; there is no Vite dev middleware and no HMR, so editing
  `packages/pos-ui/src/android-runtime/**` or `client/src/android/**` changes nothing in the
  browser until `npx vite build` runs in `apps/dev-server`. Card bundles are live (the SPA
  fetches `/api/workspaces/<slug>/…`), which is why only renderer work needs the rebuild. The
  gallery is a hash route: `/#/workspace?ws=<slug>`; a bare `/workspace` is a Nitro 404.
- **An `overlap` container is a stack, and a positioned descendant escapes one.** DivKit draws an
  `overlap` parent's children in order, so the last one — a card's modal layer — is on top. A CSS
  grid stack with no z-index does not: a *positioned* descendant (every `input`/`search_input`
  wrapper is `position: relative`) paints above its non-positioned siblings whatever the DOM order,
  so the page's search bar drew over the modal panel it had just opened and hid its title.
  `stackStyle(index)` (`renderModel.ts`) gives each stacked child its own z-index, which makes it a
  stacking context and traps those descendants inside it.
- **A block prop must be unwrapped before the chain runs it.** `searchInput`/`dateInput` always
  pass `{actions: […]}` (`actionList()`), the same wrapper the device's `actionListOf` unwraps
  and `flattenAction` un-types. `renderModel.actionsFrom` had kept the wrapper as the action
  node, so `on_search`/`on_clear`/`on_change` reached `runActions` with no `type`/`url` and were
  silently inert — the search box wrote its variable, fired nothing, and the list never
  narrowed. `renderModel.test.ts` drives a wrapped `on_search` through `runActions`.
- **A block's default ink follows the surface it sits on, not the playground's chrome.**
  `search_input`/`date_input` used the page-level `isDark` (dark chrome), so a white card's
  search box drew near-white text on white and read as an empty field. Both now derive
  `onLight` from the node's own surface, exactly like the plain `input` case and the device's
  `SduiLayoutBlocks.BlockColors`.
- `sdui_signature` / `sdui_numpad` are web/desktop custom components; `type: "custom"` only
  reaches `json_list` and the chart aliases, so Android renders those two as nothing.
- `chart` reads `accent_hex` (not `accent_color`), and `data_var`/`text_variable`/`chunks_var`
  are variable *names*; the old kit builders silently dropped `data`/`rowCard`/`subtitle`, so
  the generated conformance chart had no `data_var` and its `json_list` had no rows.
- `theme.ts` parses hex like Android `Color(long)`: six digits become opaque RGB and eight
  digits are AARRGGBB (`#111319` must stay `#111319`, not become
  `rgba(255,17,19,0.098)`). `color()` renders a declared colour as authored — the preview has no
  light/dark re-tint, because the device has none either. The preview reads standard DivKit
  `tint_color` and `accessibility.description`; the legacy `tint` / `content_description` keys
  are fallbacks.
- A card whose root is a `bottom_sheet` / `form_modal` block is already a sheet. The preview's
  `sheet://present` host skips its own chrome for those cards; wrapping them twice clipped the
  body to the header. DivKit containers dispatch `actions`, so the preview must run them too —
  otherwise list rows and quick-add tiles are inert while the device reacts.
- `data.codec@1` is a port of `engine/tools/impl/CodecTool.kt` in
  `packages/pos-ui/src/android-runtime/codec.ts`; local mode runs it in the browser and
  server mode runs the same module, so `json/extract` (`paths` → `values`/`count`/`missing`),
  `json/stringify` (`keys`/`values`), and `json/assemble` (`COMPLETE`/`PARTIAL`/`FAILED`,
  out-of-order indexes, `checksum_ok`) behave like the device. Tools with no implementation
  report `unavailable` and are logged — never a fabricated success.
- `local-db://op/*` runs against `WorkspaceMemoryDb` (`packages/pos-ui/src/android-runtime/
  memoryDb.ts`, wired in `client/src/workspace/localDb.ts`), a port of `ApexKitDatabaseEngine`
  + `SchemaOps`: record ids are text, `created`/`updated` are epoch-millisecond strings, the
  query path mirrors `QueryEngine`/`FilterNode` (`{field: value}`, `{field: {$op: value}}`,
  `$and`/`$or`, `-field` sort, `select`, `single`), and the schema rules (validation, roll-ups,
  merge-by-key child lists with the stock ceiling, `editable_status`, canonical
  `lines_json`/`line_count`, reference delete guards, `C1|…` chunk envelopes) are read from
  the collection bundle. `localDb.test.ts` drives the kiosk cards' exact payloads.
- The preview data plane mirrors `ApexKitDatabaseEngine` for the operations the cards use
  (`db.import_schema`, `db.list_collections`, CRUD, child lists, `doc.*`, `lookup.resolve`);
  see `client/src/workspace/localDb.ts` and `localDb.test.ts`.

### Dev-server tool execution (`local` vs `server`)

The workspace toolbar's `LOCAL | SERVER` switch selects where `tools://` actions run;
local is the default. `dispatchWorkspaceUrl` (`client/src/workspace/toolRuntime.ts`) posts
`{ tool, operation, payload, context }` to `POST /api/tools/invoke` in server mode and
falls back to the local implementation when the answer is `status: 'unavailable'`
(unknown tool or no route, e.g. a static build). `GET /api/tools` advertises the server
inventory; `supported: false` marks the hardware-only families. Server mode needs the Node
preset (or Cloudflare `nodejs_compat`); the static preset has no API route.

The server registry is `server/utils/tools/`:

- `ServerTool.ts` — the extending class (`id`, `aliases`, `operations`, `supported`,
  `invoke`) plus `ok`/`failed`/`refuse`/`unavailable` helpers.
- `impl/*.ts` — real implementations for codec (same pure module as the browser), scan
  (injected code), files, offline-cache, clipboard, push (ledger), embedding (hashed
  512-d), net (fetch + a real loopback HTTP hub), print (ESC/POS encoder), screen
  (keep-awake) and crypto (the same pure primitives). Hardware/ML/realtime/code-generation/
  image-manipulation refuse
  with `UNSUPPORTED` and a reason; they never fabricate a result.
- `custom.ts` — `EchoTool`, the worked example. Add a workspace-specific tool here and
  append it to `REGISTRY` in `registry.ts`; no client change is needed.
- `registry.ts` flattens `payload.options` (mirroring `EngineRouter`) and applies
  `applyOutputMapping` from `@apex/pos-ui/android-runtime`.

Tests: `tests/tools/serverTools.test.ts` (server registry, per-family behaviour, and a
drift guard that every `NativeToolsSuite` `toolId` is registered) and
`client/src/workspace/toolRuntime.test.ts` (mode selection, fallback, output mapping,
and the `CodecTool` JSON contract).
`pnpm test:dev-server` now runs `vitest run --root .`, so both suites are included.
