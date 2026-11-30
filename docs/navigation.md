# Card navigation (`nav://`, `sheet://`) and `DivNavigationHost`

Cards move between screens with two URL schemes. The navigation layer parses them, keeps a
pointer stack of card ids, and renders the active card — plus an optional bottom sheet — as
DivKit roots. `DivNavigationHost` is the Android (Compose) host for that layer; the web and
desktop shells use `DivNavigationContainer`, and iOS uses the same router over UIKit.

- [Schemes](#schemes)
- [Where the code lives](#where-the-code-lives)
- [Data model](#data-model)
- [`DivCardNavigator`: stack + LRU](#divcardnavigator-stack--lru)
- [`NavigationRouter`](#navigationrouter)
- [`DivNavigationHost`](#divnavigationhost)
- [Current wiring on Android](#current-wiring-on-android)
- [Tests](#tests)

---

## Schemes

| Action URL | Parsed op | Effect |
| :--- | :--- | :--- |
| `nav://push?id=<cardId>` | `NavOp.Push` | Push a card; it becomes active |
| `nav://pop` | `NavOp.Pop` | Drop the top card; the one below becomes active |
| `nav://replace?id=<cardId>` | `NavOp.Replace` | Swap the top card in place |
| `nav://reset?id=<cardId>` | `NavOp.Reset` | Clear the stack; the card becomes the only entry |
| `sheet://present?card_id=<cardId>` | `NavOp.SheetPresent` | Present the card in a bottom sheet |
| `sheet://dismiss` | `NavOp.SheetDismiss` | Dismiss the sheet |

The grammar is pinned by `packages/contract/fixtures/navigation/v1/*.json` and parsed
identically on all four platforms, so a card written against the dev server navigates the same
way on a handset:

```json
{ "log_id": "open_inventory", "url": "nav://push?id=owner_inventory" }
```

```json
{ "log_id": "open_refund", "url": "sheet://present?card_id=refund_confirm" }
```

Parsing rules worth knowing:

- The scheme and host are case-insensitive; parameter names are not (`id` for `nav://`,
  `card_id` for `sheet://`).
- A missing or empty parameter makes the URL unparseable — `sheet://present` alone is `null`,
  not a sheet with a blank id.
- `nav://pop` and `sheet://dismiss` take no parameter; trailing query strings are ignored.
- Values are percent-decoded (UTF-8); a malformed escape falls back to the raw text rather than
  throwing.

## Where the code lives

| Piece | Android | iOS | Web / desktop |
| :--- | :--- | :--- | :--- |
| URL parser | `engine/navigation/NavigationUrlParser.kt` | `Sources/Engine/Navigation/NavigationUrl.swift` | `packages/pos-ui/src/navigation/parseNavigationUrl.ts` |
| Stack + LRU | `engine/navigation/DivCardNavigator.kt` | `Sources/Engine/Navigation/DivCardNavigator.swift` | `packages/pos-ui/src/navigation/DivCardNavigator.ts` |
| Router | `engine/navigation/NavigationRouter.kt` | `Sources/Engine/Navigation/NavigationRouter.swift` | `packages/pos-ui/src/navigation/handleAction.ts` |
| Card registry | `engine/navigation/CardRegistry.kt` | `Sources/Engine/Navigation/CardRegistry.swift` | `packages/pos-ui/src/navigation/CardRegistry.ts` |
| Host | `engine/navigation/DivNavigationHost.kt` | UIKit host in the app target | `DivNavigationContainer.tsx` |

## Data model

`CardEntry(id, data)` is one stack entry. `data` is the **parsed** `JsonObject`, not a JSON
string, so pushing, popping and replacing are pointer moves — no re-parse, no copy.

`CardRegistry` maps a card id to that parsed payload. Cards travel by id through the schemes,
never as inline JSON, which is what lets a sheet and a stack entry share one payload by
reference. Two lookup spellings resolve to the same card:

- `CardRegistry.register("tool_scanner", json)` then `card("tool_scanner")` — the host's
  `tool_<file>` convention used by `DemoCardRepository.toolCardId`.
- `card("scanner")` also resolves, because a dev-server authored hub links cards by file name
  (`nav://push?id=local_db`). Without that fallback such a link is a silent no-op.

The registry is process-wide and `@Synchronized`; it is cleared when the workspace changes
(`SduiEngineViewModel` registers every card of the incoming schema, then resets the stack).

## `DivCardNavigator`: stack + LRU

A `MutableList<CardEntry>` plus an index into it, and a separate `ArrayDeque` LRU of ids.

| Operation | Stack effect | LRU effect |
| :--- | :--- | :--- |
| `push(entry)` | Appends, becomes current | Entry touched |
| `replace(entry)` | Overwrites the current slot | Entry touched |
| `reset(entry)` | Clears, entry is the only one | LRU cleared, entry touched |
| `pop()` | Drops the top, index moves down | New current touched; no-op at index 0 |

`liveCardIds` is the LRU filtered to ids still on the stack: the ids a host should keep
composed, oldest first, never more than `cacheLimit` (default 8). Eviction rotates rather than
drops when the oldest id is the visible one, so **the active card is never evicted**. An evicted
card keeps its stack entry; popping back to it touches it again and it re-enters the composition
with fresh state.

The class carries no Compose or Android imports, so all of the above is unit-tested on the JVM.

## `NavigationRouter`

`handle(url)` parses the URL and applies it. Contract:

- Returns `false` for any URL the navigation layer does not own, so a caller can fall through to
  `EngineRouter` (that is how one action handler serves both `nav://` and `tools://`).
- Returns `true` for an owned URL even when the target id is unknown. An unresolvable id is a
  silent no-op — a card that links a missing screen does not crash the terminal.
- Fires `onChange` after any stack mutation (`push`/`pop`/`replace`/`reset`), and
  `onSheetPresent(id, data)` / `onSheetDismiss()` for the sheet ops. Sheets deliberately do not
  mutate the stack.

## `DivNavigationHost`

```kotlin
DivNavigationHost(
    initial = listOf(CardEntry(hubId, CardRegistry.card(hubId)!!)),
    modifier = Modifier.fillMaxSize(),
    cacheLimit = 8,
)
```

### Rendering model

Every live card id gets its own `DivView` in one full-size `Box`. Only the active card is
opaque (`alpha(1f)`); the rest are `alpha(0f)` but stay in the composition tree, so scroll
offsets, field focus and in-flight animations survive a push/pop. Inactive cards are ordered
first so the active card is drawn and hit-tested on top.

### Sheets

A presented sheet is a **second DivKit root** — a Material3 `ModalBottomSheet` over the canvas —
rendering the same payload `CardRegistry` holds. It is not a stack entry: the card underneath
stays active, `nav://pop` does not dismiss it, and presenting again replaces it. Both roots read
and write the same variables through `EngineStateBridge`.

### Recompose trigger

`DivCardNavigator` has no observable state, so the host keeps a `version` counter bumped from
`NavigationRouter.onChange` and re-derives the active id and live ids on each bump. `remember`
without keys means `initial` and `cacheLimit` are read once — changing them later has no effect;
change the composable's `key` at the call site to restart.

### Action routing

`onAction` forwards the URL only, dropping the payload, and non-navigation URLs are dropped
because `NavigationRouter.handle` returns `false`. The host is for a card tree that navigates.
A host that also invokes tools must route through the engine (see below).

### Caveats

- `alpha(0f)` affects drawing only. Invisible cards are still measured, still run their effects,
  and can receive touches wherever the active card does not consume them.
- A stack id or sheet id with no `CardRegistry` entry renders nothing, silently.
- No `BackHandler`: a card that wants to pop must emit `nav://pop` itself.
- The navigator is not thread-safe — compose and mutate it on the main thread. The registry is
  `@Synchronized`, so registering from a background loader is safe.
- Every live card is a full-size DivKit renderer. `cacheLimit` is the knob that bounds that cost.

## Current wiring on Android

`DivNavigationHost` is **not mounted by the app**. `PosTerminalTab` hosts the active card in
`EngineScreen` and the sheet in its own `ModalBottomSheet`, with `SduiEngineViewModel` owning
`DivCardNavigator`, `CardRegistry` and `presentedSheetCardId`, and every card action going
through `dispatchDivKitActionAwait(url, payload)` — which reaches `EngineRouter` for tools and
`NavigationRouter` for navigation. That single dispatch path is why the live app can do both,
and why the standalone host (navigation only) is not the app shell yet.

The web and desktop shells do mount the equivalent container:

```tsx
<DivNavigationContainer initial={initial} bridge={NoopToolBridge} />
```

## Tests

| Test | Pins |
| :--- | :--- |
| `contract/NavigationContractTest.parseFixturesMatchExpected` | All six URLs against `packages/contract/fixtures/navigation/v1`; drift on any platform fails the build |
| `contract/NavigationContractTest.parameterlessOpsCarryNoCardId` | `pop` / `sheet-dismiss` encode without a `cardId` |
| `contract/NavigationContractTest.unresolvableAndForeignUrlsReturnNull` | Missing parameters and non-navigation schemes parse to `null` |
| `contract/NavigationContractTest.routerPushResolvesThroughRegistry` | A pushed id resolves via `CardRegistry` into the stack |
| `contract/NavigationContractTest.routerPushUnknownCardIsSilentNoOp` | An unknown id mutates nothing and still reports `true` |
| `contract/NavigationContractTest.routerIgnoresForeignUrls` | Non-navigation URLs report `false` so the caller can fall through |
| `contract/NavigationContractTest.navigatorViewCacheEvictsBeyondLimitAndProtectsVisibleCard` | LRU cap and the "never evict the visible card" rule |
| `SheetAndRollbackTest` | `sheet://` parses, the demo hub links the sheet card, the view model presents and dismisses it |

Run them with:

```bash
cd apps/android && ./gradlew testDevDebugUnitTest --tests '*NavigationContractTest' --tests '*SheetAndRollbackTest'
```
