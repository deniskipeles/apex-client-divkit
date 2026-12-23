import {
  ArrayVariable,
  DivActionSetVariable,
  DivImage,
  DivSolidBackground,
  DivText,
  IntegerValue,
  IntegerVariable,
  NumberVariable,
  StringVariable,
  expression,
  matchParent,
  weighted,
} from '@divkitframework/jsonbuilder'
import { bottomSheet } from '../../../core/kit/custom.ts'
import { container, setVar } from './shared.ts'

/**
 * The Z-Report receipt-transfer sheet, shared by the Sales history card and the POS card.
 *
 * It is mounted exactly once — on the hub's overlap layer — so the workspace carries a single
 * `ModalBottomSheet` and the QR/timer state is declared once. Both tabs only push
 * `openZReportActions(...)` at it.
 */

export const MAX_QR_CHUNKS = 8
export const qrSlotIndexes = Array.from({ length: MAX_QR_CHUNKS }, (_, i) => i)

/** `set_variable` on an integer variable; the expression is evaluated by DivKit per tick. */
const setIntVar = (logId: string, variable_name: string, value: any) => ({
  log_id: logId,
  typed: new DivActionSetVariable({ variable_name, value: new IntegerValue({ value }) }),
})

export const zReportVariables = [
  new StringVariable({ name: 'owner.show_z_sheet', value: 'closed' }),
  new StringVariable({ name: 'owner.z_payload_json', value: '' }),
  new StringVariable({ name: 'owner.z_checksum', value: '' }),
  new ArrayVariable({ name: 'owner.z_chunks', value: [] }),
  new IntegerVariable({ name: 'owner.z_chunk_count', value: 0 }),
  new IntegerVariable({ name: 'owner.z_qr_index', value: 0 }),
  ...qrSlotIndexes.map((i) => new StringVariable({ name: `owner.z_qr_${i}`, value: '' })),
  new StringVariable({ name: 'owner.z_auto_swap', value: 'on' }),
  new StringVariable({ name: 'owner.z_timer_state', value: 'stopped' }),
  new StringVariable({ name: 'owner.qr_status', value: 'IDLE' }),
  new StringVariable({ name: 'owner.push_id', value: '' }),
  new StringVariable({ name: 'owner.push_status', value: 'IDLE' }),
  new NumberVariable({ name: 'owner.sel_item_count', value: 0 }),
]

// Parenthesized so ternary precedence never leaks when combined with other operators
export const qrTotalExpr = `(toInteger(owner.z_chunk_count) > ${MAX_QR_CHUNKS} ? ${MAX_QR_CHUNKS} : toInteger(owner.z_chunk_count))`
export const safeIndexExpr = `(toInteger(owner.z_qr_index) < ${qrTotalExpr} ? toInteger(owner.z_qr_index) : 0)`
const nextQrIndexExpr = `@{${qrTotalExpr} > 0 ? toInteger((${safeIndexExpr} + 1) % ${qrTotalExpr}) : 0}`
const prevQrIndexExpr = `@{${qrTotalExpr} > 0 ? toInteger((${safeIndexExpr} + ${qrTotalExpr} - 1) % ${qrTotalExpr}) : 0}`

export const activeQrUriExpr =
  "@{owner.z_qr_0 == '' ? '' : " +
  `(${safeIndexExpr} == 0 ? owner.z_qr_0 : ` +
  `(${safeIndexExpr} == 1 ? owner.z_qr_1 : ` +
  `(${safeIndexExpr} == 2 ? owner.z_qr_2 : ` +
  `(${safeIndexExpr} == 3 ? owner.z_qr_3 : ` +
  `(${safeIndexExpr} == 4 ? owner.z_qr_4 : ` +
  `(${safeIndexExpr} == 5 ? owner.z_qr_5 : ` +
  `(${safeIndexExpr} == 6 ? owner.z_qr_6 : owner.z_qr_7)))))))` +
  '}'

