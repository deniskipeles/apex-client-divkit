# Dev Guide — POS/SQLite/DivKit fixes and realtime channels

Status: implemented. Everything below is in the tree, with the tests that pin it. The
`apex_tools_test` workspace no longer exists (it was dropped); the same conformance table
now drives `acme_pos`.

---

## Part 1 — POS, SQLite and DivKit bugs

Four bugs, all confirmed from the screenshots. They share one root cause family: a value
crosses the JSON → SQLite → DivKit boundary and loses its type.

### 1.1 Numeric barcode lookup missed the catalog

`resolveJsonExpressions` coerces short digit-only literals into numbers, so a 13-digit
EAN (`6161105421405`) reached `db.query` as a JSON number while `records.data` held a
string. SQLite's `INTEGER = TEXT` is false, so the scan reported *Not in catalog*.

| Fix | Where |
| --- | --- |
| Coerce incoming `data` to the declared field types before validation/serialisation | `engine/db/ApexKitDatabaseEngine.kt` (`coerceDataToSchema`, called from `insertRecord` / `updateRecord`) |
| Legacy rows already stored as numbers still match: `lookup` retries with a text comparison | `engine/db/SchemaOps.kt` |
| Cards treat `sku` as text even when the stored JSON is a number | `apex-kiosk` card (`scannedItemCard`, generated into `demo/owner_pos`) |

`resolveJsonExpressions` itself is untouched — `DemoCardRenderTest.longNumericIdentifierReachesTheActionAsText`
depends on its current behaviour for action payloads.

Pinned by `PosDataIntegrityTest` — `digit-only barcode is stored and read back as text`,
`scan lookup resolves a barcode that was written as a number`, `scan lookup still finds a row
written before types were coerced` — and
`OwnerPosCardRenderTest.quickItemWithANumericSkuOffersAddAndNeverRemove`.

### 1.2 A 20-digit barcode came back as `E19` scientific notation

`QueryEngine.executeSql` read every column with `cursor.getString(i)` and re-guessed the
type, so a `TEXT` barcode beyond `Long.MAX_VALUE` fell through `toDoubleOrNull()` into
`8.92540213742479E19`.

* `SqlCursor.getValue(index): Any?` — a default method so a caller can keep SQLite's native
  value.
* `RowCursor.getValue` returns the stored `Long` / `Double` / `String` / `ByteArray` / null.
* `QueryEngine.executeSql` maps that value straight to a `JsonPrimitive`, parsing JSON only
  when the text really is an object or array.

`INTEGER`/`REAL` columns stay numbers (`stock`, `price`, `total`), `TEXT` stays exact.

### 1.3 `Remove` rendered on `Cart (0)` — both buttons visible

Three separate type leaks:

1. `SduiCustomBlocks.rowVariable` promoted any ≤15-digit value to a DivKit `integer`, so a
   numeric `item.sku` became an `IntegerVariable`.
2. `pos-card.ts` built `'"sku":"' + item.sku + '"'`; in DivKit 33.13 `String + Integer` is a
   runtime error, so the visibility expression failed and both buttons fell back to
   `visible`.
3. `parseJsonListVariable` flattened every primitive to `v.content` (a `String`), erasing
   number/string/boolean.

Fixes: `rowVariable` emits `integer`/`number`/`boolean` only for real `Number`/`Boolean`
values and `string` otherwise; `parseJsonListVariable` preserves the primitive type;
`pos-card.ts` wraps the comparison in `toString(item.sku)`. The scan banner is reset by
`Clear` and by the handoff (`Charge`) actions, and `pos_add_status` shows
`user.engine_error` instead of `Added …` when the insert failed.

Pinned by `OwnerPosCardRenderTest` (Add visible, Remove `gone` at `Cart (0)`).

### 1.4 `Unique constraint violation on collection 'order_lines'`

`order_lines` declares no unique field, so the violation came from infrastructure:

* `resolveRecordId` drew ids from `_record_id_sequence`, which can lag `MAX(CAST(id AS
  INTEGER))` after a migration or an explicit numeric insert → `records.id` primary-key
  clash. It now probes the candidate id and re-syncs the sequence from the highest numeric
  id.
