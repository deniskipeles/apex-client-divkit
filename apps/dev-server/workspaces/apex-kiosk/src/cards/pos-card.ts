import {
  BooleanVariable,
  DivGallery,
  DivImage,
  DivSolidBackground,
  DivState,
  DivText,
  NumberVariable,
  StringVariable,
  divCard,
  expression,
  matchParent,
  weighted,
} from '@divkitframework/jsonbuilder'
import { inventoryList, inventoryLowCount, inventorySearch, inventoryStockValue } from '../queries.ts'
import { container, headerBar, listBlock, setVar } from './shared.ts'
import { salesLedgerActions, salesTotalsActions } from './sales-history-card.ts'
import { openZReportActions } from './z-report-sheet.ts'
import { searchInput } from '../../../core/kit/custom.ts'
import { scrollPanel } from '../../../core/kit/div.ts'

const variables = [
  new StringVariable({ name: 'owner.pos_view', value: 'quick_items' }),
  new StringVariable({ name: 'owner.pay_method', value: 'M-Pesa' }),
  new StringVariable({ name: 'owner.sale_status', value: 'Ready for checkout' }),
  new StringVariable({ name: 'owner.pos_search', value: '' }),
  new StringVariable({ name: 'owner.catalog_json', value: '[]' }),
  new NumberVariable({ name: 'owner.catalog_count', value: 0 }),
  new StringVariable({ name: 'owner.cart_id', value: '' }),
  new StringVariable({ name: 'owner.cart_status', value: 'draft' }),
  new NumberVariable({ name: 'owner.cart_items', value: 0 }),
  new StringVariable({ name: 'owner.cart_total', value: '0.00' }),
  new NumberVariable({ name: 'owner.cart_total_value', value: 0 }),
  new StringVariable({ name: 'owner.cart_lines_json', value: '[]' }),
  new StringVariable({ name: 'owner.scanned_code', value: '' }),
  new StringVariable({ name: 'owner.scan_status', value: 'IDLE' }),
  new BooleanVariable({ name: 'owner.scan_found', value: false }),
  // `idle | found | missing` — the banner's whole state, so a scan that matched nothing still
  // reports the code it read instead of leaving the operator with no card at all.
  new StringVariable({ name: 'owner.scan_state', value: 'idle' }),
  new StringVariable({ name: 'owner.scan_sku', value: '' }),
  new StringVariable({ name: 'owner.scan_name', value: '' }),
  new NumberVariable({ name: 'owner.scan_price', value: 0 }),
  // Where a scan lands (`preferences.scan_view`): the operator's own choice, read from the
  // workspace database before every scan so it survives a restart.
  new StringVariable({ name: 'owner.scan_view', value: 'cart' }),
  new StringVariable({ name: 'owner.pref_scan_view_id', value: '' }),
  // `auto` adds the scanned item straight to the ticket; `manual` shows the banner and waits.
  new StringVariable({ name: 'owner.scan_add', value: 'auto' }),
  new StringVariable({ name: 'owner.pref_scan_add_id', value: '' }),
  new StringVariable({ name: 'owner.show_scan_settings', value: 'closed' }),
  new StringVariable({ name: 'owner.settings_status', value: '' }),
  new StringVariable({ name: 'owner.show_handoff_modal', value: 'closed' }),
  new StringVariable({ name: 'owner.confirm_time', value: '' }),
  new StringVariable({ name: 'owner.last_receipt_id', value: '' }),
  new StringVariable({ name: 'owner.last_paid_total', value: '0.00' }),
  new StringVariable({ name: 'owner.last_paid_method', value: 'M-Pesa' }),
  new StringVariable({ name: 'owner.last_payload_json', value: '' }),
  new StringVariable({ name: 'owner.last_checksum', value: '' }),
  new StringVariable({ name: 'owner.last_chunks_json', value: '[]' }),
  new NumberVariable({ name: 'owner.last_chunk_count', value: 0 }),
  new StringVariable({ name: 'owner.last_qr_uri', value: '' }),
  new StringVariable({ name: 'owner.qr_status', value: 'IDLE' }),
  new StringVariable({ name: 'owner.print_status', value: 'IDLE' }),
  new StringVariable({ name: 'owner.clipboard_status', value: 'IDLE' }),
  new StringVariable({ name: 'user.engine_error', value: '' }),
]

const queryCatalogAction = (logId: string, withSearch = false) => ({
  log_id: logId,
  url: 'local-db://op/db.query',
  payload: {
    ...(withSearch ? inventorySearch('@{owner.pos_search}', 50) : inventoryList(50)),
    output: { _json: 'owner.catalog_json', _count: 'owner.catalog_count' },
  },
})

const upsertDraftOrderAction = (logId: string, guard?: string) => ({
  log_id: logId,
  url: 'local-db://op/db.upsert',
  payload: {
    // The guard rides in the payload, not DivKit's `is_enabled`: DivKit checks that before it
    // calls the handler, so a guard on `owner.scan_found` (written by an earlier action in the
    // same tap chain) is still false and the action is dropped. `when` is resolved at dispatch.
    ...(guard ? { when: `@{${guard}}` } : {}),
    collection: 'orders',
    id: '@{owner.cart_id}',
    data: {
      status: 'draft',
      shop_name: 'APEX Market',
      shop_terminal: 'POS-001',
      payment_method: '@{owner.pay_method}',
    },
    output: { id: 'owner.cart_id', status: 'owner.cart_status' },
  },
})

const appendLineAction = (
  logId: string,
  skuExpr: string,
  nameExpr: string,
  priceExpr: string,
  guard?: string,
) => ({
  log_id: logId,
  url: 'local-db://op/db.append_child',
  payload: {
    ...(guard ? { when: `@{${guard}}` } : {}),
    collection: 'order_lines',
    parent_id: '@{owner.cart_id}',
    data: { sku: skuExpr, item_name: nameExpr, unit_price: priceExpr, quantity: 1 },
    output: {
      item_count: 'owner.cart_items',
      total: 'owner.cart_total_value',
      total_display: 'owner.cart_total',
      lines_json: 'owner.cart_lines_json',
    },
  },
})

const setLineQtyAction = (logId: string, quantityExpr: string) => ({
  log_id: logId,
  url: 'local-db://op/db.set_child_qty',
  payload: {
    collection: 'order_lines',
    id: '@{item.id}',
    quantity: quantityExpr,
    output: {
      item_count: 'owner.cart_items',
      total: 'owner.cart_total_value',
      total_display: 'owner.cart_total',
      lines_json: 'owner.cart_lines_json',
    },
  },
})

const resetScanActions = (prefix: string) => [
  setVar(`${prefix}_scan_idle`, 'owner.scan_state', 'idle'),
  setVar(`${prefix}_scan_miss`, 'owner.scan_found', false, 'boolean'),
  setVar(`${prefix}_scan_code`, 'owner.scanned_code', ''),
]

/**
 * The workspace's stored scanner setting, read before the scan runs.
 *
 * The value lives in the tenant database (`preferences`, one row per key), not in a card
 * variable: a card's variables are re-seeded on every open, so the operator's choice has to be
 * data. `id` comes back with it, which is what makes the write below an update.
 */
