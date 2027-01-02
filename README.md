# ApexClient Terminal — DivKit SDUI POS Multi-Tenancy App Engine

A Server-Driven UI (SDUI) application engine that uses **DivKit** for dynamic, on-the-fly component rendering across **Android**, **iOS**, and **Web**. The three platforms share no code module; they are held to the same observable contract by the shared fixtures and capability set in `packages/contract/`.

---

## 🏛️ 3-Tier Architecture: Desktop Client-Server + App Engine Owner Gateway + Hybrid Mobile SDUI Frontend

1. **Desktop App (Client-Server POS Backend)**:
   - The Desktop application is the **Client-Server POS & Workspace Host** running on the local store Wi-Fi LAN (e.g., `http://192.168.1.42:8080`) or exposed via a Public Tunnel (Cloudflare / FRP / HuggingFace Space).
   - Scanning the **Desktop Pairing QR Code** from the mobile app links the mobile terminal to the Desktop Client-Server's LAN/Tunnel endpoints and tenant identity.
2. **App Engine Owner Gateway Server (FCM Provisioning & Signed SDUI Schema Vault)**:
   - The **App Engine Owner** operates the central **Gateway Server** (`Push Gateway Base`, e.g., `https://kipeles-apexkit.hf.space/tenant/apexapp-push`).
   - **FCM Push & Webhook Routing**: The App Engine Owner provisions Firebase Cloud Messaging (`FCM Push Token` + origin-scoped `publicClientId`, `workspace://<hmac>`) so the Desktop Client-Server app can dispatch real-time kitchen/POS alerts to paired mobile terminals.
   - **Gateway SDUI Schema Storage & Ed25519 Security**: For verification and zero-trust security, the tenant's DivKit SDUI schemas are stored and cryptographically signed (`CanonicalJson` + `Ed25519`) on the App Engine Owner's Gateway Server. The mobile app verifies the Gateway envelope via `PayloadVerifier` before any component is allowed to reach `DivView`.
3. **Hybrid Tenant Mobile App (Self-Contained SDUI Frontend)**:
   - The mobile app is a lightweight, multi-tenant **hybrid frontend** for the Desktop Client-Server app.
   - **Derived Identity, QR Pairing & Workspace Revisions**: Nothing is hard-coded per install. `engine/crypto/WorkspaceIdentity` derives `appId = HMAC(APEX_APP_KEY, device)`, then the origin-scoped `publicClientId` and a public `wskey_…` **workspace key** from it. One launcher scanner accepts a desktop pairing code *or* a workspace code (`wskey_…`, `workspace://`, `workspace.bin`, `workspace.zip`, `index.json`), so a workspace is paired without retyping a URL. A workspace carries its own revision (`workspace.json` → `version: {major, minor, patch}`), which is what the `v…` chip, the launcher pill and `⋮ → Update workspace` report; the card the bundle ships (or the applied update) is the only source of truth.
   - **Bundle-declared Tool Inventory + One Permission Switch**: A workspace's native capabilities (scanner, printer, haptics, beeper, biometrics, clipboard, offline cache, realtime) come from its bundle, so there is no per-tool switch to hunt for. **Workspace Settings** holds the one operator decision: **Background Alerts & Push**, which decides whether that workspace's alerts reach the device in the background (it also mutes the workspace key on the gateway).

---

## 🚀 Home Launcher, Engine Settings & Dedicated Workspace Flow

1. **Multi-Tenant Hub Launcher (2-Column Grid Default + 1-Column List Toggle + Live Search)**:
   - On launch, the app presents a **two-column grid launcher** (`TenantLauncherScreen`, toggleable to a **1-column list view** via the top-bar layout icon) and a live search bar (`"Search terminals, registers, URLs..."`).
   - Each **tenant card is a square**: the tenant icon occupies the **top third** (horizontally centered and flush with the top edge) with a soft accent wash behind it, while the title, status and schema badge sit at the bottom.
   - Two built-in demo tenants ship by default. **Apex POS Terminal** (`acme_pos` • `⚡ DivKit SDUI Showcase` • all 8 native tools active • `Schema v1.1 (2 cached)`) showcases the full DivKit SDUI surface (live charts, `json_list`, hardware testers) and the unopinionated tool suite. **APEX KIOSK** (`apex_kiosk` • customer order, owner receipt, QR transfer and LAN cards) exercises the SQLite data plane end to end: `catalog_json` is seeded from the tenant `inventory` collection, and each card is loaded from `demo/apex-kiosk/tools`. Additional tenants are added at runtime through **Connect New Workspace** rather than shipped as static demos.
   - **Tenant Context Menu (long-press)**: There is no 3-dot overflow button; **long-pressing a tenant card** opens the context menu with **Workspace Settings**, **Open Terminal**, and **Delete Workspace** (behind a confirmation dialog).
   - **Most-Used Ordering**: Tenants are sorted by usage — most recently opened first, then most visited — so dormant tenants sink to the bottom.
   - **Resume on Relaunch**: The last-opened workspace is remembered and **re-opened automatically on the next launch**; returning to the Hub (or exiting from the Hub) shows the launcher instead.
   - **Back Button Exits the App**: Inside a tenant, the device Back button first dismisses any open popup (overlay sheets, the `⋮` menu, the expanded AppBar); once nothing is left to pop it **exits the app rather than the tenant**, so the workspace feels like a real launcher app.
   - **Connect New Workspace (`+` FAB & Top-Bar QR Button)**: Opens the **Connect New Workspace** bottom sheet featuring **Scan Desktop Pairing QR Code** (pairs with the Desktop Client-Server app and verifies the Gateway SDUI schema), **Fill Demo Terminal Preset**, `App / POS Terminal Name *`, `Local Wi-Fi LAN URL (Desktop Client-Server)`, `Public Tunnel / Cloudflare / FRP URL`, `Custom Background Pull Endpoint`, and **Save Workspace & Connect**.