// ---------------------------------------------------------------------------
// 600ms Direct Swap Timer & Reactive Triggers (declared on the hub card)
// ---------------------------------------------------------------------------
export const zReportTimers = [
  {
    id: 'z_qr_carousel_timer',
    duration: 0,
    tick_interval: 600,
    tick_actions: [setIntVar('next_z_qr_image', 'owner.z_qr_index', expression(nextQrIndexExpr))],
  },
]

export const zReportVariableTriggers = [
  {
    condition: expression(
      `@{owner.show_z_sheet == 'open' && owner.z_auto_swap == 'on' && ${qrTotalExpr} >= 2 && owner.z_timer_state == 'stopped'}`,
    ),
    mode: 'on_condition' as const,
    actions: [
      {
        log_id: 'auto_start_z_qr_timer',
        url: 'div-action://timer?id=z_qr_carousel_timer&action=start',
      },
      setVar('mark_z_timer_running', 'owner.z_timer_state', 'running'),
    ],
  },
  {
    condition: expression(
      `@{((owner.show_z_sheet != 'open' || owner.z_auto_swap != 'on' || ${qrTotalExpr} < 2) && owner.z_timer_state == 'running')}`,
    ),
    mode: 'on_condition' as const,
    actions: [
      {
        log_id: 'auto_stop_z_qr_timer',
        url: 'div-action://timer?id=z_qr_carousel_timer&action=stop',
      },
      setVar('mark_z_timer_stopped', 'owner.z_timer_state', 'stopped'),
    ],
  },
]

/**
 * Packs the selected receipt, generates one QR per chunk and opens the sheet.
 *
 * Every caller sets `owner.sel_order_id` first (the Sales card from its receipt modal, the POS
 * card from the confirmed sale), so one action list serves both screens.
 */
export const openZReportActions = (prefix: string) => [
  ...qrSlotIndexes.map((i) => setVar(`${prefix}_clr_qr_${i}`, `owner.z_qr_${i}`, '')),
  setIntVar(`${prefix}_reset_qr_idx`, 'owner.z_qr_index', 0),
  setVar(`${prefix}_reset_chunks`, 'owner.z_chunks', []),
  setIntVar(`${prefix}_reset_chunk_count`, 'owner.z_chunk_count', 0),
  setVar(`${prefix}_enable_auto_swap`, 'owner.z_auto_swap', 'on'),
  {
    log_id: `${prefix}_sync_shop_name`,
    url: 'local-db://op/db.update',
    payload: {
      collection: 'orders',
      id: '@{owner.sel_order_id}',
      data: { shop_name: '@{owner.report_shop_name}' },
    },
  },
  {
    log_id: `${prefix}_pack_receipt`,
    url: 'local-db://op/doc.pack',
    payload: {
      collection: 'orders',
      id: '@{owner.sel_order_id}',
      chunk_bytes: 360,
      output: {
        payload_json: 'owner.z_payload_json',
        checksum: 'owner.z_checksum',
        chunks_json: 'owner.z_chunks',
        chunk_count: 'owner.z_chunk_count',
      },
    },
  },
  ...qrSlotIndexes.map((i) => ({
    log_id: `${prefix}_gen_qr_${i}`,
    url: 'tools://code-generate/generate',
    payload: {
      options: {
        content:
          i === 0
            ? '@{getArrayOptString(owner.z_chunks, 0, owner.z_payload_json)}'
            : `@{getArrayOptString(owner.z_chunks, ${i}, '')}`,
        format: 'qr',
        width: '480',
        height: '480',
        // `#RCP-10` → `receipt/RCP-10`: the engine strips `#` (a URL fragment in a `file://`
        // URI) and writes `media/receipt/<receipt-id>/qr_<n>.png`.
        subdir:
          "@{owner.sel_receipt_id != '' ? 'receipt/' + owner.sel_receipt_id : 'receipt/order-' + owner.sel_order_id}",
        filename: `qr_${i}.png`,
        ...(i === 0 ? { clean_dir: 'true' } : {}),
      },
      output: { uri: `owner.z_qr_${i}`, status: 'owner.qr_status' },
    },
  })),
  {
    log_id: `${prefix}_report_push`,
    url: 'tools://push/send_alert',
    payload: {
      options: {
        title: 'Z-Report Generated',
        message:
          '@{owner.sel_receipt_id} • @{owner.report_shop_name} (@{owner.report_location}) by @{owner.report_attendant}',
        channel: 'orders_dispatch',
        priority: 'high',
      },
      output: { notification_id: 'owner.push_id', status: 'owner.push_status' },
    },
  },
  setVar(`${prefix}_sheet_open`, 'owner.show_z_sheet', 'open'),
]