const readPrefAction = (prefix: string, key: string, outVar: string, idVar: string) => ({
  log_id: `${prefix}_pref`,
  url: 'local-db://op/db.query_one',
  payload: {
    collection: 'preferences',
    where: [{ field: 'key', op: '=', value: key }],
    output: { id: idVar, value: outVar },
  },
})

const readScanViewAction = (prefix: string) =>
  readPrefAction(`${prefix}_view`, 'scan_view', 'owner.scan_view', 'owner.pref_scan_view_id')

const readScanAddAction = (prefix: string) =>
  readPrefAction(`${prefix}_add`, 'scan_add', 'owner.scan_add', 'owner.pref_scan_add_id')

/** Both scanner settings, read before the scan acts on them. */
const readScanPrefsActions = (prefix: string) => [
  readScanViewAction(prefix),
  readScanAddAction(prefix),
]

const setPrefActions = (
  prefix: string,
  key: string,
  value: string,
  outVar: string,
  idVar: string,
  status: string,
) => [
  setVar(`${prefix}_set`, outVar, value),
  {
    log_id: `${prefix}_pref_save`,
    url: 'local-db://op/db.upsert',
    payload: {
      collection: 'preferences',
      id: `@{${idVar}}`,
      data: { key, value },
      output: { id: idVar, value: outVar },
    },
  },
  setVar(`${prefix}_saved`, 'owner.settings_status', status),
]

const setScanViewActions = (prefix: string, view: string) =>
  setPrefActions(
    prefix,
    'scan_view',
    view,
    'owner.scan_view',
    'owner.pref_scan_view_id',
    `Scans open ${view === 'cart' ? 'the cart' : 'Quick Items'}`,
  )

const setScanAddActions = (prefix: string, mode: string) =>
  setPrefActions(
    prefix,
    'scan_add',
    mode,
    'owner.scan_add',
    'owner.pref_scan_add_id',
    mode === 'auto' ? 'A scan adds to the ticket' : 'A scan waits on the banner',
  )

const closeHandoffActions = (prefix: string) => [
  setVar(`${prefix}_close`, 'owner.show_handoff_modal', 'closed'),
  setVar(`${prefix}_clr_id`, 'owner.cart_id', ''),
  setVar(`${prefix}_clr_items`, 'owner.cart_items', 0, 'number'),
  setVar(`${prefix}_clr_total`, 'owner.cart_total', '0.00'),
  setVar(`${prefix}_clr_val`, 'owner.cart_total_value', 0, 'number'),
  setVar(`${prefix}_clr_lines`, 'owner.cart_lines_json', '[]'),
  setVar(`${prefix}_view_quick`, 'owner.pos_view', 'quick_items'),
  ...resetScanActions(prefix),
]

const viewToggleTab = (labelExpr: any, targetView: string) =>
  container({
    width: weighted(1),
    height: { type: 'fixed', value: 36 },
    border: { corner_radius: 8 },
    background: [{ type: 'solid', color: expression(`@{owner.pos_view == '${targetView}' ? '#0F172A' : '#E2E8F0'}`) }],
    content_alignment_horizontal: 'center',
    content_alignment_vertical: 'center',
    actions: [setVar(`toggle_${targetView}`, 'owner.pos_view', targetView)],
    items: [
      new DivText({
        text: labelExpr,
        font_size: 13,
        font_weight: 'bold',
        width: matchParent(),
        text_color: expression(`@{owner.pos_view == '${targetView}' ? '#FFFFFF' : '#475569'}`),
        text_alignment_horizontal: 'center',
      }),
    ],
  })

const paymentPill = (label: string, activeColor: string) =>
  container({
    width: weighted(1),
    height: { type: 'fixed', value: 34 },
    border: {
      corner_radius: 8,
      stroke: { color: expression(`@{owner.pay_method == '${label}' ? '${activeColor}' : '#E2E8F0'}`), width: 1 },
    },
    background: [{ type: 'solid', color: expression(`@{owner.pay_method == '${label}' ? '${activeColor}' : '#F8FAFC'}`) }],
    content_alignment_horizontal: 'center',
    content_alignment_vertical: 'center',
    actions: [setVar(`pay_${label}`, 'owner.pay_method', label)],
    items: [
      new DivText({
        text: label,
        font_size: 12,
        font_weight: 'bold',
        width: matchParent(),
        text_color: expression(`@{owner.pay_method == '${label}' ? '#FFFFFF' : '#475569'}`),
        text_alignment_horizontal: 'center',
      }),
    ],
  })

/**
 * The scanned-item banner. Both the Quick Items list and the cart mount it, so a scan is
 * actionable from whichever view is open; `prefix` keeps the two instances' log ids apart.
 *
 * It is driven by `owner.scan_state`, not by the lookup hit alone: a code the catalogue does not
 * know still gets a card (amber, no `+ Add`) naming the code, so a scan can never look like
 * nothing happened. `idle` (no code captured) hides it and leaves the reason in `sale_status`.
 */
const scannedItemCard = (prefix: string) =>
  container({
    orientation: 'horizontal',
    width: matchParent(),
    margins: { bottom: 10 },
    paddings: { left: 12, right: 12, top: 10, bottom: 10 },
    background: [
      new DivSolidBackground({ color: expression("@{owner.scan_state == 'found' ? '#DCFCE7' : '#FEF3C7'}") }),
    ],
    border: {
      corner_radius: 12,
      stroke: { color: expression("@{owner.scan_state == 'found' ? '#86EFAC' : '#FCD34D'}"), width: 1 },
    },
    content_alignment_vertical: 'center',
    visibility: expression("@{owner.scan_state != 'idle' ? 'visible' : 'gone'}"),
    items: [
      container({
        orientation: 'vertical',
        width: weighted(1),
        items: [
          new DivText({
            text: expression("@{owner.scan_state == 'found' ? 'Scanned: ' + owner.scan_name : 'Not in catalog'}"),
            font_size: 13,
            font_weight: 'bold',
            text_color: expression("@{owner.scan_state == 'found' ? '#14532D' : '#78350F'}"),
          }),
          new DivText({
            text: expression('@{owner.scan_sku} • KES @{owner.scan_price}'),
            font_size: 11,
            text_color: '#166534',
            visibility: expression("@{owner.scan_state == 'found' ? 'visible' : 'gone'}"),
          }),
          new DivText({
            text: expression('@{owner.scanned_code} — add it in Inventory'),
            font_size: 11,
            text_color: '#92400E',
            visibility: expression("@{owner.scan_state == 'missing' ? 'visible' : 'gone'}"),
          }),
        ],
      }),
      container({
        width: { type: 'wrap_content' },
        height: { type: 'fixed', value: 32 },
        paddings: { left: 12, right: 12 },
        background: [new DivSolidBackground({ color: '#16A34A' })],
        border: { corner_radius: 8 },
        content_alignment_horizontal: 'center',
        content_alignment_vertical: 'center',
        visibility: expression("@{owner.scan_state == 'found' ? 'visible' : 'gone'}"),
        actions: addScannedItemActions(`${prefix}_scan_add`),
        items: [new DivText({ text: '+ Add', font_size: 12, font_weight: 'bold', text_color: '#FFFFFF' })],
      }),
    ],
  })