2. **Engine / App Settings with Theme Switching (Defaults to System)**:
   - Clicking the top-right **Settings (`⚙️`)** gear icon opens **App Settings** (`AppSettingsBottomSheet`):
     - **Engine Theme Switcher**: Defaults to **`System`** (`isSystemInDarkTheme()`), with instant one-tap switching between **`System`**, **`Light`**, and **`Dark`** modes across both the host engine and all DivKit workspaces.
     - **Push Gateway Base (FCM & SDUI Schema Vault)**: Configurable App Engine Owner gateway endpoint (`https://kipeles-apexkit.hf.space/tenant/apexapp-push`).
     - **Hardware Device ID & FCM Push Token**: With one-tap **Copy** buttons (`ClipboardManager`), **Re-sync FCM**, and **Reconnect WS** actions.
3. **Full-Screen Self-Contained Tenant Workspace & Standout Pill**:
   - Clicking any tenant card opens a **dedicated full-screen workspace** for that tenant with all screen space available to its dynamically rendered DivKit UI (`EngineScreen` -> `DivView`). Developer chrome is no longer stacked under the card: the **workspace revision, Public Client ID & workspace key** (with a cURL webhook sample) and the native-bridge permission notice live in **`⋮` → Developer diagnostics**.
   - **`sheet://` cards**: `sheet://present?card_id=<id>` presents any registered card in a modal bottom sheet above the workspace (the stack underneath is untouched) and `sheet://dismiss` closes it. `demo/acme_pos/tools/sheet_showcase.json` is the reference card, reachable from the hub's **Open sheet:// showcase** button.
   - **Standout Pill (Top-Center)**: A high-contrast, zero-shadow pill (`workspace_standout_pill`) sits at the top-center of the workspace, visible across both Light and Dark themes without shadowing any workspace content.
   - **Persistent AppBar on Pill Click**: Clicking the standout pill opens the top AppBar overlay (`< Hub` back button, QR Scanner, Notification Bell, and `⋮` menu with `Workspace Settings`, `Reset Workspace` (confirmed), `Update workspace`, `Share workspace`, `Backup / restore workspace`, `Workspace Files`, `Notifications`, `About & Support`, and `Return to Hub`), which **remains open unless the active workspace screen is clicked or the exit button is clicked**. There is no manual "Refresh Page" and no on-the-fly builder: the card the workspace bundle ships (or the update you applied) is the only source of truth, and there is no rollback ledger to switch it.

---

## 📦 Project Structure

```text
apps/android/                               # Self-contained Gradle project (app is the root project)
  settings.gradle.kts                       # Gradle root settings (pluginManagement, repositories)
  build.gradle.kts                          # Android app module build script
  gradle/libs.versions.toml                 # Version catalog
  gradle/wrapper/                           # Gradle 9.3.1 wrapper (gradlew, gradlew.bat, jar, properties)
  build-apks.sh                             # Zero-config multi-ABI APK build engine
  tools/generate-tool-ids.py                # Regenerates Android ToolIds.kt from packages/contract/tools.json
  src/main/java/
    engine/...                              # Android runtime engine
    engine/fs/WorkspaceFileSystem.kt        # Pure-JVM file ops: safe names, listing, sizes, text preview
    engine/fs/WorkspaceFileManager.kt       # Workspace folder discovery + read-only tenant DB entry
    engine/icons/NativeIconCatalog.kt       # 285-icon POS catalog + icons:// reference resolver (no Compose)
    engine/icons/NativeIconVectors.kt       # Material identifier -> Compose ImageVector mapping
    engine/sqlite/SqlDriver.kt              # SqlDriver/SqlSchema/SqlCursor contracts (engine.sqlite)
    engine/sqlite/DirectSqliteDriver.kt     # SQLiteOpenHelper-backed driver per workspace_<id>.db
    engine/tools/NativeToolsSuite.kt        # Android tool schemas & unified `tools://` dispatch
    engine/tools/TerminalApp.kt             # Android capability registry + shorthand aliases
    engine/tools/impl/HapticsTool.kt        # hardware.haptics@1 — Vibrator/VibratorManager
    engine/tools/impl/BeeperTool.kt         # hardware.beeper@1 — AudioToneSynthesizer PCM tones
    engine/tools/impl/CryptoTool.kt         # crypto@1 — stateless Web Crypto primitives
    engine/tools/crypto/CryptoEngine.kt     # digest/HMAC/HKDF/PBKDF2/AEAD/sign/verify/ECDH + X25519

    engine/tools/impl/EmbeddingTool.kt      # embedding — text/image embedding bridge (vectorize alias)
    engine/tools/impl/NetTool.kt            # network.transfer@1 — Ktor HTTP client + LAN transfer hub
    engine/tools/impl/PrintTool.kt          # device.printer@1 — Bluetooth printer scan/connect/ESC-POS print
    engine/tools/impl/CodeGenerateTool.kt   # vision.generate_code@1 — barcode/QR generation (ZXing)
    engine/tools/code/CodeGeneratorEngine.kt # On-device ZXing symbol encoder + PNG renderer
    engine/tools/audio/AudioToneSynthesizer.kt  # Shared PCM tone/waveform/sequence generator
    engine/tools/image/ImageManipulationEngine.kt # On-device image ops (<4MB OS-model footprint)
    com/yandex/divkit/multiplatform/
      DivKitMultiplatform.kt                # Compose DivKit SDUI renderer, json_list & sdui_chart custom blocks
      DivKitChartRenderer.kt                # Android Vico M3 + Compose Canvas interactive chart renderer
    com/example/
      MainActivity.kt                       # Root navigation, EngineThemeMode switching & Launcher TopBar
      enginehost/WorkspaceProvisioner.kt    # Connected tenant specs, tool permissions & seed data
      enginehost/SduiOnFlyBuilder.kt        # On-the-fly DivKit AST component & chart injector
      enginehost/SduiEngineViewModel.kt     # Workspace provisioning, theme mode, settings & Ed25519 lab
      ui/TenantLauncherScreen.kt            # 2-column grid / 1-column list launcher, search & + FAB
      ui/EngineModalsAndSheets.kt           # App Settings, Connect Workspace & Workspace Settings sheets
      ui/PosTerminalTab.kt                  # Dedicated tenant workspace, standout pill & AppBar
      ui/DeveloperDiagnosticsSheet.kt       # Revision, client id + workspace key + cURL, bridge permissions (⋮ menu)
      ui/FileManagerTab.kt                  # Workspace file manager: folder browser, preview & file ops
      ui/SecurityAndKmpTab.kt               # Zero-trust threat simulator & engine code browser
  src/test/java/com/example/contract/       # Cross-platform contract tests (fixtures, envelope, capabilities)

