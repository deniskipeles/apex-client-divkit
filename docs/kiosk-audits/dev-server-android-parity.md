# Is the dev-server kiosk in sync with apps/android?

**Short answer: no, and the reason was architectural, not cosmetic.**

The dev-server preview renders a workspace on the browser port of the Compose interpreter
(`packages/pos-ui/src/android-runtime`) and dispatches card actions through its own table
(`apps/dev-server/client/src/workspace/ownerPosOps.ts`). That table answered 29 domain-named
operations (`inventory.list`, `pos.checkout`, `cust.save_order`, …) that the device engine has
never had: `EngineRegistry` only knows the general `local-db://op/*` surface and answered every
one of them with `Unknown operation`.

So the kiosk preview showed a working app and the handset showed an inert one. The fix is not
to port those 29 ops to Kotlin - that would put business nouns in the engine. It is to express
the workspace with the general tool.

## What was opinionated, and where it went

`inventory` is now the reference flow: browse, search, open, save and delete all run on the
general ops, and no app code changed to make it work.

| Card action | Before (preview only) | Now |
| --- | --- | --- |
| inventory list / search | `local-db://op/inventory.list` | `db.query` (`table: inventory`, `filter: {$or: [{name: {$contains: @{owner.inv_query}}}, …]}`, `order_by: name`, `json_list_var: owner.inv_items`, `output._count: owner.inv_count`) |
| tap a row / add product | `inventory.open_form` | in-card `set_variable` writes (`product.*`) + `nav://push?id=product_modal` |
| save product | `inventory.upsert` | `db.upsert` (`id: @{product.id}` blanks → insert), schema validation answers in `output.errors_json` |
| delete product | `inventory.delete` | `db.delete` + follow-up `db.query` to refresh the list |
| toast dismiss, scanned-code apply | `inventory.toast_action`, `inventory.accept_scanned_code` | in-card `set_variable` |
| price / code / stock readouts | op-computed `price_display`, `code_display`, `has_code` | DivKit expressions over the raw record (`'$' + @{item.price}`, `@{item.barcode != '' ? … }`) |

Removed as a consequence: `inventory.list`, `inventory.upsert`, `inventory.check_code`,
`inventory.suggest_sku`, `inventory.delete` from `operations.ts`, and the matching
`dispatchOwnerPosOperation` cases. The workspace still declares only general ops in that bundle
(`db.query` ×7, `db.upsert` ×1, `db.delete` ×1).

## Remaining drift (still preview-only today)

POS and customer cards keep 18 bespoke ops. Each one has a general equivalent already in the
engine - the mapping below is the migration plan, no new engine op is required for any of them:

| Bespoke op | General replacement |
| --- | --- |
| `pos.add_by_sku` | `db.query_one` (inventory by `sku`) → `db.append_child` (order_lines) |
| `pos.set_qty`, `pos.remove_line` | `db.set_child_qty`, `db.remove_child` (roll-ups fire from the declared aggregates) |
| `pos.checkout` | `db.commit` on the order |
| `pos.regenerate_qr` | `doc.pack` → `doc.chunk` (`owner.qr_chunks`) |
| `pos.qr_step`, `pos.leave_qr`, `pos.discard_draft`, `pos.undo_last`, `pos.toast_action` | in-card `set_variable` / array actions |
| `pos.copy_qr_payload` | `tools://clipboard` |
| `pos.map_barcode` | `db.update` on inventory |
| `cust.scan_append`, `cust.assemble` | `doc.chunk` / `doc.assemble` |
| `cust.save_order` | `db.insert` (cust_history) |
| `cust.open_history_detail`, `cust.scan_reset`, `cust.demo_inject_*` | in-card `set_variable` + `db.query_one` |
| `inventory.scan_resolve`, `pos.scan_resolve` | `db.query_one` by `barcode` |

Two hooks are not ops at all: `camera_viewfinder` (`on_scan_op`) and the customer scan block
carry the op name inside `custom_props`. Android renders these as generic blocks, so the hook
is preview-only until the cards trigger the real `tools://scanner` capability instead.

## Renderer drift (Android side)

Fixed in `DivKitMultiplatform.kt` while auditing (all generic DivKit semantics, no workspace
special case - see the rule in `AGENTS.md`):

- `text_field` is a real input node: focus/blur, `on_change`/`on_focus`/`on_blur` actions,
  keyboard type per `kind` (`numeric`, `code`, `multiline`), `max_length`, helper/error text.
- `json_list` treats a blank `empty_text` as "the card draws its own empty state".
- `gallery` scrolls vertically and honours `item_spacing`/`paddings`.
- `weight` is honoured on horizontal/vertical containers (the shipped preview already did).
- Expressions are evaluated as plain `@{…}` strings everywhere; expression *objects* are not
  understood by the Kotlin renderers, so the kit emits strings.

Still open on Android:

| Gap | Impact |
| --- | --- |
| 22 `vocabulary.ts` warnings (`separator` stroke color, `letter_spacing`, `image` placeholder color) | cosmetic only |
| bottom tab bar overlaps the last list row by ~11 dp | cosmetic, needs `paddings.bottom` on the page body |
| system back exits the app instead of popping the sheet/back stack | `nav://pop` works, hardware back does not |
| `camera_viewfinder` renders as a generic block | scan sheet has no live preview on device |

## Verification

Device: emulator, x86_64 debug APK, driven with `adb input tap` / `input text` / `swipe`, then a
**fresh** `uiautomator dump` after each step (stale dumps were the recurring trap).

| Step | Evidence | Result |
| --- | --- | --- |
| Hub → Inventory | `07-owner-inventory-generic` | 5 seeded products render with prices and stock chips |
| Search "lat" | `08-owner-inventory-search` | list narrows to Latte, count drops to 1 |
| Tap row | `09-owner-product-form` | form pre-filled from the row via `set_variable` |
| Edit price, Save | `10-owner-product-saved` | `db.upsert` writes, list refreshes |
| Add product | `11-owner-product-added` | insert path (blank id) works, count grows |
| Delete product | `12-owner-product-deleted` | `db.delete` + refresh |
| Empty search "zzz" | `13-owner-inventory-empty` | card's own empty state, no engine error |

Artifacts: `docs/kiosk-audits/evidence/` (XML + PNG + checksums). Log check:
`adb logcat -d | grep -E "Unknown operation|SecurityException"` is empty for the flows above.

## Rule going forward

Recorded in `AGENTS.md` → *General-purpose engine: no opinionated ops in app code*. Summary:
the engine and renderers stay domain-neutral; a workspace expresses its semantics through
`db.*` / `doc.*` / `lookup.*` / `tools://*` plus in-card variable writes; a new op is only
acceptable when it is parameterised by data and reusable by any workspace. Audit grep:

```bash
grep -rnE "'(inventory|pos|cust|orders?|products?|cart|tickets?)\.[a-z_]+'" \
  apps/android/src/main apps/ios/Sources packages/pos-ui apps/desktop/src-tauri/src
```
