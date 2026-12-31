# Workspace packages

A workspace is data, not Kotlin. Everything the app renders for a tenant — the hub card, every
tool card, the collection schema, seed rows and any custom icons — lives in one package.

```
demo/<workspace-id>/
  workspace.json          # manifest: identity, capabilities, urls, card order, collections
  card.json               # hub DivKit document (declares every user.* variable)
  tool_catalog.json       # hub catalog entries (nav://push links)
  tools/<card>.json       # one DivKit document per screen
  collections/*.json      # ApexKit collection schemas + "seed" rows
  icons/icons.json        # optional: {"icon_name": "icon_name.png"} + the image files
demo/workspaces.json      # index of packaged workspace ids
```

`workspace.json`:

| field | meaning |
| --- | --- |
| `format` | `apex.workspace/1` |
| `id` | tenant id; must equal the folder name and match `[a-z0-9_]{2,40}` |
| `title`, `subtitle`, `terminal`, `accent` | launcher + header identity |
| `mode` | `HYBRID` (default), `ONLINE`, `OFFLINE` |
| `capabilities` | base capability ids for the workspace |
| `tools` | `WorkspaceToolPermissions` flags (`hapticVibration`, `cameraBarcodeScanner`, …) |
| `urls` | `tunnel`, `lan`, `client_id` |
| `unread` | seeded notification badge |
| `hub`, `catalog` | file names inside the package |
| `cards` | `{ "dir": "tools", "order": ["local_db", …] }` |
| `collections` | `{ "dir": "collections", "files": [...] }` (the loader also unions `index.json`) |
| `icons` | optional path to the icon manifest |
| `access` | optional offline licence (`issuedAt`, `expiresAt`/`ttlDays`/`ttlHours`, `pinnedAppIds`) |

Collections may carry `"seed": [ { …row… }, … ]`. The rows are inserted the first time the
collection is created, so a workspace ships populated with no Kotlin seeding.

## Offline licence (`access`)

A workspace without an `access` block is open and permanent — every workspace shipped before
the block existed keeps working unchanged. The block is enforced on the handset with no network:

```jsonc
"access": {
  "issuedAt": 1769817600000,          // epoch ms or ISO-8601 ("2026-01-31T00:00:00Z")
  "ttlDays": 30,                      // or "expiresAt": "2026-03-01T00:00:00Z"
  "pinnedAppIds": ["app_9f3c…"]       // empty/absent = any device
}
```

- `engine/workspace/WorkspaceAccessPolicy` parses the block and returns `Granted(expiresAt?)`,
  `Expired`, `WrongDevice` or `Unreadable`. Expiry is compared against a **monotonic watermark**
  (the newest wall clock the install has seen, persisted in `apex_workspace_access`), so moving
  the device clock backwards does not revive an expired key.
- A workspace whose licence does not hold renders `engine/workspace/WorkspaceAccessPage`
  instead of its hub: a standalone DivKit document built from the spec, showing the reason, the
  licence date and this install's `appId` (the value an operator needs to reissue a pinned key).
  The bundle's cards, collections and `seed_ops` are never rendered or run.
- `apps/dev-server` stamps the block into a hosted `.bin` per request:
  `/api/workspaces/<slug>/workspace.bin?ttlDays=1&pinnedAppIds=app_…` (comma-separated or
  repeated). A static bundle carries whatever `workspace.json` declares.

Because the licence travels inside the AES-GCM-sealed `APXW` container, changing it requires
`APEX_WORKSPACE_KEY` — the same secret that protects the workspace itself.

## Card actions: `is_enabled` vs `when`

A card's `actions` list is a program: an earlier action writes a value the next one reads (scan
→ look up the code → append the line). An action can be conditional in two ways, and they are
not interchangeable:

- **`is_enabled`** is DivKit's. DivKit evaluates it **before** it calls the app's handler, so it
  only sees values the operator already holds — a form field, a tab, a stored preference. It is
  the right guard for "this button is disabled until the form is filled".
- **`when`** is the payload-level guard. The engine resolves it **at dispatch time**, after the
  previous action in the same chain has run, so it can depend on what that action produced:

  ```jsonc
  {
    "log_id": "pos_scan_auto_append",
    "url": "local-db://op/db.append_child",
    "payload": {
      "when": "@{owner.scan_found && owner.scan_add == 'auto'}",
      "collection": "order_lines",
      …
    }
  }
  ```

  A false `when` answers `Skipped`: nothing runs, no output is mapped and no error is raised.
  The key never reaches the op.

An `is_enabled` that reads a variable written earlier in the same list by a **URL action**
(`local-db://`, `tools://`, …) is always false at tap time: DivKit drops the action and the
engine never sees it. `tools/ios_ui_debug/tests/test_workspace_bundles.py` fails the bundle when
one appears. A typed `set_variable` is different — DivKit applies it synchronously, so guarding
on it works.