apps/ios/
  Info.plist                                # BGTaskSchedulerPermittedIdentifiers (com.example.engine.sync)
  EngineCustomBlockFactory.swift            # DivCustomBlockFactory for json_list (UITableView) & sdui_chart (Swift Charts + DGCharts)
  AppDelegate.swift                         # Registers tool handlers + sync handler on launch
  IosHapticsTool.swift                      # hardware.haptics@1 — UIFeedbackGenerator + waveform timings
  IosBeeperTool.swift                       # hardware.beeper@1 — AVAudioEngine PCM synthesis, profiles, sequences
  IosScannerTool.swift                      # vision.scan_code@1 — AVFoundation optical scanner
  IosCameraTool.swift                       # vision.capture_photo@1 — camera capture & torch
  IosImageManipulationTool.swift            # vision.image_manipulation@1 — on-device image processing
  IosVectorizeTool.swift                    # vectorize — Vision/NaturalLanguage embeddings & OCR
  Sources/Contract/                         # Tool protocols + CanonicalJson/Envelope/Sync/Variables mirrors
  Package.swift                             # Contract-only SPM package (independent compile + tests)
  Tests/ContractTests/                      # Swift contract tests against shared fixtures

apps/web/                                   # Nitro-backed cloud dashboard (read-only console)
  server/api/                               # h3 routes: /api/schema/[tenantId], /api/schema/publish, /api/sync
  server/middleware/                        # Signed-envelope verification (APEX_EDGE_PUBLIC_KEY)
  src/                                      # Vite + React SPA (fetch-driven, no hardware bridge)
  src/contract/                             # TypeScript mirrors: canonicalJson, payloadVerifier, engineStateBridge, registry, syncEngine
  tests/contract/                           # Vitest: contract fixtures, server libs, shared pos-ui

apps/desktop/                               # Tauri v2 point-of-sale terminal (Rust tool bridge)
  src/                                      # Vite + React frontend, TauriToolBridge + OutboxSync
  src-tauri/src/commands.rs                 # `tool_invoke` command entrypoint
  src-tauri/src/tools/                      # capability dispatch (route + per-family modules)
  src-tauri/capabilities/default.json       # deny-by-default permission grants

apps/dev-server/                            # Boda DivKit playground: Nitro API + Vite SPA for live card authoring
  client/                                   # Vite + React SPA: device simulator, variables inspector, event log
  server/routes/api/                        # h3 routes: /api/health, /api/schemas, /api/schemas/[id]
  server/utils/schemas/                     # Pure-JS DivKit card generators (boda-driver, waiter-terminal, custom-components-demo)
  scripts/                                  # ensure-client (dev boot guard) + build-schemas (static snapshots)

apps/gateway/                               # ApexKit edge function + React dashboard (publish/verify/licence)
  edge/src/                                 # the function: router, service, ApexKit repo, sessions, webhooks, APXW sealer
  client/src/                               # Vite + React dashboard (workspaces, requests, complaints, admin)
  scripts/deploy.ts                        # uploads edge/dist/gateway.js as the `gateway` script

packages/pos-ui/                            # Shared DivKit render layer consumed by both apps
  src/DivKitView.tsx                        # @divkitframework/react wrapper + tools:// dispatch
  src/customBlocks/                         # sdui_chart / sdui_signature / sdui_numpad blocks
  src/ToolBridge.ts, ToolResult.ts          # bridge contract both apps implement

packages/contract/                          # Shared contract (no executable code shared across platforms)
  tools.json                                # Capability ids + aliases (source of truth)
  fixtures/canonical/v1/                    # Byte-exact canonical JSON fixtures
  docs/                                     # canonical-json, envelope, sync-batch, schema, variables, tools, api-surface
  custom-blocks.json                        # DivCustom block names every host implements