* `ensureIndexes` reconciles `sqlite_master` as well as `_applied_indexes`, so an orphaned
  `idx_u_*` / `idx_c_*` / `idx_n_*` from an older schema layout is dropped even when the
  bookkeeping table never saw it.
* `WorkspaceProvisioner.ensureTenantSchemaAndSeed` runs `ensureIndexes` on every launch, not
  only when a collection is missing.
* `translateConstraintError` now carries SQLite's own message, so the next report names the
  failing index.

Pinned by `PosDataIntegrityTest` — `append child survives a unique index the schema no longer
declares`, `a generated id never collides with a row that already holds it`.

---

## Part 2 — `tools://realtime/{sse,ws,wss}`

Full implementation on **Ktor 3.3.1 CIO**, one instance per process.

### 2.1 Why CIO

`src/main/AndroidManifest.xml` does not enable `usesCleartextTraffic`, and
`network_security_config.xml` cannot express `192.168.0.0/16`. OkHttp (4.10.0, shared with
`SyncEngine`) consults `NetworkSecurityPolicy`, so a prod build cannot open `ws://192.168.1.20`.
CIO opens raw sockets and never asks the platform, so the app keeps cleartext off globally
while the tool enforces its own LAN policy.

Dependencies added in `apps/android`:

```toml
ktor-client-websockets = { group = "io.ktor", name = "ktor-client-websockets", version.ref = "ktor" }
ktor-server-websockets = { group = "io.ktor", name = "ktor-server-websockets", version.ref = "ktor" }
ktor-server-sse        = { group = "io.ktor", name = "ktor-server-sse",        version.ref = "ktor" }
```

`ktor-client-websockets` is an `implementation` dependency; the two server artifacts are
`testImplementation` only (the loopback tests host a real endpoint).

### 2.2 Shape

`engine/tools/impl/RealtimeTool.kt` — `network.realtime@1`, aliases `realtime-ws`,
`realtime_ws`, `network.realtime`, `realtime`, `ws`, `wss`, `sse`, `socket`.

| Operation | Behaviour |
| --- | --- |
| `connect` / `open` | `protocol` = `auto` (from the scheme) / `sse` / `ws` / `wss`; starts the reader job |
| `sse` / `subscribe` / `stream` | `connect` forced to SSE |
| `ws` / `wss` | `connect` forced to that transport |
| `send` | text or `encoding=base64` binary frame; SSE refuses |
| `read` | drains the bounded buffer (`events_json`, counters) |
| `status` | state, transport, url, counters, last message/event/id/error, channel list |
| `disconnect` / `close` | cancels the reader, closes the socket, drops the channel |

Reader job: bounded `ArrayDeque` (`buffer_size`, default 50), counters, `last_*` fields, and
optional `message_var` / `events_var` / `status_var` pushes. Scoped names (`user.*`) go
through `EngineStateBridge`; card-local names go through `CardVariableSink` on
`Dispatchers.Main`. SSE also honours `event` (filter), `last_event_id` (`Last-Event-ID`),
`heartbeat_ms` (idle watchdog) and `reconnect` (250 ms → 5 s backoff). Channels are keyed
`"$workspaceId:$channel"`, and `disconnectWorkspace()` — called from
`EngineRouter.handleClearAll()` — closes a tenant's channels.

### 2.3 Cleartext policy

`RealtimeUrlPolicy.refusal(endpoint, isProd, allowCleartext, resolve)`:

* `wss://` / `https://` — always allowed.
* dev build — any cleartext host (the dev manifest already allows cleartext).
* prod build — cleartext needs `allow_cleartext=true` **and** every resolved address to be
  loopback, RFC1918, link-local or IPv6 ULA. One public answer refuses the call (DNS
  rebinding guard).

### 2.4 Cross-platform

| Platform | Implementation |
| --- | --- |
| Android | `RealtimeTool` (CIO, SSE + WS + WSS, reader jobs, DivKit pushes) |
| dev-server | `server/utils/tools/impl/realtime.ts` — SSE over `fetch` body streaming, sockets over Node's global `WebSocket`; same refusals (`could not open`, cleartext gate) |
| desktop | routed; answers `UNSUPPORTED` with the mirrored result keys — the Rust build bundles no WebSocket client |
| iOS | `URLSessionWebSocketTask` + `URLSession.bytes(for:)` line parser, same policy (`RealtimeHostPolicy`) — compiled only on a macOS/Swift toolchain |