/**
 * Put the scanned item on the ticket: create the draft order if this is the first line, append
 * (or merge by sku) the line, clear the banner and show the cart.
 *
 * The guard rides in each remote action's payload (`when`), not DivKit's `is_enabled`: DivKit
 * checks that before the handler runs, so a guard on `owner.scan_found` — written by the lookup
 * earlier in this same chain — is still false and the action is dropped. Every local write is an
 * expression that keeps the current value when the guard is false. A scan in `auto` mode passes
 * the guard, so the item lands on the ticket without a second tap; a miss, or a workspace set to
 * `manual`, skips the remote actions and leaves the banner for the operator.
 */
const addScannedItemActions = (prefix: string, guard?: string) => {
  const when = (applied: string, otherwise: string) =>
    `@{${guard ? `${guard} ? ` : ''}${applied}${guard ? ` : ${otherwise}` : ''}}`
  return [
    upsertDraftOrderAction(`${prefix}_upsert`, guard),
    appendLineAction(
      `${prefix}_append`,
      '@{owner.scan_sku}',
      '@{owner.scan_name}',
      '@{owner.scan_price}',
      guard,
    ),
    setVar(`${prefix}_status`, 'owner.sale_status', expression(when(`'Added ' + owner.scan_name`, 'owner.sale_status'))),
    // The ticket is what the operator asked for by scanning: show it.
    setVar(`${prefix}_show_cart`, 'owner.pos_view', expression(when(`'cart'`, 'owner.pos_view'))),
    setVar(`${prefix}_clear_state`, 'owner.scan_state', expression(when(`'idle'`, 'owner.scan_state'))),
    // Last: the guard itself reads `scan_found`, so clearing it first would flip every later
    // guarded write onto its "keep the value" branch.
    setVar(`${prefix}_clear_found`, 'owner.scan_found', expression(when('false', 'owner.scan_found')), 'boolean'),
  ]
}

// `owner.cart_lines_json` is the cart's canonical child list, so a catalogue row can ask it
// whether this SKU is already on the ticket — that is what switches `+ Add` for `Remove`.
const inCartCond = `contains(owner.cart_lines_json, '"sku":"' + toString(item.sku) + '"')`

const quickItemsRowCard = container({
  orientation: 'horizontal',
  width: matchParent(),
  background: [new DivSolidBackground({ color: '#FFFFFF' })],
  border: { corner_radius: 14, stroke: { color: '#E2E8F0', width: 1 } },
  paddings: { top: 10, bottom: 10, left: 10, right: 10 },
  content_alignment_vertical: 'center',
  items: [
    new DivImage({
      image_url: expression('@{item.photo_url}'),
      placeholder_color: '#E2E8F0',
      width: { type: 'fixed', value: 52 },
      height: { type: 'fixed', value: 52 },
      border: { corner_radius: 10 },
      margins: { right: 10 },
      visibility: expression("@{item.photo_url != '' ? 'visible' : 'gone'}"),
    }),
    container({
      orientation: 'vertical',
      width: weighted(1),
      margins: { right: 8 },
      items: [
        new DivText({ text: expression('@{item.name}'), font_size: 14, font_weight: 'bold', text_color: '#0F172A', max_lines: 1 }),
        new DivText({
          text: expression('@{item.sku} • @{toInteger(item.stock)} in stock'),
          font_size: 11,
          text_color: expression("@{item.stock <= 5 ? '#B45309' : '#64748B'}"),
          margins: { top: 2, bottom: 4 },
          max_lines: 1,
        }),
        new DivText({ text: expression('KES @{item.price}'), font_size: 14, font_weight: 'bold', text_color: '#059669' }),
      ],
    }),
    container({
      width: { type: 'wrap_content' },
      height: { type: 'fixed', value: 36 },
      background: [{ type: 'solid', color: expression("@{item.stock > 0 ? '#0F172A' : '#CBD5E1'}") }],
      border: { corner_radius: 10 },
      paddings: { left: 14, right: 14 },
      content_alignment_horizontal: 'center',
      content_alignment_vertical: 'center',
      visibility: expression(`@{${inCartCond} ? 'gone' : 'visible'}`),
      actions: [
        upsertDraftOrderAction('pos_add_upsert_order'),
        appendLineAction('pos_add_append_line', '@{item.sku}', '@{item.name}', '@{item.price}'),
        setVar(
          'pos_add_status',
          'owner.sale_status',
          expression("@{user.engine_error == '' ? 'Added ' + item.name : user.engine_error}"),
        ),
      ],
      items: [
        new DivText({
          text: expression("@{item.stock > 0 ? '+ Add' : 'Out'}"),
          font_size: 13,
          font_weight: 'bold',
          text_color: '#FFFFFF',
          width: { type: 'wrap_content' },
        }),
      ],
    }),
    container({
      width: { type: 'wrap_content' },
      height: { type: 'fixed', value: 36 },
      background: [new DivSolidBackground({ color: '#FEE2E2' })],
      border: { corner_radius: 10 },
      paddings: { left: 14, right: 14 },
      content_alignment_horizontal: 'center',
      content_alignment_vertical: 'center',
      visibility: expression(`@{${inCartCond} ? 'visible' : 'gone'}`),
      actions: [
        {
          log_id: 'pos_quick_remove_line',
          url: 'local-db://op/db.remove_child',
          payload: {
            collection: 'order_lines',
            parent_id: '@{owner.cart_id}',
            data: { sku: '@{item.sku}' },
            output: {
              item_count: 'owner.cart_items',
              total: 'owner.cart_total_value',
              total_display: 'owner.cart_total',
              lines_json: 'owner.cart_lines_json',
            },
          },
        },
        setVar('pos_quick_remove_status', 'owner.sale_status', expression("@{'Removed ' + item.name}")),
      ],
      items: [new DivText({ text: 'Remove', font_size: 13, font_weight: 'bold', text_color: '#DC2626', width: { type: 'wrap_content' } })],
    }),
  ],
})