## Build channels

| channel | ships | runtime imports |
| --- | --- | --- |
| `dev` | plaintext `demo/<id>/*` JSON | allowed |
| `prod` | `assets/demo/<id>/workspace.bin` only | refused |

```bash
./gradlew assembleDevDebug
./gradlew assembleProdDebug -PapexWorkspaceKey=<64 hex chars>
# or export APEX_WORKSPACE_KEY
```

`encryptWorkspaces` (`buildSrc/src/main/kotlin/EncryptWorkspacesTask.kt`) packs each folder into
one JSON bundle — `{format, manifest, hub, catalog, cards, collections, icons}` — gzips it and
seals it with AES-256-GCM:

```
"APXW" | version (1) | nonce (12) | AES-256-GCM(gzip(bundle JSON))
```

The key never lives in the repository. A production build without a key fails at configuration
time, and the app refuses to start a prod workspace without one, so plaintext can never be
silently used as a fallback.

## Dev authoring (in the app)

The launcher's dev-only toolbar button (`top_bar_dev_tools_button`, dev channel only) opens
**Workspace packages**:

* **Load DivKit card JSON** — pick a `.json` document; it is validated (`type`/`card`) and
  appended to the selected workspace's card order.
* **Load collection schema JSON** — one collection or a `{"schema":{"collections":[…]}}`
  package; written to the workspace and added to `collections/index.json`.
* **Load icon pack (.zip)** — `icons.json` plus image files; stored as base64 PNG/JPEG for the
  runtime icon registry.
* **Unload** — deletes the imported copy under `filesDir/workspaces/<id>`; the packaged
  workspace is used again.

Imports are materialised as a full copy of the packaged workspace, so the APK's own resources
are never mutated. `DemoCardRepository` prefers the imported copy (hub, catalog, cards,
variables), and `SduiEngineViewModel.reloadWorkspacePackages()` republishes the list, the card
stack and the icons.

### Pulling a workspace from the dev-server

`apps/dev-server` serves the same bundle it publishes as static files, live from `workspaces/**`,
under `<origin>/api/workspaces`:

| route | answer |
| --- | --- |
| `GET /api/workspaces`, `/api/workspaces/index.json` | `{ count, workspaces: [{ slug, manifestId, title, subtitle, cardCount, … }] }` |
| `GET /api/workspaces/<slug>/index.json` | `{ format, manifest, hub, catalog, collections, cards, order }` |
| `GET /api/workspaces/<slug>/workspace.bin` | `APXW` container; 404 unless `APEX_WORKSPACE_KEY` is set |
| `GET /api/workspaces/<slug>/share` | `{ url, binUrl, encrypted, qr: { svg, dataUrl } }` |

`<slug>` accepts the dev-server slug (`owner-pos`) or the manifest id (`owner_pos`).

Three ways to install it on a handset, all ending in `filesDir/workspaces/<id>`:

1. **Scan QR** in the dev tools dialog — the workspace view's *About* tab renders the QR
   (`uqr`) for the URL the browser used, so open the dev-server through the workstation's LAN
   address. `DevWorkspaceImport.importShareLink` normalises the scanned text
   (`WorkspaceShareLink`), follows a `share` document once and imports the bundle under the id
   it carries.
2. **Share link** — paste any of the URLs above into the same dialog.
3. **Browse** — `DevWorkspaceImport.parseCatalogue` + `importFromUrl` for the packaged-style
   static layout.

`APEX_WORKSPACE_KEY` (64 hex chars, base64 or any passphrase — `WorkspaceCipher.keyFrom`) also
publishes `workspace.bin`, which is the path `⋮ → Update workspace` prefers over `index.json`.
`server/utils/workspaceBin.ts` mirrors `WorkspaceCipher.kt` byte for byte;
`apps/android/src/test/resources/workspaces/owner_pos.apxw` is a blob it produced and
`WorkspacePackageTest` decrypts it, so a format drift fails a test on both sides.

## Apex Kiosk workspace

`demo/apex_kiosk` is the POS kiosk: four cards on one design system.

| card | flow |
| --- | --- |
| `kiosk_customer` | live catalog → order lines (qty steppers, remove + undo) → totals → `Submit order` (locks the draft) |
| `kiosk_owner` | new/reopen receipt, add and remove lines, close receipt, receipt QR chunk carousel, review submitted customer orders |
| `kiosk_transfer` | build a QR chunk set from the persisted order, walk chunks, scan/inject them, assemble and verify the checksum |
| `kiosk_lan` | start/stop the LAN hub, share/unshare the order payload, list shares, fetch `/list` |

Invariants are pinned by `KioskCardContractTest` (declared variables, empty states, required
buttons, line-row fields, no storage vocabulary in user-facing copy) and by the render+click
tests in `DemoCardRenderTest`, so a card that stops rendering or loses a button fails the build.