```

## Gateway deployment

The workspace publishing gateway lives in `apps/gateway` and is an **ApexKit edge function**
plus a React dashboard: one `edge/dist/gateway.js` bundle is uploaded to ApexKit, which stores
the catalogue and serves verified `index.json` bundles to the dev channel and `APXW` sealed
`workspace.bin` bundles to the prod APK. Nothing runs on a separate server — see
[`docs/deployment/gateway.md`](docs/deployment/gateway.md).

The installed Android `applicationId` is `io.apexkit.client.terminal`; the Kotlin namespace stays
`com.example`, so the launcher component is
`io.apexkit.client.terminal/com.example.MainActivity`.

## Workspace packages: dev and production channels

Every workspace is data: `workspace.json` (identity, capabilities, card order, collections),
`card.json` (hub), `tool_catalog.json`, `tools/*.json` and `collections/*.json` (schema + `seed`
rows). No Kotlin constant describes a tenant any more; `WorkspaceRepository` loads the folders at
startup.

The committed copy is `apps/dev-server/client/public/workspaces/<slug>/`. The APK's
`demo/<workspace-id>/` resources are generated from it by the `syncDemoWorkspaces` Gradle task,
so the repository holds one copy and the app still ships the bundles.

A workspace names the channels it ships in with `targets.channels` in its definition
(`['dev']` for the `acme_pos` showcase, `['dev', 'prod']` for the operator workspaces, which is
also the default). Both Gradle tasks read that catalogue entry, so `dev` and `prod` ship
different sets: `acme_pos` never reaches a production APK, and `motorbike` ships in both.

| channel | command | ships | runtime import |
| --- | --- | --- | --- |
| `dev` | `./gradlew assembleDevDebug` | plaintext JSON | DivKit card, collection schema, icon `.zip` |
| `prod` | `./gradlew assembleProdDebug -PapexWorkspaceKey=<64 hex>` | `assets/demo/<id>/workspace.bin` (AES-256-GCM) | refused |

The prod channel fails the build without a key, and the app refuses to load a prod workspace
without one. The dev-only launcher button (**Workspace packages**) loads a card, a collection
schema or an icon zip into a workspace and unloads it again; see `docs/workspaces.md`.

## Custom DivKit Chart Components (`sdui_chart`)

Tenants can declare interactive charts directly inside their signed DivKit JSON schema using `"type": "custom"` with `"custom_type": "sdui_chart"` (or `"bar_chart"`, `"line_chart"`, `"area_chart"`, `"donut_chart"`, `"pie_chart"`):

- **Android parser (`apps/android/src/main/java/engine/ui/DivChartSpec.kt`)**:
  - `DivChartParser` parses `custom_props` and binds to either a live reactive `EngineStateBridge` JSON array variable (`"data_var": "user.orders_json"` or `"user.catalog_json"` with automatic SKU aggregation) or inline `"points"`.
- **Android (`DivKitChartRenderer.kt` + Vico `com.patrykandpatrick.vico:compose-m3:2.0.0` + Jetpack Compose Canvas)**:
  - Renders interactive Material 3 **Bar**, **Line**, **Area**, and **Donut/Pie** charts with live chart-type switcher pills, KPI chips (`TOTAL`, `PEAK`, selected point), tap-to-inspect data points (writes to `user.selected_chart_point`), and animated transitions.
- **iOS (`apps/ios/EngineCustomBlockFactory.swift` — `EngineChartBlockFactory: DivCustomBlockFactory`)**:
  - Wired to Apple **Swift Charts** (`Charts.framework`: `BarMark`, `LineMark`, `AreaMark`, `SectorMark` via `UIHostingController`) on iOS 16+ and **DGCharts** (`~> 5.1.0`: `BarChartView`, `LineChartView`, `PieChartView`) fallback on iOS 15, subscribed to `DivVariableStorage.publisher(for: dataVar)`.

---

## Local Database Bridge (`local-db://op/<name>`)

The **data plane** that every DivKit document uses for its own persistence. DivKit actions
target `local-db://op/<operation>`; `EngineRouter` executes the whitelisted operation through
`EngineRegistry` and publishes the result into reactive `user.*` variables (or a `json_list`
JSON string). It is a URL scheme rather than a `tools://` capability, but it shares the same
router and output-mapping contract.

| Operation | Alias | Result | Purpose |
| :--- | :--- | :--- | :--- |
| `db.import_schema` | `schema.import` | `SchemaImported` | Import a tenant schema JSON (collections + fields). |
| `db.list_collections` | `schema.collections` | `Rows` | List collections (`{ id, name, index }`). |
| `db.insert` | `records.create` | `RowId` | Insert a record; `enqueue_sync: true` adds it to the `pending_sync` outbox. |
| `db.query` | `records.query` | `Rows` | ApexQuery AST query (`select`, `where`, `sort`, `limit`, `offset`). |
| `db.query_one` | `records.get` | `Row` | First matching record. |
| `db.count` | `records.count` | `Count` | Count records matching a filter. |
| `db.delete` | `records.delete` | `Count` | Delete one record by numeric `id`. |

```json
{
  "url": "local-db://op/db.query",
  "payload": {
    "from": "orders",
    "where": [{ "field": "status", "op": "=", "value": "OPEN" }],
    "limit": 25,
    "json_list_var": "user.orders_json"
  }
}
```

Output keys map columns to `user.*` variables (`output`), `json_list_var` publishes the whole
result set as JSON, and errors land in `user.engine_error`. Payloads are capped at 128 KB,
each operation runs under a 5 s timeout, and every call is recorded in `op_log`.

> Full reference: [`docs/tools/local-db.md`](docs/tools/local-db.md).

---

## Card Navigation (`nav://`, `sheet://`)

Cards move between screens with two URL schemes and no host code per screen. `nav://push`,
`replace`, `reset` and `pop` drive a pointer stack of card ids; `sheet://present` and `dismiss`
open a second DivKit root over the current canvas. Cards travel by **id** through
`CardRegistry`, so a push is a pointer move over an already parsed payload — never a re-parse —
and a sheet shares that same payload by reference.

| Piece | Location |
| :--- | :--- |
| URL parser (shared fixtures) | `engine/navigation/NavigationUrlParser.kt` |
| Stack + bounded LRU | `engine/navigation/DivCardNavigator.kt` |
| Router (stack + sheet callbacks) | `engine/navigation/NavigationRouter.kt` |
| Card registry | `engine/navigation/CardRegistry.kt` |
| Compose host | `engine/navigation/DivNavigationHost.kt` |

```json
{ "log_id": "open_inventory", "url": "nav://push?id=owner_inventory" }
```

The parser is pinned against `packages/contract/fixtures/navigation/v1` on every platform, and
the navigator keeps the visible card composed while inactive cards stay in the tree at
`alpha(0f)`, so scroll offsets and field focus survive push/pop. The Android app currently hosts
cards through `SduiEngineViewModel` + `EngineScreen` rather than `DivNavigationHost`, because
that path also dispatches `tools://` and `local-db://` actions.

> Full reference: [`docs/navigation.md`](docs/navigation.md).

---

## Native Icon Scheme (`icons://native/<name>`)

A curated catalog of **285 POS-native icons** — cart, bell, receipt, payment, inventory,
printer, scan, warehouse, and more — resolved to bundled Compose `ImageVector`s. Icons
render instantly and offline, with no image assets and no network fetch. `EngineRouter`
also accepts the scheme as an action, publishing the resolved name into `user.*`.

| Reference | Where | Example |
| :--- | :--- | :--- |
| `icons://native/cart` | `image` node, `button.icon`, action `url` | `{ "type": "image", "image_url": "icons://native/cart", "size": 24 }` |
| `cart`, `Cart`, `shopping_cart`, `ShoppingCart` | `button.icon` / action `url` | `{ "type": "button", "icon": "shopping_cart", ... }` |

Action output: `user.icon_name`, `user.icon_material`, `user.icon_category`. Unknown names
return an error instead of failing silently. The full 285-icon table (with aliases and
categories) lives in [`docs/tools/icons.md`](docs/tools/icons.md).

> **Size budget.** The scheme adds no drawable assets — every icon is a code-generated
> vector — so the catalog adds roughly 64 KB to the R8-shrunk release APK (limit: 4 MB).

---

## Workspace Notifications Tray

The launcher's cross-workspace notification surface. Notifications are **grouped by workspace**
(Reddit-style collapsible groups); each row pins its **workspace glyph to the far right**
(Google-style) and offers **View / Mark read / Mute** plus dismiss. A **bell + unread badge** in
the top app bar opens the tray, and every tenant card's badge reads from the **live tray count**,
so marking a notification read updates the launcher immediately.

| Piece | Location |
| :--- | :--- |
| Model + pure reducers (Android-free) | `engine/notifications/NotificationCenter.kt` |
| Demo seed | `engine/notifications/NotificationSeed.kt` |
| Compose tray UI | `com/example/ui/NotificationTray.kt` |
| State + actions | `com/example/enginehost/SduiEngineViewModel.kt` |

The model is deliberately **free of Android and Compose types** (like the icon catalog), so
grouping, unread counts, mute/unmute, dismiss and relative-time formatting are covered by plain
JVM unit tests; the tray composable is driven entirely through an injected callback bundle and
covered by Robolectric Compose tests.

> Full reference: [`docs/tools/notifications-tray.md`](docs/tools/notifications-tray.md).

---

## Native Tools & AI Vision Suite (`tools://*`)

Tenants can invoke hardware bridges, optical scanning, on-device AI vision models, and cryptographic protocols directly through standard DivKit actions using the `tools://` scheme.

> Per-tool reference documentation (architecture, parameters, output schema, and DivKit
> examples) lives in [`docs/tools/`](docs/tools/README.md).

```json
{
  "log_id": "trigger_mobilenetv4",
  "url": "tools://MobileNetV4-small/classify",
  "payload": {
    "operation": "classify",
    "options": {
      "top_k": 3,
      "min_confidence": "0.40"
    },
    "output": {
      "prediction_label": "user.ai_prediction_label",
      "prediction_sku": "user.ai_prediction_sku",
      "confidence": "user.ai_confidence_score"
    }
  }
}
```

### Supported Tools & Generalized APIs

Every tool is deliberately **unopinionated**: it exposes a generic capability contract (a capability id, a set of operations, and free-form options) rather than any product-, vendor-, or SDK-specific logic. The same schema is registered on Android and iOS through each platform's `TerminalApp` composition root, and on desktop through the Rust engine's `tools::route` table, all held to the shared capability contract in `packages/contract/tools.json`. The desktop engine mirrors the full mobile tool inventory — a build-failing test (`desktop_mirrors_full_mobile_tool_inventory`) asserts every contract capability resolves to a desktop handler.

| Tool URI | Display Name | Operations | Customizable Options | Default Output Mappings |
|---|---|---|---|---|
| `tools://scan` | **Unified Optical Scanner (`vision.scan_code@1`)** | `scan`, `continuous_scan`, `simulate`, `parse`, `ocr` | `target_format` (`both`\|`barcode`\|`qr`\|`EAN_13`\|`UPC_A`\|`CODE_128`\|`QR_CODE`), `beep`, `haptics`, `camera_facing`, `uri` (OCR) | `user.scanned_code`, `user.scanned_format`, `user.scanned_type`, `user.scan_status`, `user.scan_timestamp`, `user.ocr_text`, `user.ocr_confidence`, `user.ocr_block_count` |
| `tools://haptics` | **Universal Haptics & Vibration Engine (`hardware.haptics@1`)** | `perform`, `vibrate`, `click`, `heavy`, `tick`, `success`, `warning`, `error`, `stop`, `status` | `pattern` (semantic name), `duration_ms` (10-1000ms), `amplitude` (1-255), `timings` (W3C `[wait, vibrate, …]` waveform array) | `user.haptics_status`, `user.haptics_pattern` |
| `tools://beeper` | **Universal Audio Tone Synthesizer (`hardware.beeper@1`)** | `tone`, `play`, `beep`, `chime`, `stop`, `status` | `frequency_hz`, `duration_ms`, `waveform` (`sine`\|`square`\|`triangle`\|`sawtooth`), `volume` (0-1), `profile` (semantic preset), `sequence` (`freq:ms,…`) | `user.beeper_status`, `user.beeper_frequency` |
| `tools://camera` | **Hardware Camera Bridge (`vision.capture_photo@1`)** | `capture`, `torch_toggle`, `get_status` | `facing` (`back`\|`front`), `resolution` (`1080p`) | `user.camera_capture_uri` |
| `tools://image-manipulation` | **Universal Image Manipulation (`vision.image_manipulation@1`)** | `process`, `smooth`, `adjust_color`, `crop`, `resize`, `threshold` | `op`, `encoding` (`uri`) | `user.processed_image_uri`, `user.image_processing_status` |
| `tools://clipboard` | **System Clipboard Controller (`device.clipboard@1`)** | `copy`, `paste`, `clear` | `op` | `user.clipboard_content` |
| `tools://biometrics` | **OS Biometric Authentication (`auth.biometrics@1`)** | `authenticate` | `prompt` | `user.biometric_authenticated` |
| `tools://crypto` | **Stateless Web Crypto Primitives (`crypto@1`)** | `digest`, `hmac`, `hkdf`, `pbkdf2`, `encrypt`, `decrypt`, `sign`, `verify`, `derive_bits`, `generate_key`, `random`, `random_uuid` | `alg`, `hash`, `key`, `data`, `iv`, `aad`, `salt`, `info`, `iterations`, `length`, `encoding`, `output_encoding` | `user.crypto_status`, `user.crypto_hash`, `user.crypto_mac`, `user.crypto_key`, `user.crypto_ciphertext`, `user.crypto_iv`, `user.crypto_plaintext`, `user.crypto_signature`, `user.crypto_valid`, `user.crypto_bits` |
| `tools://MobileNetV4-small` | **MobileNetV4 Image Classifier (`vision.identify_product@1`)** | `classify`, `detect`, `predict` | `top_k`, `min_confidence` | `user.ai_prediction_label`, `user.ai_prediction_sku`, `user.ai_confidence` |
| `tools://push` | **Background Alerts & Push Notifications (`network.push@1`)** | `send_alert`, `notify`, `send` | `channel`, `priority` | `user.push_notification_id`, `user.push_status` |
| `tools://offline-cache` | **Offline Page & Schema Cache (`storage.offline_cache@1`)** | `cache`, `get_stats`, `clear` | `op` | `user.offline_cache_status`, `user.offline_cached_pages` |
| `tools://realtime-ws` | **Realtime WebSocket / SSE (`network.realtime@1`)** | `connect`, `sse`, `ws`, `wss`, `send`, `read`, `status`, `disconnect` | `url`, `protocol`, `channel`, `headers`, `event`, `last_event_id`, `heartbeat_ms`, `connect_timeout_ms`, `reconnect`, `buffer_size`, `message_var`, `events_var`, `status_var`, `message`, `encoding`, `max_messages`, `allow_cleartext` | `user.realtime_connection_state`, `user.realtime_channel`, `user.realtime_event_count`, `user.realtime_message_count` |
| `tools://net` | **Network Transfer (Ktor) & LAN Hub (`network.transfer@1`)** | `request`, `get`, `post`, `download`, `upload`, `serve`, `stop`, `status`, `share`, `list`, `unshare` | `url`, `method`, `header_*`, `content_type`, `content_base64`\|`body`, `file_path`, `timeout_ms`, `port`, `host`, `label`, `name` | `user.net_status`, `user.net_http_status`, `user.net_bytes`, `user.net_hub_port` |
| `tools://print` | **Bluetooth Printer / POS Bridge (`device.printer@1`)** | `scan`, `pair`, `connect`, `disconnect`, `print`, `status` | `address`, `all`, `discover`, `text`\|`lines`\|`receipt`, `align`, `bold`, `width`, `feed_lines`, `cut` | `user.print_status`, `user.print_device_count`, `user.print_bytes` |
| `tools://code-generate` | **Barcode & QR Code Generator (`vision.generate_code@1`)** | `generate`, `qr`, `barcode`, `render` | `content`, `format` (`qr`\|`datamatrix`\|`aztec`\|`pdf417`\|`EAN_13`\|`UPC_A`\|`CODE_128`\|…), `width`, `height`, `margin`, `ec_level`, `fg_color`, `bg_color`, `encoding` (`uri`\|`base64`\|`both`) | `user.code_status`, `user.code_image_uri`, `user.code_content`, `user.code_format`, `user.code_kind`, `user.code_id`, `user.code_matrix` |
| `tools://codec` | **Generic Text & JSON Codec (`data.codec@1`)** | `base64`, `base45`, `json/validate`, `json/extract`, `json/stringify`, `json/chunk`, `json/assemble` | `text`, `json`, `paths`, `keys`/`values`, `encoding` (`base45`\|`base64`), `max_bytes` (64-500), `max_chunks` (1-32), `chunks` | `user.codec_status`, `user.codec_text`, `user.codec_valid`, `user.codec_values`, `user.codec_json`, `user.codec_chunks`, `user.codec_checksum_ok` |
| `tools://screen` | **Screen: Keep-Awake, Screenshot & Recording (`device.screen@1`)** | `keep-awake`, `screenshot`, `recording`, `status` | `action` (`enable`\|`disable`\|`start`\|`stop`), `level`, `timeout_ms`, `format`, `quality`, `tag` | `user.screen_status`, `user.screen_keep_awake`, `user.screen_recording`, `user.screen_media_uri`, `user.screen_duration_ms`, `user.screen_image_id`, `user.screen_error` |
| `tools://image` | **Host Image Source (camera or picker)** | `source` | `allow_camera` (`true`\|`false`), `uri` | the variable named by `?out=` |
| `tools://files` | **Workspace File Store (`storage.files@1`)** | `list`, `info`, `read`, `write`, `append`, `copy`, `move`, `delete`, `mkdir`, `exists`, `uri` | `op`, `path`, `from`\|`to`, `content`, `encoding` (`utf8`\|`base64`), `recursive`, `pattern`, `limit`, `overwrite` | `user.files_last_uri`, `user.files_last_path`, `user.files_status` |

> **Image source (`tools://image`).** Asks the host for a photo — camera or file picker — and
> reports its uri. A card binds the result with `?out=<variable>`
> (`tools://image/source?out=new_item_image&allow_camera=true`), which writes a card variable
> rather than a `user.*` state variable. It is dispatched by `NativeToolsSuite` without a
> registry schema: the picker belongs to the host, so there is nothing to parameterise.

> **Unified scanner.** The former split tools `tools://scan-barcode` (1D) and `tools://scan-qr` (2D) are replaced by a single `tools://scan` tool that decodes both symbologies by default. `target_format` restricts recognition (`both` by default, or `barcode`/`qr`/an explicit format), and a non-matching code returns `status = "FORMAT_MISMATCH"`. The legacy URIs are still accepted as aliases for backward compatibility.
>
> **OCR lives in the scanner.** Text recognition is the scanner's image-reading mode: call `tools://scan/ocr` (or the `tools://ocr/read` alias) with a `uri` to extract text, confidence, and per-block boxes. The standalone `tools://vectorize/ocr` operation was removed; `tools://embedding/image_text` (alias `tools://vectorize/image_text`) still chains OCR and embedding in one call.
>
> **Code generation (`tools://code-generate`).** The encode-side counterpart to the scanner. It renders any content into a 1D barcode or 2D matrix symbol (QR, DataMatrix, Aztec, PDF417, EAN, UPC, Code 128/39/93, ITF, Codabar) via ZXing `MultiFormatWriter`, writes a PNG into the tenant media sandbox, and returns the module matrix for pure-DivKit rendering. ZXing is a pure-JVM library with no Play Services dependency.
>
> **Fail-closed by contract.** A capability never reports a hardware or network effect it
> did not produce: `print` with no receipt is `FAILED` and with no open socket is
> `UNSUPPORTED`; `realtime-ws/connect` needs a reachable `url` and reports `could not open` otherwise; `codec
> json/validate` answers `INVALID` for a document that does not parse; `offline-cache` stores
> real pages under the app files dir instead of reporting a fixed figure. Every capability in
> this table has a declarative case list — see
> [`docs/tool-cases/README.md`](docs/tool-cases/README.md) — which runs on-device as
> `ToolConformanceTest` and renders as buttons in the playground's tool cards.
>
> **Unopinionated feedback APIs.** `tools://haptics` and `tools://beeper` carry no vendor or SDK coupling: the caller supplies generic parameters (patterns, frequencies, waveforms, volumes, timing arrays, sequences) and the platform chooses the physical implementation. There is no dedicated "POS tone" API — `PosTonePlayer`/`playPosTone` were removed and the haptic entry point is the platform-neutral `triggerHaptic`.
>
> **Generic networking (`tools://net`).** Built on Ktor (CIO engine), it covers both client calls (`request`/`get`/`post`/`download`/`upload`) and an embedded LAN transfer hub (`serve`/`stop`/`status`/`share`/`list`/`unshare`). `serve` starts a Ktor CIO server that hosts a discovery page at `/` and downloadable items at `/file/{id}`, so the same tool powers hubs and Xender-style device-to-device sharing.
>
> **Bluetooth printing (`tools://print`).** Scans bonded and discoverable Bluetooth thermal printers / POS peers (name heuristics: `printer`, `thermal`, `pos`, `rpt`, `goojprt`, `xprinter`, …), bonds (`pair`), opens an RFCOMM SPP socket (`connect`), and writes ESC/POS receipt bytes (`print` with `align`, `bold`, `width`, `feed_lines`, `cut`). On Android 12+ it requires `BLUETOOTH_CONNECT`/`BLUETOOTH_SCAN`; on older releases it falls back to `BLUETOOTH`/`BLUETOOTH_ADMIN`.
>
> **Desktop parity.** The Tauri desktop POS is the same terminal as the mobile apps and mirrors the full inventory above, one Rust module per family in `apps/desktop/src-tauri/src/tools/`: `haptics`, `beeper`+`audio`, `scanner`, `camera`, `vision` (`embed_image`/`identify_product`/`image_manipulation`), `security` (`biometrics`), `crypto` (SHA-2/HMAC/HKDF/PBKDF2/AES-GCM/Ed25519/X25519), `vectorize` (also reached as `embedding`), `session` (`push`/`offline_cache`/`realtime`), `net` (`reqwest` HTTP + in-memory LAN hub registry), `print` (ESC/POS), `code_generate`, `codec` (Base64/Base45 + the JSON transfer codec), `screen` (keep-awake; capture answers `UNSUPPORTED`), `clipboard` and `support`. Device-model inference, camera frames, Bluetooth sockets, screen capture and the hub server socket are platform concerns; the desktop modules reproduce the same observable result shapes so DivKit cards render identically. `every_contract_capability_routes` asserts that every capability and alias in `packages/contract/tools.json` resolves to a handler here, so this list cannot drift from the contract.

---

## 📳 Terminal Tool Architecture & `div-action://` Invocation Contract

The terminal engine implements the zero-trust **Terminal Tool Architecture**:

1. **Globally Versioned Capabilities**:
   - Capabilities are declared and registered with strict version tags (e.g. `hardware.haptics@1`, `hardware.beeper@1`, `vision.scan_code@1`, `crypto@1`).
   - Shorthand aliases (e.g. `device.haptics@1`, `haptics`, `beeper`, `scan`, `tools://haptics`) map to the primary capability handler; legacy ids such as `scan-barcode`/`scan-qr` resolve to the unified `scan` tool.
2. **Action Invocations (`div-action://terminal.tool.invoke`)**:
   - `div-action://terminal.tool.invoke?tool=hardware.haptics@1&pattern=heavy&result_var=haptics_status`
   - Non-blocking, fire-and-forget execution dispatched through `DivActionRouter`.
   - Local state actions are handled by `DivView` before the router: `set_variable`, `array_insert_value`, `array_remove_value`, `array_set_value`, `array_delete_value`, and `div-action://timer?id=<id>&action=start|stop` (which runs the card's `_timers[].tick_actions`).
3. **Four-Way Typed Result Resolution (`ToolResult`)**:
   - `ToolResult.Success(data)`: Operation succeeded; bound into `${result_var}` and `${result_var}_<field>`.
   - `ToolResult.Unsupported(capability, reason)`: Hardware or feature absent on this platform; writes `"unsupported"`.
   - `ToolResult.PermissionDenied(capability, permission)`: Required permission denied; writes `"denied"`.
   - `ToolResult.Failed(capability, message)`: Unexpected runtime failure; writes `"failed"`.
4. **Provenance & Access Control**:
   - `Provenance.Agency`: Full access to administrative, internal, and external capabilities.
   - `Provenance.Publisher`: Restricted strictly to the pre-approved tenant capabilities in `ProvenanceChecker` (`hardware.haptics@1`, `hardware.beeper@1`, `vision.scan_code@1`, `vision.capture_photo@1`, `vision.identify_product@1`, `vision.embed_image@1`, `crypto@1`, `auth.biometrics@1`, `device.clipboard@1`, `network.push@1`, `storage.offline_cache@1`, `network.realtime@1`, `network.transfer@1`, `device.printer@1`, `vision.generate_code@1`, `device.screen@1`).
5. **Unopinionated Platform Haptics & Tones**:
   - Haptics uses Android `Vibrator` / `VibratorManager` with `VibrationEffect.createPredefined` (Android 10+), dual-pulse waveforms (Android 8+), and legacy millisecond one-shots; iOS uses `UIFeedbackGenerator` (`UIImpactFeedbackGenerator`/`UINotificationFeedbackGenerator`).
   - The beeper synthesizes PCM tones (sine/square/triangle/sawtooth) with `AudioToneSynthesizer` on Android and `AVAudioEngine` on iOS. Both degrade gracefully when hardware or permissions are unavailable.

## Multi-Architecture Packaging & R8 Minification

The build produces **3 standalone architecture APKs** + **1 universal APK** + **1 AAB bundle**:

- **`arm64-v8a`**: 64-bit modern Android devices and flagship POS hardware.
- **`armeabi-v7a`**: 32-bit legacy POS terminals and embedded handhelds.
- **`x86_64`**: Modern x86 kiosks, emulators, and ChromeOS devices.
- **`universal`**: Fat APK bundling all 3 ABIs for single-file deployment.

### R8 Minification & High-Speed Tuning

Configured via `apps/android/build.gradle.kts` and `apps/android/proguard-rules.pro`:
- `isMinifyEnabled = true` and `isShrinkResources = true` in `release`.
- Preserves all KotlinX Serialization, SQLDelight/SQLite, DivKit, and crypto reflection.
- `-optimizations !code/simplification/arithmetic,!code/simplification/cast,!field/*,!class/merging/*` prevents excessive obfuscation loops, ensuring fast JIT/AOT warmup and deterministic performance.

### 🛠️ One-Click Zero-Config Build Script (`build-apks.sh`)

The Android app is a self-contained Gradle project under `apps/android`. Run `./build-apks.sh` from that directory to automatically detect and configure the environment (JDK 17/21, Android SDK, Licenses, Keystores, and Gradle wrapper) and build all multi-architecture APKs without manual OS setup:

```bash
cd apps/android

# Build debug APK suite (arm64-v8a, armeabi-v7a, x86_64, universal)
./build-apks.sh

# Build minified production release APKs with R8 and resource shrinking.
# The prod channel encrypts the workspace bundles, so it needs a key:
APEX_WORKSPACE_KEY=$(python3 -c 'import secrets;print(secrets.token_hex(32))') ./build-apks.sh --release --channel prod

# Build both debug and release suites into a custom directory
./build-apks.sh --all --output-dir ./my-apks

# `--channel dev|prod|both` (default both) narrows the build; releases publish prod only,
# because the dev channel ships plaintext workspace JSON on purpose.
```

Artifacts are automatically harvested to `./dist-apks/` with a verified `checksums.sha256` manifest.