const cartLineRowCard = container({
  orientation: 'horizontal',
  width: matchParent(),
  background: [new DivSolidBackground({ color: '#FFFFFF' })],
  border: { corner_radius: 14, stroke: { color: '#E2E8F0', width: 1 } },
  paddings: { top: 10, bottom: 10, left: 12, right: 12 },
  content_alignment_vertical: 'center',
  items: [
    container({
      orientation: 'vertical',
      width: weighted(1),
      margins: { right: 8 },
      items: [
        new DivText({ text: expression('@{item.item_name}'), font_size: 14, font_weight: 'bold', text_color: '#0F172A', max_lines: 1 }),
        new DivText({
          text: expression('KES @{item.unit_price_display} each • Line KES @{item.line_total_display}'),
          font_size: 11,
          text_color: '#059669',
          font_weight: 'bold',
          margins: { top: 3 },
          max_lines: 1,
        }),
      ],
    }),
    container({
      orientation: 'horizontal',
      width: { type: 'wrap_content' },
      content_alignment_vertical: 'center',
      items: [
        container({
          width: { type: 'fixed', value: 30 },
          height: { type: 'fixed', value: 30 },
          background: [new DivSolidBackground({ color: '#F1F5F9' })],
          border: { corner_radius: 8 },
          content_alignment_horizontal: 'center',
          content_alignment_vertical: 'center',
          actions: [setLineQtyAction('pos_line_dec', '@{toInteger(item.quantity) - 1}')],
          items: [new DivText({ text: '-', font_size: 16, font_weight: 'bold', text_color: '#475569', width: matchParent(), text_alignment_horizontal: 'center' })],
        }),
        new DivText({
          text: expression('@{toInteger(item.quantity)}'),
          font_size: 14,
          font_weight: 'bold',
          text_color: '#0F172A',
          width: { type: 'fixed', value: 28 },
          text_alignment_horizontal: 'center',
        }),
        container({
          width: { type: 'fixed', value: 30 },
          height: { type: 'fixed', value: 30 },
          background: [new DivSolidBackground({ color: '#0F172A' })],
          border: { corner_radius: 8 },
          content_alignment_horizontal: 'center',
          content_alignment_vertical: 'center',
          actions: [setLineQtyAction('pos_line_inc', '@{toInteger(item.quantity) + 1}')],
          items: [new DivText({ text: '+', font_size: 16, font_weight: 'bold', text_color: '#FFFFFF', width: matchParent(), text_alignment_horizontal: 'center' })],
        }),
        container({
          width: { type: 'fixed', value: 30 },
          height: { type: 'fixed', value: 30 },
          background: [new DivSolidBackground({ color: '#FEE2E2' })],
          border: { corner_radius: 8 },
          margins: { left: 6 },
          content_alignment_horizontal: 'center',
          content_alignment_vertical: 'center',
          actions: [
            {
              log_id: 'pos_line_remove',
              url: 'local-db://op/db.remove_child',
              payload: {
                collection: 'order_lines',
                id: '@{item.id}',
                output: {
                  item_count: 'owner.cart_items',
                  total: 'owner.cart_total_value',
                  total_display: 'owner.cart_total',
                  lines_json: 'owner.cart_lines_json',
                },
              },
            },
          ],
          items: [new DivText({ text: '✕', font_size: 12, font_weight: 'bold', text_color: '#DC2626', width: matchParent(), text_alignment_horizontal: 'center' })],
        }),
      ],
    }),
  ],
})

const quickItemsView = new DivGallery({
  orientation: 'vertical',
  width: matchParent(),
  height: matchParent(),
  paddings: { top: 10, bottom: 10, left: 12, right: 12 },
  items: [
    container({
      orientation: 'horizontal',
      width: matchParent(),
      margins: { bottom: 10 },
      content_alignment_vertical: 'center',
      items: [
        searchInput({
          variable: 'owner.pos_search',
          placeholder: 'Search SKU or name',
          debounceMs: 300,
          on_search: [queryCatalogAction('pos_search_typed', true)],
          on_clear: [queryCatalogAction('pos_search_clear', true)],
          id: 'pos_search_input',
          width: weighted(1),
        }),
        container({
          width: { type: 'wrap_content' },
          height: { type: 'fixed', value: 38 },
          margins: { left: 8 },
          paddings: { left: 14, right: 14 },
          background: [new DivSolidBackground({ color: '#0F172A' })],
          border: { corner_radius: 10 },
          content_alignment_horizontal: 'center',
          content_alignment_vertical: 'center',
          actions: [
            setVar('sync_pos_search_tap', 'owner.pos_search', expression('@{owner.pos_search}')),
            queryCatalogAction('pos_search_tap', true),
          ],
          items: [new DivText({ text: 'Search', font_size: 12, font_weight: 'bold', text_color: '#FFFFFF' })],
        }),
      ],
    }),
    scannedItemCard('quick'),
    container({
      orientation: 'horizontal',
      width: matchParent(),
      margins: { bottom: 8 },
      content_alignment_vertical: 'center',
      items: [
        new DivText({
          text: expression('CATALOG (@{toInteger(owner.catalog_count)} SKUS)'),
          font_size: 11,
          font_weight: 'bold',
          text_color: '#94A3B8',
          width: weighted(1),
        }),
        container({
          width: { type: 'wrap_content' },
          paddings: { left: 8, right: 8, top: 4, bottom: 4 },
          actions: [queryCatalogAction('pos_catalog_refresh', false)],
          items: [new DivText({ text: 'Refresh', font_size: 11, font_weight: 'bold', text_color: '#2563EB' })],
        }),
      ],
    }),
    listBlock('owner.catalog_json', quickItemsRowCard, 10, 'No matching products in inventory'),
  ],
})

const cartView = new DivGallery({
  orientation: 'vertical',
  width: matchParent(),
  height: matchParent(),
  paddings: { top: 10, bottom: 10, left: 12, right: 12 },
  items: [
    scannedItemCard('cart'),
    new DivText({
      text: expression("CURRENT TICKET @{owner.cart_id != '' ? '#' + owner.cart_id : ''}"),
      font_size: 11,
      font_weight: 'bold',
      text_color: '#94A3B8',
      margins: { bottom: 10 },
      visibility: expression("@{owner.cart_items > 0 ? 'visible' : 'gone'}"),
    }),
    listBlock('owner.cart_lines_json', cartLineRowCard, 10, ''),
    container({
      orientation: 'vertical',
      width: matchParent(),
      background: [new DivSolidBackground({ color: '#FFFFFF' })],
      border: { corner_radius: 16, stroke: { color: '#E2E8F0', width: 1 } },
      paddings: { top: 28, bottom: 28, left: 20, right: 20 },
      content_alignment_horizontal: 'center',
      content_alignment_vertical: 'center',
      visibility: expression("@{owner.cart_items == 0 ? 'visible' : 'gone'}"),
      items: [
        new DivImage({
          image_url: 'icons://native/cart',
          tint_color: '#94A3B8',
          width: { type: 'fixed', value: 44 },
          height: { type: 'fixed', value: 44 },
          margins: { bottom: 12 },
          alignment_horizontal: 'center',
        }),
        new DivText({ text: 'Your Cart is Empty', font_size: 16, font_weight: 'bold', text_color: '#0F172A', text_alignment_horizontal: 'center' }),
        new DivText({
          text: 'Add items from Quick Items or scan a barcode to start a sale.',
          font_size: 12,
          text_color: '#64748B',
          text_alignment_horizontal: 'center',
          margins: { top: 4, bottom: 16 },
        }),
        container({
          width: { type: 'wrap_content' },
          background: [new DivSolidBackground({ color: '#0F172A' })],
          border: { corner_radius: 10 },
          paddings: { left: 16, right: 16, top: 10, bottom: 10 },
          actions: [setVar('empty_goto_quick', 'owner.pos_view', 'quick_items')],
          items: [new DivText({ text: 'Browse Quick Items', font_size: 13, font_weight: 'bold', text_color: '#FFFFFF', width: { type: 'wrap_content' } })],
        }),
      ],
    }),
  ],
})