// ---------------------------------------------------------------------------
// The sheet (600ms Direct Swap QR viewport)
// ---------------------------------------------------------------------------
export const zReportBottomSheet = bottomSheet({
  id: 'z_report_bottom_sheet',
  visible: expression("@{owner.show_z_sheet == 'open'}") as unknown as string,
  title: 'Z-Report · Receipt Transfer QR',
  // Same actions as the sheet's Close button: a typed `set_variable` runs in memory, so Back /
  // scrim / swipe neither round-trips through the router nor leaves the 600ms carousel running
  // (`z_auto_swap` off is what stops the timer trigger).
  dismiss: [
    setVar('z_sheet_dismiss_auto_off', 'owner.z_auto_swap', 'off'),
    setVar('close_z_sheet_dismiss', 'owner.show_z_sheet', 'closed'),
  ],
  body: [
    container({
      orientation: 'vertical',
      width: matchParent(),
      paddings: { bottom: 8 },
      items: [
        // Top Report Info & Receipt Summary Header
        container({
          orientation: 'vertical',
          width: matchParent(),
          paddings: { top: 12, bottom: 12, left: 14, right: 14 },
          background: [new DivSolidBackground({ color: '#0F172A' })],
          border: { corner_radius: 14 },
          items: [
            new DivText({
              text: expression(
                "@{(owner.sel_receipt_id != '' ? owner.sel_receipt_id : 'Order #' + owner.sel_order_id) + ' • KES ' + owner.sel_amount}",
              ),
              font_size: 16,
              font_weight: 'bold',
              text_color: '#FFFFFF',
              max_lines: 1,
            }),
            new DivText({
              text: expression(
                "@{owner.report_shop_name + ' • ' + owner.report_location + ' • Attendant: ' + owner.report_attendant}",
              ),
              font_size: 12,
              text_color: '#CBD5E1',
              margins: { top: 3 },
              max_lines: 2,
            }),
            new DivText({
              text: expression(
                `@{${qrTotalExpr} >= 2 ? 'Multi-chunk transfer • 600ms direct swap (' + toString(${qrTotalExpr}) + ' QRs)' : 'Single QR transfer • Static'}`,
              ),
              font_size: 11,
              text_color: '#38BDF8',
              margins: { top: 4 },
              max_lines: 1,
            }),
          ],
        }),
        // QR viewport only — the QR fills the whole box (no tint_color on the QR image)
        container({
          orientation: 'vertical',
          width: matchParent(),
          height: { type: 'fixed', value: 280 },
          margins: { top: 12 },
          background: [new DivSolidBackground({ color: '#FFFFFF' })],
          border: {
            corner_radius: 16,
            stroke: {
              color: expression(`@{${qrTotalExpr} >= 2 ? '#3B82F6' : '#CBD5E1'}`),
              width: 2,
            },
          },
          content_alignment_horizontal: 'center',
          content_alignment_vertical: 'center',
          items: [
            new DivImage({
              image_url: expression(activeQrUriExpr),
              width: matchParent(),
              height: matchParent(),
              scale: 'fit',
              preload_required: true,
              visibility: expression("@{owner.z_qr_0 != '' ? 'visible' : 'gone'}"),
            }),
            new DivImage({
              image_url: 'icons://native/qr',
              tint_color: '#64748B',
              width: { type: 'fixed', value: 72 },
              height: { type: 'fixed', value: 72 },
              scale: 'fit',
              visibility: expression("@{owner.z_qr_0 == '' ? 'visible' : 'gone'}"),
            }),
          ],
        }),
        // Chunk count & checksum outside the QR box
        container({
          orientation: 'vertical',
          width: matchParent(),
          margins: { top: 10, bottom: 10 },
          paddings: { left: 4, right: 4 },
          items: [
            new DivText({
              text: expression(
                `@{'QR ' + toString(${safeIndexExpr} + 1) + ' of ' + toString(${qrTotalExpr} > 0 ? ${qrTotalExpr} : 1) + ' • Chunks: ' + toString(toInteger(owner.z_chunk_count))}`,
              ),
              font_size: 13,
              font_weight: 'bold',
              text_color: '#F8FAFC',
              text_alignment_horizontal: 'center',
            }),
            new DivText({
              text: expression("@{'Checksum: ' + owner.z_checksum + ' • Alert: ' + owner.push_status}"),
              font_size: 11,
              text_color: '#94A3B8',
              margins: { top: 3 },
              max_lines: 2,
              text_alignment_horizontal: 'center',
            }),
          ],
        }),
        // Chunk swap controls (auto 600ms / pause + manual prev / next)
        container({
          orientation: 'horizontal',
          width: matchParent(),
          margins: { bottom: 10 },
          items: [
            container({
              width: weighted(1),
              height: { type: 'fixed', value: 38 },
              background: [new DivSolidBackground({ color: '#1E293B' })],
              border: { corner_radius: 10 },
              content_alignment_horizontal: 'center',
              content_alignment_vertical: 'center',
              actions: [setIntVar('z_qr_prev', 'owner.z_qr_index', expression(prevQrIndexExpr))],
              items: [
                new DivText({
                  text: '← Prev',
                  font_size: 12,
                  font_weight: 'bold',
                  text_color: '#F8FAFC',
                  text_alignment_horizontal: 'center',
                }),
              ],
            }),
            container({ width: { type: 'fixed', value: 8 } }),
            container({
              width: weighted(1.2),
              height: { type: 'fixed', value: 38 },
              background: [
                new DivSolidBackground({
                  color: expression("@{owner.z_auto_swap == 'on' ? '#F59E0B' : '#2563EB'}"),
                }),
              ],
              border: { corner_radius: 10 },
              content_alignment_horizontal: 'center',
              content_alignment_vertical: 'center',
              actions: [
                setVar(
                  'z_qr_toggle_auto_swap',
                  'owner.z_auto_swap',
                  expression("@{owner.z_auto_swap == 'on' ? 'off' : 'on'}"),
                ),
              ],
              items: [
                new DivText({
                  text: expression("@{owner.z_auto_swap == 'on' ? 'Pause Swap' : 'Auto 600ms'}"),
                  font_size: 12,
                  font_weight: 'bold',
                  text_color: '#FFFFFF',
                  text_alignment_horizontal: 'center',
                }),
              ],
            }),
            container({ width: { type: 'fixed', value: 8 } }),
            container({
              width: weighted(1),
              height: { type: 'fixed', value: 38 },
              background: [new DivSolidBackground({ color: '#1E293B' })],
              border: { corner_radius: 10 },
              content_alignment_horizontal: 'center',
              content_alignment_vertical: 'center',
              actions: [setIntVar('z_qr_next', 'owner.z_qr_index', expression(nextQrIndexExpr))],
              items: [
                new DivText({
                  text: 'Next →',
                  font_size: 12,
                  font_weight: 'bold',
                  text_color: '#F8FAFC',
                  text_alignment_horizontal: 'center',
                }),
              ],
            }),
          ],
        }),
        // Close
        container({
          width: matchParent(),
          height: { type: 'fixed', value: 44 },
          background: [new DivSolidBackground({ color: '#0F172A' })],
          border: { corner_radius: 10 },
          content_alignment_horizontal: 'center',
          content_alignment_vertical: 'center',
          actions: [
            setVar('z_sheet_auto_off', 'owner.z_auto_swap', 'off'),
            setVar('close_z_sheet_btn', 'owner.show_z_sheet', 'closed'),
          ],
          items: [
            new DivText({
              text: 'Close',
              font_size: 13,
              font_weight: 'bold',
              text_color: '#FFFFFF',
              width: matchParent(),
              text_alignment_horizontal: 'center',
            }),
          ],
        }),
      ],
    }),
  ],
})