### 2.5 Conformance and demo

* `apps/dev-server/tests/tools/definitions.ts` + `expectations.ts` — eight cases covering all
  eight operations (missing url, dead `ws`, dead `wss`, dead `sse`, send/read/disconnect
  while disconnected, status with no channels). Regenerated with `pnpm toolcases:build`.
* `acme_pos` card `src/cards/realtimeWs.ts` — Connect SSE, Connect WS, Read, Send, Status,
  Disconnect, with `@{user.realtime_*}` readouts declared in `hub.ts`.
* Docs: `docs/tools/realtime-ws.md`, the `tools://*` table in `README.md`, and
  `docs/tools/README.md`.

---

## Part 3 — Verification checklist and commands

### 3.1 Tests added

**POS / DB / DivKit** (`apps/android/src/test/java/com/example/`):

| Test | Pins |
| --- | --- |
| `PosDataIntegrityTest.digit-only barcode is stored and read back as text` | a 13-digit and a 20-digit barcode stay `TEXT` through insert + read |
| `PosDataIntegrityTest.scan lookup resolves a barcode that was written as a number` | the numeric-literal path still matches |
| `PosDataIntegrityTest.scan lookup still finds a row written before types were coerced` | legacy rows keep working |
| `PosDataIntegrityTest.append child survives a unique index the schema no longer declares` | orphan `idx_u_*` no longer breaks `append_child` |
| `PosDataIntegrityTest.a generated id never collides with a row that already holds it` | `_record_id_sequence` resync |
| `OwnerPosCardRenderTest.quickItemWithANumericSkuOffersAddAndNeverRemove` | Add visible / Remove `gone` with a numeric SKU at `Cart (0)` |

**Realtime** (`apps/android/src/test/java/com/example/RealtimeToolTest.kt`):

| Test | Pins |
| --- | --- |
| `devBuildMayReachAnyCleartextHost` | dev policy |
| `prodBuildNeedsTheCleartextOptIn`, `prodBuildAllowsLanAndRefusesPublicHosts` | prod policy |
| `onePublicAddressIsEnoughToRefuseADnsRebind` | mixed DNS answer |
| `secureSchemesAreAlwaysAllowed`, `lanAddressClassification`, `unsupportedSchemeIsNotAnEndpoint` | endpoint parsing |
| `websocketConnectsSendsAndReadsThroughTheSharedChannel` | loopback WS echo: connect, read, send, read, disconnect, send-after-close fails |
| `sseCollectsEventsWithIdsAndRefusesSend` | loopback SSE: `event:`/`id:` parsing, `send` refused |
| `streamPushesTheConfiguredVariables` | `message_var` / `status_var` reach `EngineStateBridge` |
| `statusReportsTheChannelAndClearAllDropsIt` | status shape and `disconnectWorkspace` |
| `connectToAClosedPortFailsInsteadOfPretending` | fail-closed connect |

`ToolConformanceTest` drives the eight declarative cases; `serverTools.test.ts` covers the
dev-server SSE round trip, the cleartext refusals and the dead-socket path.

### 3.2 Commands

```bash
# generators + audits
pnpm toolcases:build && pnpm toolcases:check
pnpm workspaces:build && pnpm workspaces:check
pnpm schemas:check

# JS suites
pnpm test:dev-server
pnpm test:web

# Android (dev channel is the default test target)
cd apps/android
./gradlew testDevDebugUnitTest
```

`testProdDebugUnitTest` and `assembleProdRelease` are not covered here: the prod channel
needs `APEX_WORKSPACE_KEY` and the R8 pass is a separate, longer job.

### 3.3 Known gaps

* Desktop and iOS realtime are **not** transport implementations: the desktop refuses and
  the iOS code is written against `URLSessionWebSocketTask` but has not been compiled in this
  environment (no Swift or Rust toolchain here).
* `heartbeat_ms` is an SSE idle watchdog; WebSocket pings stay at the client-wide 20 s.
* `reconnect` applies to SSE only. A WebSocket that drops reports `CLOSED` and stays closed.