/**
 * Stamp, commit, mark paid, snapshot the receipt and refresh every read-out.
 *
 * All three confirm buttons run exactly this: the balance deltas are applied inside `db.commit`'s
 * transaction, so a cleared cart never mutates stock, a second commit is refused by
 * `editable_status`, and a rule that rejects line #2 rolls line #1's balance back.
 */
const confirmOrderActions = (prefix: string) => [
  setVar(`${prefix}_clr_err`, 'user.engine_error', ''),
  {
    log_id: `${prefix}_update_meta`,
    url: 'local-db://op/db.update',
    payload: {
      collection: 'orders',
      id: '@{owner.cart_id}',
      data: {
        payment_method: '@{owner.pay_method}',
        shop_name: '@{owner.report_shop_name}',
        shop_terminal: 'POS-001',
        receipt_no: '#RCP-@{owner.cart_id}',
        created_at: '@{owner.confirm_time}',
      },
    },
  },
  {
    log_id: `${prefix}_commit`,
    url: 'local-db://op/db.commit',
    payload: {
      collection: 'orders',
      id: '@{owner.cart_id}',
      output: { status: 'owner.cart_status', total_display: 'owner.last_paid_total' },
    },
  },
  {
    log_id: `${prefix}_mark_paid`,
    url: 'local-db://op/db.update',
    payload: { collection: 'orders', id: '@{owner.cart_id}', data: { status: 'paid' } },
  },
  setVar(`${prefix}_last_id`, 'owner.last_receipt_id', expression('@{owner.cart_id}')),
  setVar(`${prefix}_last_method`, 'owner.last_paid_method', expression('@{owner.pay_method}')),
  setVar(`${prefix}_sel_order_id`, 'owner.sel_order_id', expression('@{owner.cart_id}')),
  setVar(`${prefix}_sel_receipt_id`, 'owner.sel_receipt_id', expression('#RCP-@{owner.cart_id}')),
  setVar(`${prefix}_sel_amount`, 'owner.sel_amount', expression('@{owner.last_paid_total}')),
  setVar(`${prefix}_sel_method`, 'owner.sel_method', expression('@{owner.pay_method}')),
  // The refreshes matter: `db.commit` just decremented the linked balances, so the catalog,
  // the stock KPIs and the ledger are stale the moment it returns.
  {
    log_id: `${prefix}_refresh_catalog`,
    url: 'local-db://op/db.query',
    payload: {
      ...inventoryList(50),
      output: { _json: 'owner.catalog_json', _count: 'owner.catalog_count' },
    },
  },
  {
    log_id: `${prefix}_refresh_inv`,
    url: 'local-db://op/db.query',
    payload: {
      ...inventoryList(100),
      output: { _json: 'owner.inventory_json', _count: 'owner.inventory_count' },
    },
  },
  {
    log_id: `${prefix}_refresh_low`,
    url: 'local-db://op/db.query',
    payload: { ...inventoryLowCount(), output: { _count: 'owner.inv_low_count' } },
  },
  {
    log_id: `${prefix}_refresh_val`,
    url: 'local-db://op/db.query',
    payload: { ...inventoryStockValue, output: { stock_value: 'owner.inv_total_value' } },
  },
  // The ledger reload is unfiltered, so it resets the method chip with it; a chip left on M-Pesa
  // captioned a list of every receipt with the wrong method and an impossible count.
  ...salesLedgerActions(`${prefix}_refresh_sales`),
  ...salesTotalsActions.map((op: any) => ({ ...op, log_id: `${prefix}_${op.log_id}` })),
  setVar(
    `${prefix}_status`,
    'owner.sale_status',
    expression(
      "@{user.engine_error == '' ? 'Paid KES ' + owner.last_paid_total + ' via ' + owner.pay_method : user.engine_error}",
    ),
  ),
]


/** One cart line inside the confirm preview: name × qty, then the line total. */
const confirmLineRowCard = container({
  orientation: 'horizontal',
  width: matchParent(),
  content_alignment_vertical: 'center',
  paddings: { top: 4, bottom: 4 },
  items: [
    container({
      orientation: 'vertical',
      width: weighted(1),
      items: [
        new DivText({
          text: expression('@{item.item_name} × @{toInteger(item.quantity)}'),
          font_size: 13,
          font_weight: 'bold',
          text_color: '#0F172A',
          max_lines: 1,
        }),
      ],
    }),
    new DivText({
      text: expression('KES @{item.line_total_display}'),
      font_size: 13,
      font_weight: 'bold',
      text_color: '#059669',
      max_lines: 1,
    }),
  ],
})

const confirmButton = (
  logId: string,
  label: string,
  background: string,
  color: string,
  actions: any[],
  half = false,
) =>
  container({
    width: half ? weighted(1) : matchParent(),
    height: { type: 'fixed', value: 44 },
    background: [new DivSolidBackground({ color: background })],
    border: { corner_radius: 10 },
    margins: { bottom: 8 },
    content_alignment_horizontal: 'center',
    content_alignment_vertical: 'center',
    // `id` keeps the sheet's buttons addressable from a UI scenario.
    id: logId,
    actions,
    items: [
      new DivText({
        text: label,
        font_size: 13,
        font_weight: 'bold',
        text_color: color,
        width: matchParent(),
        text_alignment_horizontal: 'center',
        max_lines: 1,
      }),
    ],
  })

/**
 * Confirm receipt modal: what is about to be charged, and the three ways to commit it.
 *
 * Charge only opens it — nothing is written until one of the buttons runs
 * `confirmOrderActions`, which stamps the receipt, commits (applying the schema's balance rule
 * inside the transaction) and refreshes every read-out. A rejected commit keeps the modal open
 * with the engine's reason in the red banner, because the action chain stops at the failure.
 */
