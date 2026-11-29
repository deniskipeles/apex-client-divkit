# ADR 0001 — The Android renderer must be DivKit, not a reimplementation

- **Status:** Proposed — for review, nothing merged
- **Date:** 2026-11-28
- **Deciders:** repository owner
- **Scope:** `apps/android` (renderer), `packages/pos-ui` (preview), `apps/dev-server` (authoring)
- **Supersedes:** the implicit decision that Android renders DivKit JSON with its own interpreter

## 1. Context

### 1.1 The intended architecture

Stated by the owner, and the reason this ADR exists:

> Add custom navigation, tools, sheet, icons, local-db actions, a custom navigation container,
> charts and anything generic DivKit does not offer. **The core renderer stays DivKit** — it
> draws the cards and supplies the numeric functions — with a synced TypeScript JSON builder
> for type safety.

In other words: DivKit owns the JSON model, layout, styling, expressions and numeric
semantics. This repository owns only the extension points.

### 1.2 What actually exists

| Surface | Renderer | Evidence |
| --- | --- | --- |
| **Android app** | **Hand-written Compose interpreter** | no `com.yandex.div:*` in `apps/android/build.gradle.kts`; `DivKitMultiplatform.kt` reads `node["text"]`, `node["font_size"]`, then `evalExpr(...)` |
| iOS app | Official DivKit SDK | `import DivKit`, `EngineCompositeCustomBlockFactory: DivCustomBlockFactory` |
| Web dashboard | Official `@divkitframework/react` ^2.0.0 | `packages/pos-ui/package.json` |
| dev-server, standalone schemas | Official `@divkitframework/divkit` ^33.10.0 | `apps/dev-server/package.json` |
| dev-server, workspaces | Browser port of **our** Android interpreter | `packages/pos-ui/src/android-runtime/` |

The deviation is Android-only, and Android is the original variant — so the two correct
implementations (iOS, web) are the *newer* ones, and the preview imitates the fork rather than
the library. That inversion is the root cause of this week's kiosk defects: the browser and the
handset agreed with each other because they are the same code, and both disagreed with DivKit.

### 1.3 Size of the fork

| Piece | Files | LOC |
| --- | --- | --- |
| Compose interpreter | `DivKitMultiplatform.kt`, `DivKitChartRenderer.kt`, `DivKitExpression.kt`, `DivKitBitmapNode.kt` | **2,721** |
| Browser port | `packages/pos-ui/src/android-runtime/*.ts` (11 files) | **3,699** |
| …of which the data plane | `memoryDb.ts` | 882 |
| Authoring vocabulary | `vocabulary.ts` + generated `packages/divkit-subset/schema.json` | 212 + generated |

DivKit's standard node set (`container`, `text`, `image`, `gallery`, `grid`, `state`,
`separator`, `input`, `custom`) is reimplemented from raw JSON. Roughly 20 further block names
are ours and are legitimately custom: `json_list`, the chart family
(`sdui_chart`/`bar`/`line`/`area`/`donut`/`pie`), `qr_controls`, `scan_chips`, `progress_ring`,
`toast`, `form_modal`, `bottom_sheet`, `camera_viewfinder`, `inline_banner`, `fab`, `segmented`,
`bottom_tabs`, `sticky_footer`, `text_field`, `button`.

### 1.4 What the fork has already cost

Defects observed on a real device and reproduced statically, all of them
"the preview is fine, the handset is not":

1. **`1 + 1 = 11`.** `DivKitExpression.add()` concatenates when *either* operand is a `String`,
   so one tap on the quantity stepper turned `1` into `11`. Upstream expressions are typed
   (`Int`/`Double`/`Str`); the card had to be rewritten as `item.quantity * 1 ± 1`.
