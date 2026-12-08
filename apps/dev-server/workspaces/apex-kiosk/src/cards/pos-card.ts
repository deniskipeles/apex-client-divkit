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
import { inventoryList, inventorySearch, salesList } from '../queries.ts'
import { container, headerBar, listBlock, setVar } from './shared.ts'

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
  new StringVariable({ name: 'owner.show_handoff_modal', value: 'closed' }),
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

const upsertDraftOrderAction = (logId: string) => ({
  log_id: logId,
  url: 'local-db://op/db.upsert',
  payload: {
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

const appendLineAction = (logId: string, skuExpr: string, nameExpr: string, priceExpr: string) => ({
  log_id: logId,
  url: 'local-db://op/db.append_child',
  payload: {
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
        actions: [
          upsertDraftOrderAction(`${prefix}_scan_add_upsert`),
          appendLineAction(`${prefix}_scan_add_line`, '@{owner.scan_sku}', '@{owner.scan_name}', '@{owner.scan_price}'),
          setVar(`${prefix}_scan_add_status`, 'owner.sale_status', expression("@{'Added ' + owner.scan_name}")),
          setVar(`${prefix}_scan_clear_found`, 'owner.scan_found', false, 'boolean'),
          setVar(`${prefix}_scan_clear_state`, 'owner.scan_state', 'idle'),
        ],
        items: [new DivText({ text: '+ Add', font_size: 12, font_weight: 'bold', text_color: '#FFFFFF' })],
      }),
    ],
  })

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
        {
          type: 'input',
          id: 'pos_search_input',
          text_variable: 'owner.pos_search',
          hint_text: 'Search SKU, barcode or name',
          hint_color: '#94A3B8',
          text_color: '#0F172A',
          font_size: 13,
          native_interface: { color: '#00000000' },
          width: weighted(1),
          paddings: { top: 9, bottom: 9, left: 12, right: 12 },
          background: [{ type: 'solid', color: '#FFFFFF' }],
          border: { corner_radius: 10, stroke: { color: '#CBD5E1', width: 1 } },
          focus: {
            on_blur: [
              setVar('sync_pos_search_blur', 'owner.pos_search', expression('@{owner.pos_search}')),
              queryCatalogAction('pos_search_blur', true),
            ],
          },
        },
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
    container({
      orientation: 'vertical',
      width: matchParent(),
      background: [new DivSolidBackground({ color: '#FFFFFF' })],
      border: { corner_radius: 18 },
      paddings: { top: 18, bottom: 18, left: 16, right: 16 },
      items: [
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
                new DivText({ text: expression('Order #@{owner.last_receipt_id} Paid'), font_size: 17, font_weight: 'bold', text_color: '#0F172A' }),
                new DivText({
                  text: expression('KES @{owner.last_paid_total} via @{owner.last_paid_method}'),
                  font_size: 13,
                  font_weight: 'bold',
                  text_color: '#059669',
                  margins: { top: 2 },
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
              actions: closeHandoffActions('close_handoff_x'),
              items: [new DivText({ text: '✕', font_size: 13, font_weight: 'bold', text_color: '#475569', width: matchParent(), text_alignment_horizontal: 'center' })],
            }),
          ],
        }),
        new DivText({ text: 'Customer Handoff QR (doc.pack + code-generate)', font_size: 11, font_weight: 'bold', text_color: '#64748B', margins: { bottom: 8 } }),
        new DivImage({
          image_url: expression('@{owner.last_qr_uri}'),
          width: { type: 'fixed', value: 180 },
          height: { type: 'fixed', value: 180 },
          alignment_horizontal: 'center',
          background: [{ type: 'solid', color: '#F8FAFC' }],
          border: { corner_radius: 12, stroke: { color: '#E2E8F0', width: 1 } },
          visibility: expression("@{owner.last_qr_uri != '' ? 'visible' : 'gone'}"),
        }),
        new DivText({
          text: expression('Chunks: @{toInteger(owner.last_chunk_count)} • Print: @{owner.print_status}'),
          font_size: 11,
          text_color: '#64748B',
          text_alignment_horizontal: 'center',
          margins: { top: 8, bottom: 14 },
        }),
        container({
          orientation: 'horizontal',
          width: matchParent(),
          items: [
            container({
              width: weighted(1),
              height: { type: 'fixed', value: 42 },
              background: [new DivSolidBackground({ color: '#EFF6FF' })],
              border: { corner_radius: 10 },
              margins: { right: 8 },
              content_alignment_horizontal: 'center',
              content_alignment_vertical: 'center',
              actions: [
                {
                  log_id: 'handoff_print',
                  url: 'tools://print/print',
                  payload: {
                    options: {
                      receipt: 'APEX MARKET\nOrder #@{owner.last_receipt_id}\nTotal: KES @{owner.last_paid_total}\nPaid: @{owner.last_paid_method}',
                      align: 'left',
                      cut: 'true',
                    },
                    output: { status: 'owner.print_status' },
                  },
                },
              ],
              items: [new DivText({ text: 'Print Receipt', font_size: 13, font_weight: 'bold', text_color: '#2563EB', width: matchParent(), text_alignment_horizontal: 'center' })],
            }),
            container({
              width: weighted(1),
              height: { type: 'fixed', value: 42 },
              background: [new DivSolidBackground({ color: '#F1F5F9' })],
              border: { corner_radius: 10 },
              margins: { right: 8 },
              content_alignment_horizontal: 'center',
              content_alignment_vertical: 'center',
              actions: [
                {
                  log_id: 'handoff_copy',
                  url: 'tools://clipboard/copy',
                  payload: { options: { op: 'copy', text: '@{owner.last_payload_json}' }, output: { status: 'owner.clipboard_status' } },
                },
              ],
              items: [new DivText({ text: 'Copy Data', font_size: 13, font_weight: 'bold', text_color: '#0F172A', width: matchParent(), text_alignment_horizontal: 'center' })],
            }),
            container({
              width: weighted(1),
              height: { type: 'fixed', value: 42 },
              background: [new DivSolidBackground({ color: '#0F172A' })],
              border: { corner_radius: 10 },
              content_alignment_horizontal: 'center',
              content_alignment_vertical: 'center',
              actions: closeHandoffActions('handoff_done'),
              items: [new DivText({ text: 'Done', font_size: 13, font_weight: 'bold', text_color: '#FFFFFF', width: matchParent(), text_alignment_horizontal: 'center' })],
            }),
          ],
        }),
      ],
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
        background: [new DivSolidBackground({ color: '#2563EB' })],
        border: { corner_radius: 10 },
        paddings: { left: 10, right: 10, top: 8, bottom: 8 },
        content_alignment_vertical: 'center',
        actions: [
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
        ],
        items: [
          new DivImage({ image_url: 'icons://native/scan', tint_color: '#FFFFFF', width: { type: 'fixed', value: 18 }, height: { type: 'fixed', value: 18 }, margins: { right: 6 } }),
          new DivText({ text: 'Scan', font_size: 13, font_weight: 'bold', text_color: '#FFFFFF', width: { type: 'wrap_content' } }),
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
          content_alignment_vertical: 'center',
          margins: { top: 6, bottom: 12 },
          items: [
            new DivText({ text: expression('@{toInteger(owner.cart_items)} pcs • @{owner.pay_method}'), font_size: 13, font_weight: 'bold', text_color: '#64748B', width: weighted(1) }),
            new DivText({ text: expression('KES @{owner.cart_total}'), font_size: 20, font_weight: 'bold', text_color: '#0F172A' }),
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
                {
                  log_id: 'charge_update_meta',
                  url: 'local-db://op/db.update',
                  payload: {
                    collection: 'orders',
                    id: '@{owner.cart_id}',
                    data: {
                      payment_method: '@{owner.pay_method}',
                      shop_name: 'APEX Market',
                      shop_terminal: 'POS-001',
                      receipt_no: '#RCP-@{owner.cart_id}',
                      created_at: "@{format_date(now(), 'MMM dd, HH:mm')}",
                    },
                  },
                },
                {
                  log_id: 'charge_commit_order',
                  url: 'local-db://op/db.commit',
                  payload: { collection: 'orders', id: '@{owner.cart_id}', output: { status: 'owner.cart_status', total_display: 'owner.last_paid_total' } },
                },
                {
                  log_id: 'charge_mark_paid',
                  url: 'local-db://op/db.update',
                  payload: { collection: 'orders', id: '@{owner.cart_id}', data: { status: 'paid' } },
                },
                {
                  log_id: 'charge_pack_qr',
                  url: 'local-db://op/doc.pack',
                  payload: {
                    collection: 'orders',
                    id: '@{owner.cart_id}',
                    chunk_bytes: 500,
                    output: {
                      id: 'owner.last_receipt_id',
                      payload_json: 'owner.last_payload_json',
                      checksum: 'owner.last_checksum',
                      chunks_json: 'owner.last_chunks_json',
                      chunk_count: 'owner.last_chunk_count',
                    },
                  },
                },
                {
                  log_id: 'charge_generate_qr',
                  url: 'tools://code-generate/generate',
                  payload: {
                    options: { content: '@{owner.last_payload_json}', format: 'qr', width: '360', height: '360' },
                    output: { uri: 'owner.last_qr_uri', status: 'owner.qr_status' },
                  },
                },
                {
                  log_id: 'charge_refresh_sales',
                  url: 'local-db://op/db.query',
                  payload: {
                    ...salesList(),
                    output: { _json: 'owner.sales_json', _count: 'owner.sales_count' },
                  },
                },
                setVar('charge_paid_method', 'owner.last_paid_method', expression('@{owner.pay_method}')),
                setVar('charge_paid_total', 'owner.last_paid_total', expression('@{owner.cart_total}')),
                setVar('charge_sale_status', 'owner.sale_status', expression("@{'Paid KES ' + owner.cart_total + ' via ' + owner.pay_method}")),
                setVar('charge_open_handoff', 'owner.show_handoff_modal', 'open'),
              ],
              items: [new DivText({ text: expression('Charge KES @{owner.cart_total}'), font_size: 15, font_weight: 'bold', text_color: '#FFFFFF', width: matchParent(), text_alignment_horizontal: 'center' })],
            }),
          ],
        }),
      ],
    }),
  ],
})

export const posCard = divCard({}, {
  log_id: 'styled_pos_card',
  variables,
  states: [{ state_id: 0, div: container({ orientation: 'overlap', width: matchParent(), height: matchParent(), items: [mainPosLayer, handoffModalLayer] }) }],
})