const handoffModalLayer = container({
  orientation: 'vertical',
  width: matchParent(),
  height: matchParent(),
  background: [new DivSolidBackground({ color: '#990F172A' })],
  content_alignment_horizontal: 'center',
  content_alignment_vertical: 'center',
  paddings: { left: 18, right: 18, top: 20, bottom: 20 },
  visibility: expression("@{owner.show_handoff_modal == 'open' ? 'visible' : 'gone'}"),
  items: [
    scrollPanel({
      orientation: 'vertical',
      width: matchParent(),
      background: [new DivSolidBackground({ color: '#FFFFFF' })],
      border: { corner_radius: 18 },
      paddings: { top: 18, bottom: 14, left: 16, right: 16 },
      content_constraint: { type: 'wrap_content' },
      items: [
        // Header
        container({
          orientation: 'horizontal',
          width: matchParent(),
          content_alignment_vertical: 'center',
          margins: { bottom: 10 },
          items: [
            container({
              orientation: 'vertical',
              width: weighted(1),
              items: [
                new DivText({
                  text: 'Confirm Sale',
                  font_size: 17,
                  font_weight: 'bold',
                  text_color: '#0F172A',
                  max_lines: 1,
                }),
                new DivText({
                  text: 'Review receipt before confirming',
                  font_size: 11,
                  text_color: '#64748B',
                  margins: { top: 2 },
                  max_lines: 1,
                }),
              ],
            }),
            container({
              width: { type: 'fixed', value: 30 },
              height: { type: 'fixed', value: 30 },
              background: [new DivSolidBackground({ color: '#F1F5F9' })],
              border: { corner_radius: 15 },
              content_alignment_horizontal: 'center',
              content_alignment_vertical: 'center',
              // Closing alone commits nothing and keeps the cart, so the operator can go back.
              actions: [setVar('confirm_close_x', 'owner.show_handoff_modal', 'closed')],
              items: [
                new DivText({
                  text: '✕',
                  font_size: 13,
                  font_weight: 'bold',
                  text_color: '#475569',
                  width: matchParent(),
                  text_alignment_horizontal: 'center',
                }),
              ],
            }),
          ],
        }),
        // Engine error, e.g. a balance rule that refused the commit
        container({
          orientation: 'vertical',
          width: matchParent(),
          margins: { bottom: 10 },
          paddings: { top: 8, bottom: 8, left: 10, right: 10 },
          background: [new DivSolidBackground({ color: '#FEE2E2' })],
          border: { corner_radius: 10 },
          visibility: expression("@{user.engine_error == '' ? 'gone' : 'visible'}"),
          items: [
            new DivText({
              text: expression('@{user.engine_error}'),
              font_size: 12,
              font_weight: 'bold',
              text_color: '#B91C1C',
            }),
          ],
        }),
        // Receipt preview
        new DivText({
          text: expression("@{owner.report_shop_name + ' • ' + owner.report_location}"),
          font_size: 13,
          font_weight: 'bold',
          text_color: '#0F172A',
          max_lines: 1,
        }),
        new DivText({
          text: expression("@{'Receipt #RCP-' + owner.cart_id + ' • ' + owner.confirm_time}"),
          font_size: 11,
          text_color: '#64748B',
          margins: { top: 2, bottom: 8 },
          max_lines: 1,
        }),
        container({
          orientation: 'vertical',
          width: matchParent(),
          paddings: { top: 6, bottom: 6 },
          items: [
            listBlock('owner.cart_lines_json', confirmLineRowCard, 4, 'No items in cart'),
          ],
        }),
        container({
          width: matchParent(),
          height: { type: 'fixed', value: 1 },
          background: [new DivSolidBackground({ color: '#E2E8F0' })],
          margins: { top: 4, bottom: 10 },
          items: [],
        }),
        container({
          orientation: 'horizontal',
          width: matchParent(),
          content_alignment_vertical: 'center',
          margins: { bottom: 12 },
          items: [
            new DivText({
              text: expression("@{toInteger(owner.cart_items)} @{toInteger(owner.cart_items) == 1 ? 'item' : 'items'} • @{owner.pay_method}"),
              font_size: 12,
              text_color: '#64748B',
              width: weighted(1),
              max_lines: 1,
            }),
            new DivText({
              text: expression('KES @{owner.cart_total}'),
              font_size: 20,
              font_weight: 'bold',
              text_color: '#0F172A',
              max_lines: 1,
            }),
          ],
        }),
        // Stacked so every label fits on a phone width without truncation
        confirmButton('confirm_print_btn', 'Confirm & Print Receipt', '#2563EB', '#FFFFFF', [
          ...confirmOrderActions('cnf_print'),
          {
            log_id: 'cnf_do_print',
            url: 'tools://print/print',
            payload: {
              options: {
                receipt:
                  '@{owner.report_shop_name}\nOrder #@{owner.last_receipt_id}\nItems: @{toInteger(owner.cart_items)}\nTotal: KES @{owner.last_paid_total}\nPaid: @{owner.last_paid_method}',
                align: 'left',
                cut: 'true',
              },
              output: { status: 'owner.print_status' },
            },
          },
          ...closeHandoffActions('cnf_print_done'),
        ]),
        confirmButton('confirm_qr_btn', 'Confirm & Transfer Receipt over QR', '#0F172A', '#FFFFFF', [
          ...confirmOrderActions('cnf_qr'),
          // The workspace's one Z-Report sheet, mounted on the hub: the cart reset does not
          // touch `owner.show_z_sheet`, so the QR opens on top of the closed confirm modal.
          ...openZReportActions('pos_z'),
          ...closeHandoffActions('cnf_qr_done'),
        ]),
        confirmButton('confirm_only_btn', 'Confirm', '#16A34A', '#FFFFFF', [
          ...confirmOrderActions('cnf_only'),
          ...closeHandoffActions('cnf_only_done'),
        ]),
        // The way out: Cancel keeps the cart for later, Cancel & reset drops it. Neither writes
        // an order record — the cart is in-card state until a Confirm commits it.
        container({
          orientation: 'horizontal',
          width: matchParent(),
          items: [
            confirmButton(
              'confirm_cancel_btn',
              'Cancel',
              '#F1F5F9',
              '#334155',
              [setVar('cnf_cancel_close', 'owner.show_handoff_modal', 'closed')],
              true,
            ),
            container({ width: { type: 'fixed', value: 8 } }),
            confirmButton(
              'confirm_cancel_reset_btn',
              'Cancel & reset',
              '#FEE2E2',
              '#B91C1C',
              [setVar('cnf_reset_msg', 'owner.sale_status', 'Ticket cleared'), ...closeHandoffActions('cnf_reset')],
              true,
            ),
          ],
        }),
      ],
    }),
  ],
})

/** The condition a scan uses to add the item itself: a hit, in `auto` mode. */
const AUTO_ADD = "owner.scan_found && owner.scan_add == 'auto'"

/**
 * Scan: read a barcode, resolve it against the catalogue, and land on the view the workspace's
 * `preferences.scan_view` names. The stored view is read first, so the setting is applied before
 * the scan acts on it rather than one scan late.
 */
const scanButton = container({
  orientation: 'horizontal',
  width: { type: 'wrap_content' },
  background: [new DivSolidBackground({ color: '#2563EB' })],
  border: { corner_radius: 10 },
  paddings: { left: 10, right: 10, top: 8, bottom: 8 },
  content_alignment_vertical: 'center',
  actions: [
    ...readScanPrefsActions('pos_scan'),
    // A new scan owns the banner: clear the previous code first, so a cancelled scan can
    // never present the last item as if it had just been read.
    setVar('pos_scan_reset_state', 'owner.scan_state', 'idle'),
    setVar('pos_scan_reset_found', 'owner.scan_found', false, 'boolean'),
    setVar('pos_scan_reset_code', 'owner.scanned_code', ''),
    setVar('pos_scan_reset_name', 'owner.scan_name', ''),
    setVar('pos_scan_reset_sku', 'owner.scan_sku', ''),
    setVar('pos_scan_reset_price', 'owner.scan_price', 0, 'number'),
    {
      log_id: 'pos_scan_barcode',
      url: 'tools://scan/scan?out=owner.scanned_code',
      payload: {
        options: { target_format: 'both', camera: 'true' },
        output: { raw_value: 'owner.scanned_code', status: 'owner.scan_status' },
      },
    },
    {
      log_id: 'pos_lookup_scanned',
      url: 'local-db://op/lookup.resolve',
      payload: {
        collection: 'inventory',
        value: '@{owner.scanned_code}',
        output: { ok: 'owner.scan_found', sku: 'owner.scan_sku', name: 'owner.scan_name', price: 'owner.scan_price' },
      },
    },
    setVar(
      'pos_scan_feedback',
      'owner.sale_status',
      expression(
        "@{owner.scan_found ? 'Matched ' + owner.scan_name : (owner.scanned_code != '' ? 'No match for ' + owner.scanned_code : 'Scan cancelled (' + owner.scan_status + ')')}",
      ),
    ),
    setVar(
      'pos_scan_banner',
      'owner.scan_state',
      expression("@{owner.scan_found ? 'found' : (owner.scanned_code != '' ? 'missing' : 'idle')}"),
    ),
    // A scan in `auto` adds the item here, in the same chain: the lookup has already written
    // the sku/name/price, so the append is one more action, not a second tap.
    ...addScannedItemActions('pos_scan_auto', AUTO_ADD),
    // A scan that read something lands where the operator configured it to; a cancelled scan
    // leaves the view alone, so a stray tap never switches the tab.
    setVar(
      'pos_scan_land',
      'owner.pos_view',
      expression("@{owner.scanned_code != '' ? owner.scan_view : owner.pos_view}"),
    ),
  ],
  items: [
    new DivImage({
      image_url: 'icons://native/scan',
      tint_color: '#FFFFFF',
      width: { type: 'fixed', value: 18 },
      height: { type: 'fixed', value: 18 },
      margins: { right: 6 },
    }),
    new DivText({ text: 'Scan', font_size: 13, font_weight: 'bold', text_color: '#FFFFFF', width: { type: 'wrap_content' } }),
  ],
})