2. **Layout semantics diverge.** Our `Column` only distributes vertical weight inside a
   `fixed`-height container, so a `weighted(1)` child on a `match_parent` page collapses to zero
   height; the checkout sheet rendered blank until the card was restructured. The limitation is
   written into the renderer as a comment ("vertical weights only resolve against a bounded
   height") — which is the tell: we are documenting DivKit's behaviour instead of inheriting it.
3. **A binding convention nobody else has.** `doc.pack` returns `chunks_json` as a String, so
   nothing populated the `Array` variable and `getArrayString(owner.qr_chunks, …)` always
   returned `""` — no QR ever rendered. The `String → Array` output-mapping rule is ours alone.
4. **Numeric-literal coercion.** `resolveJsonExpressions` needed `isSafeNumericLiteral` so a
   60-digit Signal safety number is not parsed as a `Double` and rounded into a `MISMATCH`.
5. **Unknown input is silent.** An unknown node type renders *nothing*; an unknown operation is
   answered `Unknown operation` at runtime, not at authoring time. This required us to build our
   own validator (`validate.ts`), our own JSON schema (`divkit-subset/schema.json`, generated
   from *our* vocabulary) and, this week, our own device-surface audit — i.e. we re-created
   DivKit's schema validation because we no longer had it.
6. **The type-safety goal is not met either.** The builder *is* the official
   `@divkitframework/jsonbuilder`, but `expression()` returns `string` where jsonbuilder expects
   `DivExpression`, so `tsc --noEmit` reports 14 `Type 'string' is not assignable to
   'DivExpression | DivVisibility'` errors and `blocks.ts:20` casts deliberately ("jsonbuilder
   wants DivVisibility, cards carry strings").

Current static defect inventory across the four generated workspaces (audit run this week,
verified line by line against `EngineRegistry` and the tool implementations):

| Class | Count | Example |
| --- | --- | --- |
| `local-db://op/<name>` the engine does not dispatch | 14 | `cust.save_order`, `cust.scan_reset`, `cust.demo_inject_chunk` |
| `db.delete` without the required `id` | 4 | `payload: {table, where: [...]}` → `Missing 'id' parameter` |
| `tools://<id>/<operation>` the tool does not implement | 3 | `tools://biometrics/lock`, `tools://image-manipulation/flip` |
| Contract drift: operations the engine accepts but `tests/tools/definitions.ts` omits | 2 | `beeper/alert`, `files/stat` |

The preview does not fail on any of these: it answers host operations itself, logs unknown tool
operations as `unavailable`, and renders what it recognises. DivKit's own schema and type system
would have caught them at authoring time, which is the point of the intended architecture.

## 2. Decision

Restore the intended architecture. Specifically:

1. **Android renders with the official DivKit SDK.** `Div2View` hosts the same `card.json`;
   the app no longer parses DivKit JSON or evaluates `@{...}` itself.
2. **Customisation stays inside DivKit's extension points**: `DivCustomBlockFactory` for the
   non-standard blocks, `DivActionHandler` for `tools://`, `local-db://`, `nav://`, `sheet://`,
   `icons://`, `workspace://`, and DivKit's variable controller for `user.*` / `owner.*` state.
   iOS already proves this works — `EngineCustomBlockFactory.swift` implements `json_list` and
   the chart family exactly this way.
3. **Delete the browser port.** `apps/dev-server` renders workspaces with
   `@divkitframework/divkit` (already a dependency). The preview then agrees with the handset
   because both are DivKit, not because both are the same fork.
4. **Make the TypeScript builder actually type-check.** `expression()` and the card helpers
   return `DivExpression`/`DivVisibility`, the 14 `tsc` errors go to zero, and `tsc --noEmit`
   joins the build gate. Type safety is a property of the build, not a comment in `blocks.ts`.

## 3. Options considered

### A. Status quo — keep the Compose interpreter, add guardrails
Keep the fork; land the device-surface audit so broken cards fail the build.
- **For:** zero migration cost; Compose-native; nothing to learn.
- **Against:** every future DivKit feature (typed expressions, new nodes, filters, animations,
  schema validation) has to be re-implemented three times — Compose, browser port, and the
  vocabulary — and the drift we just paid for recurs. This is the option the ADR argues against.

### B. Official DivKit core on Android (recommended)
`AndroidView { Div2View }` + `DivCustomBlockFactory` + `DivActionHandler`; delete the port.
- **For:** one upstream renderer, one schema, typed expressions; iOS/web parity by construction;
  the preview stops being a separate product; ~6.4k LOC of interpreter and port deleted.
- **Against:** DivKit Android is **View-based**, so Compose interop needs care (nested scrolling,
  recomposition, theming); APK grows; every non-standard block becomes a factory; card semantics
  change and each card needs re-validation.

### C. Hybrid — DivKit model and expressions, our drawing
Parse with `div-json`/`div-data` and evaluate `@{...}` with DivKit's expression engine, but keep
drawing in Compose.
- **For:** keeps Compose-native layout; kills the two buggiest pieces (typed expressions, model
  parsing); the ~20 custom blocks stay as Compose code.
- **Against:** still a second renderer, so layout/styling drift with DivKit remains possible; it
  is unclear the expression evaluator is usable without `Div2View` — **requires a spike before
  it can be chosen**. Halfway house that keeps most of the maintenance and gives up the parity.

### D. Fork with guardrails, documented as a fork
Option A plus an explicit statement in `AGENTS.md` that Android is a DivKit-compatible subset,
with the audit and `validate.ts` as the contract.
- **For:** cheapest; honest about what exists.
- **Against:** does not meet the stated design; keeps three implementations of the same spec.

## 4. Consequences

**Positive**
- One renderer per platform, both upstream: handset and preview cannot disagree about what a card
  means, only about what a block looks like.
- Typed expressions and numeric functions come from the library — the `1 + 1 = 11` class ends.
- DivKit's published schema replaces `divkit-subset/schema.json`; unknown properties surface at
  authoring time instead of rendering as nothing.
- iOS and Android custom blocks converge on one extension model (`DivCustomBlockFactory`).
- ~6.4k LOC of interpreter + port deleted; `docs/kiosk-audits/dev-server-android-parity.md`
  becomes historical.

**Negative**
- DivKit is a View library: Compose screens must host it, and Compose state must be pushed through
  `DivVariableController`. Expected friction in the terminal chrome, sheets and keyboard handling.
- APK size grows. Must be measured, not assumed; this repo deliberately keeps the icon catalog
  vector-only to stay small.
- ~20 custom blocks need porting to factories, and the card authoring kit needs re-validating
  against DivKit's real schema. Cards authored against our quirks will fail loudly — that is the
  point, but it is work.
- `memoryDb.ts` (882 LOC) has to move to `apps/dev-server` as preview-only test infrastructure,
  or be replaced by the contract fixtures.

**Neutral**
- `local-db://op/*` and the SQLite engine are unaffected — a data plane, not a renderer.

## 5. Migration plan

Each phase is independently shippable and reversible; no phase requires a card rewrite before it
starts.

| Phase | Work | Exit criteria |
| --- | --- | --- |
| 0 | Fix the builder typing (`expression()` → `DivExpression`), wire `tsc --noEmit` into the build | 14 errors → 0; cards still render in preview and on device |
| 1 | Spike: one screen (owner POS) on `Div2View` behind a debug flag, 3 custom blocks, action handler | APK delta, cold-start delta and scroll parity measured and recorded here |
| 2 | Port custom blocks to `DivCustomBlockFactory`; migrate the remaining Android screens | Every `apex_tools_test` and `owner_pos` card renders identically on device |
| 3 | Delete `DivKitMultiplatform.kt` / `DivKitExpression.kt`; dev-server renders workspaces with `@divkitframework/divkit`; delete `android-runtime` | No references to the port; preview/device screenshots agree |
| 4 | Retire `validate.ts`'s vocabulary checks in favour of DivKit's schema; keep only the custom-block and action-scheme checks | Schema drift caught by upstream tooling |

**Rollback:** phases 0–2 are additive (flag-gated renderer), so a failed spike costs the spike
only. Phase 3 is the point of no return and lands only after phase 2 is green on device.

## 6. Verification

The claim "the device matches the preview" must be falsifiable:

- **Golden cards:** every generated card renders on device and in the preview; screenshots and
  `uiautomator` XML are captured per card (the `docs/kiosk-audits` convention).
- **Tool cases:** `ToolConformanceTest` + `apps/dev-server/tests/toolcases.test.ts` already pin
  every `tools://` operation; they stay green through the migration.
- **Static gate:** the device-surface audit (ops, schemes, targets, required args, declared
  variables) runs in the build. Under option B it shrinks to the custom-action surface; under
  option A it is the only thing standing between a card and a silent no-op.
- **Typing gate:** `tsc --noEmit` over the workspace kit, no `as DivAction` casts needed.

## 7. Open questions for review

1. **Compose vs Views:** is hosting `Div2View` in `AndroidView` acceptable for the terminal chrome
   (sheets, keyboard, scrolling), or is Compose-native layout a hard requirement? If it is hard,
   option C is the only path to the stated design and needs its spike first.
2. **APK budget:** what growth is acceptable? DivKit brings a few MB; the current build is
   deliberately lean.
3. **Scope of "custom":** confirm the list in §1.3 — which of those ~20 blocks stay custom, and
   which are actually DivKit features we failed to implement (e.g. `segmented`/`bottom_tabs` vs
   DivKit `tabs`, `text_field` vs DivKit `input`)?
4. **dev-server port:** delete in phase 3 (recommended), or keep behind a flag for one release?
5. **Expression semantics:** adopting DivKit's evaluator will change results for cards that rely
   on our coercion (`* 1`, `getArrayString`, `isSafeNumericLiteral`). Are those card-level fixes
   acceptable, or is there a compatibility shim requirement?
6. **Ownership:** who owns parity tests across Android/iOS/web after the migration?

## Appendix A — how the evidence was gathered

```bash
# Android has no DivKit dependency
grep -nE "yandex|div-core|div-json|div-data" apps/android/build.gradle.kts      # (no output)

# The interpreter parses raw JSON and evaluates expressions itself
grep -n "DivData\|import com.yandex" \
  apps/android/src/main/java/com/yandex/divkit/multiplatform/DivKitMultiplatform.kt  # (no output)

# iOS and web do use the library
grep -rn "import DivKit" apps/ios/*.swift | head
grep -n "divkitframework" packages/pos-ui/package.json apps/dev-server/package.json

# Interpreter size
wc -l apps/android/src/main/java/com/yandex/divkit/multiplatform/*.kt
wc -l packages/pos-ui/src/android-runtime/*.ts

# Type safety is bypassed today
pnpm -C apps/dev-server exec tsc --noEmit | grep -c "DivExpression | DivVisibility"   # 14
```

The workspace defect inventory in §1.4 comes from a static audit of the built bundles against
`engine/db/EngineRegistry.kt` (dispatched operations), `engine/tools/NativeToolsSuite.kt` (tool
ids and aliases), `tests/tools/definitions.ts` (operations) and
`packages/pos-ui/src/android-runtime/vocabulary.ts` (schemes). The audit script will land as a
separate PR; the counts above were each verified by reading the guard or the handler that
rejects them.