/**
 * The scanner's settings entry: a gear beside Scan, opening the same modal a long-press on Scan
 * would. The mode is a workspace preference (`preferences.scan_view`), so it is read from the
 * tenant database as the modal opens and written back when the operator picks one.
 */
const scanSettingsButton = container({
  width: { type: 'fixed', value: 34 },
  height: { type: 'fixed', value: 34 },
  margins: { left: 6 },
  background: [new DivSolidBackground({ color: '#1E293B' })],
  border: { corner_radius: 10 },
  content_alignment_horizontal: 'center',
  content_alignment_vertical: 'center',
  actions: [
    ...readScanPrefsActions('pos_settings'),
    setVar('pos_settings_show', 'owner.show_scan_settings', 'open'),
    setVar('pos_settings_clear', 'owner.settings_status', ''),
  ],
  items: [
    new DivImage({
      image_url: 'icons://native/settings',
      tint_color: '#FFFFFF',
      width: { type: 'fixed', value: 18 },
      height: { type: 'fixed', value: 18 },
    }),
  ],
})

const mainPosLayer = container({
  orientation: 'vertical',
  width: matchParent(),
  height: matchParent(),
  background: [new DivSolidBackground({ color: '#F8FAFC' })],
  items: [
    headerBar(
      'QuickPOS Checkout',
      expression('@{owner.sale_status}'),
      container({
        orientation: 'horizontal',
        width: { type: 'wrap_content' },
        content_alignment_vertical: 'center',
        items: [
          scanButton,
          container({ width: { type: 'fixed', value: 6 } }),
          scanSettingsButton,
        ],
      }),
    ),
    container({
      orientation: 'horizontal',
      width: matchParent(),
      margins: { left: 12, right: 12, top: 10 },
      paddings: { left: 12, right: 12, top: 8, bottom: 8 },
      background: [new DivSolidBackground({ color: '#FEE2E2' })],
      border: { corner_radius: 10, stroke: { color: '#FCA5A5', width: 1 } },
      visibility: expression("@{user.engine_error != '' ? 'visible' : 'gone'}"),
      items: [new DivText({ text: expression('@{user.engine_error}'), font_size: 12, text_color: '#991B1B', width: weighted(1) })],
    }),
    container({
      orientation: 'vertical',
      width: matchParent(),
      paddings: { top: 12, bottom: 2, left: 12, right: 12 },
      items: [
        container({
          orientation: 'horizontal',
          width: matchParent(),
          background: [new DivSolidBackground({ color: '#E2E8F0' })],
          border: { corner_radius: 10 },
          paddings: { top: 4, bottom: 4, left: 4, right: 4 },
          items: [
            viewToggleTab('Quick Items', 'quick_items'),
            container({ width: { type: 'fixed', value: 4 } }),
            viewToggleTab(expression('Cart (@{toInteger(owner.cart_items)})'), 'cart'),
          ],
        }),
      ],
    }),
    container({
      orientation: 'vertical',
      width: matchParent(),
      height: weighted(1),
      items: [
        new DivState({
          id: 'pos_tab_content',
          width: matchParent(),
          height: matchParent(),
          state_id_variable: 'owner.pos_view',
          default_state_id: 'quick_items',
          states: [
            { state_id: 'quick_items', div: quickItemsView },
            { state_id: 'cart', div: cartView },
          ],
        }),
      ],
    }),
    container({
      orientation: 'vertical',
      width: matchParent(),
      background: [new DivSolidBackground({ color: '#FFFFFF' })],
      border: { stroke: { color: '#E2E8F0', width: 1 } },
      paddings: { top: 12, bottom: 14, left: 14, right: 14 },
      items: [
        container({
          orientation: 'horizontal',
          width: matchParent(),
          margins: { bottom: 12 },
          items: [
            paymentPill('M-Pesa', '#16A34A'),
            container({ width: { type: 'fixed', value: 8 } }),
            paymentPill('Cash', '#0F172A'),
            container({ width: { type: 'fixed', value: 8 } }),
            paymentPill('Card', '#2563EB'),
          ],
        }),
        container({
          orientation: 'horizontal',
          width: matchParent(),
          items: [
            container({
              width: { type: 'fixed', value: 76 },
              height: { type: 'fixed', value: 46 },
              background: [new DivSolidBackground({ color: '#FEE2E2' })],
              border: { corner_radius: 10 },
              content_alignment_horizontal: 'center',
              content_alignment_vertical: 'center',
              actions: [
                setVar('pos_clr_id', 'owner.cart_id', ''),
                setVar('pos_clr_items', 'owner.cart_items', 0, 'number'),
                setVar('pos_clr_total', 'owner.cart_total', '0.00'),
                setVar('pos_clr_val', 'owner.cart_total_value', 0, 'number'),
                setVar('pos_clr_lines', 'owner.cart_lines_json', '[]'),
                setVar('pos_clr_msg', 'owner.sale_status', 'Ticket cleared'),
                ...resetScanActions('pos_clr'),
              ],
              items: [new DivText({ text: 'Clear', font_size: 14, font_weight: 'bold', text_color: '#DC2626', width: matchParent(), text_alignment_horizontal: 'center' })],
            }),
            container({ width: { type: 'fixed', value: 8 } }),
            container({
              width: weighted(1),
              height: { type: 'fixed', value: 46 },
              background: [{ type: 'solid', color: expression("@{owner.cart_items > 0 ? '#16A34A' : '#94A3B8'}") }],
              border: { corner_radius: 10 },
              content_alignment_horizontal: 'center',
              content_alignment_vertical: 'center',
              actions: [
                // Charge only opens the confirm modal: the receipt is stamped, committed and
                // paid by `confirmOrderActions` once the operator has reviewed it.
                setVar('charge_clear_err', 'user.engine_error', ''),
                setVar(
                  'charge_set_time',
                  'owner.confirm_time',
                  // A typed `set_variable` is evaluated by DivKit itself, so it may only use
                  // DivKit's own function names (`nowLocal`, `formatDateAsLocal`).
                  expression("@{formatDateAsLocal(nowLocal(), 'dd MMM yyyy HH:mm')}"),
                ),
                setVar(
                  'charge_open_confirm',
                  'owner.show_handoff_modal',
                  expression("@{owner.cart_items > 0 ? 'open' : 'closed'}"),
                ),
                setVar(
                  'charge_empty_status',
                  'owner.sale_status',
                  expression("@{owner.cart_items > 0 ? 'Review receipt to confirm' : 'Add an item first'}"),
                ),
              ],
              items: [new DivText({ text: expression('Charge KES @{owner.cart_total}'), font_size: 15, font_weight: 'bold', text_color: '#FFFFFF', width: matchParent(), text_alignment_horizontal: 'center' })],
            }),
          ],
        }),
      ],
    }),
  ],
})

/** One choice in the scanner settings modal; the active value is filled in. */
const settingsOption = (label: string, activeExpr: string, actions: any[], logId: string) =>
  container({
    width: weighted(1),
    height: { type: 'fixed', value: 40 },
    border: { corner_radius: 10 },
    background: [new DivSolidBackground({ color: expression(`@{${activeExpr} ? '#0F172A' : '#E2E8F0'}`) })],
    content_alignment_horizontal: 'center',
    content_alignment_vertical: 'center',
    actions,
    items: [
      new DivText({
        text: label,
        font_size: 13,
        font_weight: 'bold',
        width: matchParent(),
        text_alignment_horizontal: 'center',
        text_color: expression(`@{${activeExpr} ? '#FFFFFF' : '#475569'}`),
      }),
    ],
  })

/**
 * A stored preference pill.
 *
 * The row's id is read in the pill's own chain, not inherited from the gear that opened the
 * modal: a write with a blank id would insert a second row for the same key, and the unique key
 * rejects it.
 */
const prefOption = (opts: {
  label: string
  activeExpr: string
  read: (logId: string) => any
  write: (logId: string) => any[]
  logId: string
}) =>
  settingsOption(opts.label, opts.activeExpr, [opts.read(opts.logId), ...opts.write(opts.logId)], opts.logId)

/**
 * Scanner settings — the workspace's own preference, not the terminal's.
 *
 * The setting is stored in the tenant database (`preferences.scan_view`), so it travels with the
 * workspace and survives a restart; `settings_option_*` are the two values the card can act on.
 */
const scanSettingsLayer = container({
  orientation: 'vertical',
  width: matchParent(),
  height: matchParent(),
  background: [new DivSolidBackground({ color: '#990F172A' })],
  content_alignment_horizontal: 'center',
  content_alignment_vertical: 'center',
  paddings: { left: 18, right: 18, top: 20, bottom: 20 },
  visibility: expression("@{owner.show_scan_settings == 'open' ? 'visible' : 'gone'}"),
  items: [
    scrollPanel({
      orientation: 'vertical',
      width: matchParent(),
      background: [new DivSolidBackground({ color: '#FFFFFF' })],
      border: { corner_radius: 18 },
      paddings: { top: 18, bottom: 14, left: 16, right: 16 },
      content_constraint: { type: 'wrap_content' },
      items: [
        container({
          orientation: 'horizontal',
          width: matchParent(),
          content_alignment_vertical: 'center',
          margins: { bottom: 12 },
          items: [
            container({
              orientation: 'vertical',
              width: weighted(1),
              items: [
                new DivText({ text: 'Scanner settings', font_size: 17, font_weight: 'bold', text_color: '#0F172A' }),
                new DivText({ text: 'Applies to this workspace', font_size: 11, text_color: '#64748B', margins: { top: 2 } }),
              ],
            }),
            container({
              width: { type: 'fixed', value: 30 },
              height: { type: 'fixed', value: 30 },
              background: [new DivSolidBackground({ color: '#F1F5F9' })],
              border: { corner_radius: 15 },
              content_alignment_horizontal: 'center',
              content_alignment_vertical: 'center',
              actions: [setVar('scan_settings_close', 'owner.show_scan_settings', 'closed')],
              items: [
                new DivText({
                  text: '✕',
                  font_size: 13,
                  font_weight: 'bold',
                  text_color: '#475569',
                  width: matchParent(),
                  text_alignment_horizontal: 'center',
                }),
              ],
            }),
          ],
        }),
        new DivText({ text: 'Where a scan lands', font_size: 12, font_weight: 'bold', text_color: '#334155', margins: { bottom: 6 } }),
        container({
          orientation: 'horizontal',
          width: matchParent(),
          items: [
            prefOption({
              label: 'Quick Items',
              activeExpr: "owner.scan_view == 'quick_items'",
              read: readScanViewAction,
              write: (id) => setScanViewActions(id, 'quick_items'),
              logId: 'scan_settings_quick',
            }),
            container({ width: { type: 'fixed', value: 8 } }),
            prefOption({
              label: 'Cart',
              activeExpr: "owner.scan_view == 'cart'",
              read: readScanViewAction,
              write: (id) => setScanViewActions(id, 'cart'),
              logId: 'scan_settings_cart',
            }),
          ],
        }),
        new DivText({
          text: 'After a scan',
          font_size: 12,
          font_weight: 'bold',
          text_color: '#334155',
          margins: { top: 14, bottom: 6 },
        }),
        container({
          orientation: 'horizontal',
          width: matchParent(),
          items: [
            prefOption({
              label: 'Add to ticket',
              activeExpr: "owner.scan_add == 'auto'",
              read: readScanAddAction,
              write: (id) => setScanAddActions(id, 'auto'),
              logId: 'scan_settings_auto',
            }),
            container({ width: { type: 'fixed', value: 8 } }),
            prefOption({
              label: 'Review first',
              activeExpr: "owner.scan_add == 'manual'",
              read: readScanAddAction,
              write: (id) => setScanAddActions(id, 'manual'),
              logId: 'scan_settings_manual',
            }),
          ],
        }),
        new DivText({
          text: 'Add to ticket puts a hit straight on the ticket and opens the cart; Review first waits for + Add on the banner.',
          font_size: 11,
          text_color: '#64748B',
          margins: { top: 10 },
        }),
        new DivText({
          text: expression('@{owner.settings_status}'),
          font_size: 11,
          font_weight: 'bold',
          text_color: '#059669',
          margins: { top: 8 },
          visibility: expression("@{owner.settings_status != '' ? 'visible' : 'gone'}"),
        }),
      ],
    }),
  ],
})

export const posCard = divCard({}, {
  log_id: 'styled_pos_card',
  variables,
  states: [
    {
      state_id: 0,
      div: container({
        orientation: 'overlap',
        width: matchParent(),
        height: matchParent(),
        items: [mainPosLayer, handoffModalLayer, scanSettingsLayer],
      }),
    },
  ],
})