import {
  ArrayVariable,
  BooleanVariable,
  DivActionSetVariable,
  DivGallery,
  DivImage,
  DivSolidBackground,
  DivText,
  IntegerValue,
  IntegerVariable,
  NumberVariable,
  StringVariable,
  divCard,
  expression,
  matchParent,
  weighted,
} from '@divkitframework/jsonbuilder'
import { paymentMethodTotal, salesList, type PaymentMethod } from '../queries.ts'
import { container, filterPill, formInput, headerBar, kpiCard, listBlock, setVar } from './shared.ts'
import { openZReportActions, zReportTimers, zReportVariableTriggers, zReportVariables } from './z-report-sheet.ts'
import { scrollPanel } from '../../../core/kit/div.ts'

const variables = [
  new StringVariable({ name: 'owner.pay_filter', value: 'All' }),
  new StringVariable({ name: 'owner.sales_subtitle', value: 'Live SQLite Order Ledger' }),
  new StringVariable({ name: 'owner.sales_json', value: '[]' }),
  new NumberVariable({ name: 'owner.sales_count', value: 0 }),

  // Report Info modal state & form fields
  new StringVariable({ name: 'owner.show_report_info_modal', value: 'closed' }),
  new StringVariable({ name: 'owner.report_shop_name', value: 'APEX Market' }),
  new StringVariable({ name: 'owner.report_location', value: 'Nairobi CBD' }),
  new StringVariable({ name: 'owner.report_attendant', value: 'Cashier 01' }),

  // The Z-Report sheet's state, shared with the POS card (one sheet, mounted on the hub).
  ...zReportVariables,

  // Receipt detail modal state
  new StringVariable({ name: 'owner.show_receipt_modal', value: 'closed' }),
  new StringVariable({ name: 'owner.sel_order_id', value: '' }),
  new StringVariable({ name: 'owner.sel_receipt_id', value: '' }),
  new StringVariable({ name: 'owner.sel_time', value: '' }),
  new StringVariable({ name: 'owner.sel_method', value: 'M-Pesa' }),
  new StringVariable({ name: 'owner.sel_amount', value: '0.00' }),
  new NumberVariable({ name: 'owner.sel_item_count', value: 0 }),
  new StringVariable({ name: 'owner.sel_status', value: 'paid' }),
  new StringVariable({ name: 'owner.sel_lines_json', value: '[]' }),
  new StringVariable({ name: 'owner.sel_payload_json', value: '' }),
  new StringVariable({ name: 'owner.print_status', value: 'IDLE' }),
  new StringVariable({ name: 'owner.clipboard_status', value: 'IDLE' }),
  new BooleanVariable({ name: 'owner.bio_ok', value: false }),
  new StringVariable({ name: 'owner.bio_status', value: 'IDLE' }),

  // Settled totals footer
  new NumberVariable({ name: 'owner.total_mpesa', value: 0 }),
  new NumberVariable({ name: 'owner.total_cash', value: 0 }),
  new NumberVariable({ name: 'owner.total_card', value: 0 }),
  new NumberVariable({ name: 'owner.count_mpesa', value: 0 }),
  new NumberVariable({ name: 'owner.count_cash', value: 0 }),
  new NumberVariable({ name: 'owner.count_card', value: 0 }),
]

function queryOrdersAction(logId: string, method?: PaymentMethod) {
  return {
    log_id: logId,
    url: 'local-db://op/db.query',
    payload: {
      ...salesList(method),
      output: { _json: 'owner.sales_json', _count: 'owner.sales_count' },
    },
  }
}

/**
 * Reload the whole ledger — and reset the chip that would otherwise caption it wrongly.
 *
 * `owner.pay_filter` is a workspace variable, so it outlives a tab switch and a charge. The
 * reload here is deliberately unfiltered (`salesList()`), so leaving the chip on M-Pesa put
 * "PAYMENT FILTER: M-Pesa" and an M-Pesa count above a list holding every method: the filtered
 * view reported a count no filter produced, and a receipt the operator had filtered *out* (a cash
 * one) was still on screen.
 */
export const salesLedgerActions = (logId: string) => [
  setVar(`${logId}_filter`, 'owner.pay_filter', 'All'),
  queryOrdersAction(logId),
]

const methodTotalAction = (logId: string, method: PaymentMethod, key: string) => ({
  log_id: logId,
  url: 'local-db://op/db.query',
  payload: {
    ...paymentMethodTotal(method),
    output: { total: `owner.total_${key}`, order_count: `owner.count_${key}` },
  },
})

export const salesTotalsActions = [
  methodTotalAction('sales_total_mpesa', 'M-Pesa', 'mpesa'),
  methodTotalAction('sales_total_cash', 'Cash', 'cash'),
  methodTotalAction('sales_total_card', 'Card', 'card'),
]

const methodTotalTile = (
  method: PaymentMethod,
  key: string,
  labelColor: string,
  alignment: 'start' | 'center' | 'end',
) =>
  container({
    orientation: 'vertical',
    width: weighted(1),
    paddings: { top: 2, bottom: 2 },
    actions: [setVar(`footer_filter_${key}`, 'owner.pay_filter', method), queryOrdersAction(`footer_query_${key}`, method)],
    items: [
      new DivText({ text: method.toUpperCase(), font_size: 10, font_weight: 'bold', text_color: labelColor, text_alignment_horizontal: alignment }),
      new DivText({
        text: expression(`KES @{owner.total_${key}}`),
        font_size: 15,
        font_weight: 'bold',
        text_color: '#0F172A',
        text_alignment_horizontal: alignment,
        margins: { top: 2 },
      }),
      new DivText({
        text: expression(
          `@{toInteger(owner.count_${key})} paid • @{owner.pay_filter == '${method}' ? 'showing' : 'tap to filter'}`,
        ),
        font_size: 9,
        text_color: '#94A3B8',
        text_alignment_horizontal: alignment,
        margins: { top: 1 },
      }),
    ],
  })

const saleRowCard = container({
  orientation: 'horizontal',
  width: matchParent(),
  background: [new DivSolidBackground({ color: '#FFFFFF' })],
  border: { corner_radius: 14, stroke: { color: '#E2E8F0', width: 1 } },
  paddings: { top: 12, bottom: 12, left: 12, right: 12 },
  content_alignment_vertical: 'center',
  actions: [
    {
      log_id: 'sales_open_order',
      url: 'local-db://op/db.query_one',
      payload: {
        collection: 'orders',
        where: [{ field: 'id', op: '=', value: '@{item.id}' }],
        output: {
          id: 'owner.sel_order_id',
          receipt_no: 'owner.sel_receipt_id',
          created_at: 'owner.sel_time',
          payment_method: 'owner.sel_method',
          total_display: 'owner.sel_amount',
          item_count: 'owner.sel_item_count',
          status: 'owner.sel_status',
          lines_json: 'owner.sel_lines_json',
          payload_json: 'owner.sel_payload_json',
        },
      },
    },
    setVar('sales_reset_bio', 'owner.bio_ok', false, 'boolean'),
    setVar('sales_open_modal', 'owner.show_receipt_modal', 'open'),
  ],
  items: [
    container({
      width: { type: 'fixed', value: 42 },
      height: { type: 'fixed', value: 42 },
      background: [{ type: 'solid', color: expression("@{item.payment_method == 'M-Pesa' ? '#DCFCE7' : (item.payment_method == 'Card' ? '#EFF6FF' : '#F1F5F9')}") }],
      border: { corner_radius: 10 },
      content_alignment_horizontal: 'center',
      content_alignment_vertical: 'center',
      margins: { right: 10 },
      items: [
        new DivImage({
          image_url: 'icons://native/receipt',
          tint_color: expression("@{item.payment_method == 'M-Pesa' ? '#16A34A' : (item.payment_method == 'Card' ? '#2563EB' : '#475569')}"),
          width: { type: 'fixed', value: 20 },
          height: { type: 'fixed', value: 20 },
        }),
      ],
    }),
    container({
      orientation: 'vertical',
      width: weighted(1),
      margins: { right: 8 },
      items: [
        new DivText({ text: expression("@{item.receipt_no != '' ? item.receipt_no : 'Order #' + item.id}"), font_size: 13, font_weight: 'bold', text_color: '#0F172A', max_lines: 1 }),
        new DivText({ text: expression('@{toInteger(item.item_count)} @{toInteger(item.item_count) == 1 ? \'item\' : \'items\'} • @{item.payment_method} • @{item.created_at}'), font_size: 11, text_color: '#64748B', margins: { top: 3 }, max_lines: 1 }),
      ],
    }),
    container({
      orientation: 'vertical',
      width: { type: 'wrap_content' },
      items: [
        new DivText({
          text: expression('KES @{item.total_display}'),
          font_size: 14,
          font_weight: 'bold',
          width: { type: 'wrap_content' },
          text_alignment_horizontal: 'end',
          alignment_horizontal: 'end',
          text_color: expression("@{item.status == 'void' ? '#94A3B8' : '#059669'}"),
        }),
        container({
          width: { type: 'wrap_content' },
          alignment_horizontal: 'end',
          border: { corner_radius: 5 },
          paddings: { left: 6, right: 6, top: 2, bottom: 2 },
          margins: { top: 4 },
          background: [{ type: 'solid', color: expression("@{item.status == 'void' ? '#FEE2E2' : '#DCFCE7'}") }],
          items: [
            new DivText({
              text: expression("@{item.status == 'void' ? 'VOID' : (item.status == 'paid' ? 'PAID' : 'SUBMITTED')}"),
              font_size: 10,
              font_weight: 'bold',
              width: { type: 'wrap_content' },
              text_color: expression("@{item.status == 'void' ? '#DC2626' : '#15803D'}"),
            }),
          ],
        }),
      ],
    }),
  ],
})

const modalLineRowCard = container({
  orientation: 'horizontal',
  width: matchParent(),
  paddings: { top: 6, bottom: 6 },
  items: [
    new DivText({ text: expression('@{item.item_name} × @{toInteger(item.quantity)}'), font_size: 12, font_weight: 'bold', text_color: '#0F172A', width: weighted(1) }),
    new DivText({ text: expression('KES @{item.line_total_display}'), font_size: 12, font_weight: 'bold', text_color: '#059669' }),
  ],
})

const mainSalesLayer = container({
  orientation: 'vertical',
  width: matchParent(),
  height: matchParent(),
  background: [new DivSolidBackground({ color: '#F8FAFC' })],
  items: [
    headerBar(
      'Sales History',
      expression("@{owner.sales_subtitle + ' • ' + owner.report_shop_name}"),
      container({
        orientation: 'horizontal',
        width: { type: 'wrap_content' },
        background: [new DivSolidBackground({ color: '#2563EB' })],
        border: { corner_radius: 10 },
        paddings: { left: 12, right: 12, top: 8, bottom: 8 },
        content_alignment_vertical: 'center',
        actions: [setVar('open_report_info_modal', 'owner.show_report_info_modal', 'open')],
        items: [new DivText({ text: 'Report Info', font_size: 12, font_weight: 'bold', text_color: '#FFFFFF', width: { type: 'wrap_content' } })],
      }),
    ),
    new DivGallery({
      orientation: 'vertical',
      width: matchParent(),
      height: weighted(1),
      paddings: { top: 14, bottom: 10, left: 12, right: 12 },
      items: [
        container({
          orientation: 'horizontal',
          width: matchParent(),
          margins: { bottom: 12 },
          items: [
            kpiCard('ORDERS MATCHED', expression('@{toInteger(owner.sales_count)} receipts'), '#059669', '#059669', '#D1FAE5'),
            container({ width: { type: 'fixed', value: 10 } }),
            kpiCard('PAYMENT FILTER', expression('@{owner.pay_filter}')),
          ],
        }),
        container({
          orientation: 'horizontal',
          width: matchParent(),
          margins: { bottom: 12 },
          items: [
            filterPill('sales_filter', 'owner.pay_filter', 'All', 'All', queryOrdersAction('sales_query_All')),
            container({ width: { type: 'fixed', value: 6 } }),
            filterPill('sales_filter', 'owner.pay_filter', 'M-Pesa', 'M-Pesa', queryOrdersAction('sales_query_M-Pesa', 'M-Pesa')),
            container({ width: { type: 'fixed', value: 6 } }),
            filterPill('sales_filter', 'owner.pay_filter', 'Cash', 'Cash', queryOrdersAction('sales_query_Cash', 'Cash')),
            container({ width: { type: 'fixed', value: 6 } }),
            filterPill('sales_filter', 'owner.pay_filter', 'Card', 'Card', queryOrdersAction('sales_query_Card', 'Card')),
          ],
        }),
        new DivText({ text: 'TAP A RECEIPT FOR DETAILS, PRINT OR Z-REPORT QR', font_size: 10, font_weight: 'bold', text_color: '#94A3B8', margins: { bottom: 8 } }),
        listBlock('owner.sales_json', saleRowCard, 10, 'No orders match this filter'),
      ],
    }),
    container({
      orientation: 'vertical',
      width: matchParent(),
      background: [new DivSolidBackground({ color: '#FFFFFF' })],
      border: { stroke: { color: '#E2E8F0', width: 1 } },
      paddings: { top: 10, bottom: 12, left: 14, right: 14 },
      items: [
        new DivText({ text: 'SETTLED TOTALS', font_size: 9, font_weight: 'bold', text_color: '#94A3B8', margins: { bottom: 8 } }),
        container({
          orientation: 'horizontal',
          width: matchParent(),
          items: [
            methodTotalTile('M-Pesa', 'mpesa', '#16A34A', 'start'),
            methodTotalTile('Cash', 'cash', '#64748B', 'center'),
            methodTotalTile('Card', 'card', '#2563EB', 'end'),
          ],
        }),
      ],
    }),
  ],
})

// ---------------------------------------------------------------------------
// Report Info Modal (Shop Name, Location, Attendant)
// ---------------------------------------------------------------------------
const reportInfoModalLayer = container({
  orientation: 'vertical',
  width: matchParent(),
  height: matchParent(),
  background: [new DivSolidBackground({ color: '#990F172A' })],
  content_alignment_horizontal: 'center',
  content_alignment_vertical: 'center',
  paddings: { left: 18, right: 18, top: 20, bottom: 20 },
  visibility: expression("@{owner.show_report_info_modal == 'open' ? 'visible' : 'gone'}"),
  actions: [{ log_id: 'report_info_scrim_noop', url: 'app://noop' }],
  items: [
    scrollPanel({
      orientation: 'vertical',
      width: matchParent(),
      background: [new DivSolidBackground({ color: '#FFFFFF' })],
      border: { corner_radius: 18 },
      paddings: { top: 18, bottom: 18, left: 16, right: 16 },
      actions: [{ log_id: 'report_info_panel_noop', url: 'app://noop' }],
      items: [
        container({
          orientation: 'horizontal',
          width: matchParent(),
          content_alignment_vertical: 'center',
          margins: { bottom: 14 },
          items: [
            container({
              orientation: 'vertical',
              width: weighted(1),
              items: [
                new DivText({ text: 'Report Info', font_size: 17, font_weight: 'bold', text_color: '#0F172A' }),
                new DivText({ text: 'Attached to Z-Report QR receipts', font_size: 12, text_color: '#64748B', margins: { top: 2 } }),
              ],
            }),
            container({
              width: { type: 'fixed', value: 30 },
              height: { type: 'fixed', value: 30 },
              background: [new DivSolidBackground({ color: '#F1F5F9' })],
              border: { corner_radius: 15 },
              content_alignment_horizontal: 'center',
              content_alignment_vertical: 'center',
              actions: [setVar('close_report_info_x', 'owner.show_report_info_modal', 'closed')],
              items: [new DivText({ text: '✕', font_size: 13, font_weight: 'bold', text_color: '#475569', width: matchParent(), text_alignment_horizontal: 'center' })],
            }),
          ],
        }),
        new DivText({ text: 'SHOP NAME', font_size: 10, font_weight: 'bold', text_color: '#64748B', margins: { bottom: 6 } }),
        formInput('report_shop_name_input', 'owner.report_shop_name', 'e.g. APEX Market'),
        new DivText({ text: 'LOCATION', font_size: 10, font_weight: 'bold', text_color: '#64748B', margins: { top: 12, bottom: 6 } }),
        formInput('report_location_input', 'owner.report_location', 'e.g. Nairobi CBD'),
        new DivText({ text: 'ATTENDANT', font_size: 10, font_weight: 'bold', text_color: '#64748B', margins: { top: 12, bottom: 6 } }),
        formInput('report_attendant_input', 'owner.report_attendant', 'e.g. Jane Wanjiku'),
        container({
          orientation: 'horizontal',
          width: matchParent(),
          margins: { top: 16 },
          items: [
            container({
              width: weighted(1),
              height: { type: 'fixed', value: 42 },
              background: [new DivSolidBackground({ color: '#F1F5F9' })],
              border: { corner_radius: 10 },
              content_alignment_horizontal: 'center',
              content_alignment_vertical: 'center',
              actions: [setVar('cancel_report_info', 'owner.show_report_info_modal', 'closed')],
              items: [new DivText({ text: 'Cancel', font_size: 13, font_weight: 'bold', text_color: '#475569', width: matchParent(), text_alignment_horizontal: 'center' })],
            }),
            container({ width: { type: 'fixed', value: 10 } }),
            container({
              width: weighted(1),
              height: { type: 'fixed', value: 42 },
              background: [new DivSolidBackground({ color: '#2563EB' })],
              border: { corner_radius: 10 },
              content_alignment_horizontal: 'center',
              content_alignment_vertical: 'center',
              actions: [
                setVar('save_report_subtitle', 'owner.sales_subtitle', expression("@{'Report info saved • ' + owner.report_attendant}")),
                setVar('close_report_info_save', 'owner.show_report_info_modal', 'closed'),
              ],
              items: [new DivText({ text: 'Save Info', font_size: 13, font_weight: 'bold', text_color: '#FFFFFF', width: matchParent(), text_alignment_horizontal: 'center' })],
            }),
          ],
        }),
      ],
    }),
  ],
})

// ---------------------------------------------------------------------------
// View Receipt Modal (with Z-Report button opening the QR Transfer Bottom Sheet)
// ---------------------------------------------------------------------------
const receiptModalLayer = container({
  orientation: 'vertical',
  width: matchParent(),
  height: matchParent(),
  background: [new DivSolidBackground({ color: '#990F172A' })],
  content_alignment_horizontal: 'center',
  content_alignment_vertical: 'center',
  paddings: { left: 18, right: 18, top: 20, bottom: 20 },
  visibility: expression("@{owner.show_receipt_modal == 'open' ? 'visible' : 'gone'}"),
  actions: [{ log_id: 'rcp_scrim_noop', url: 'app://noop' }],
  items: [
    scrollPanel({
      orientation: 'vertical',
      width: matchParent(),
      background: [new DivSolidBackground({ color: '#FFFFFF' })],
      border: { corner_radius: 18 },
      paddings: { top: 18, bottom: 18, left: 16, right: 16 },
      actions: [{ log_id: 'rcp_panel_noop', url: 'app://noop' }],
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
                new DivText({ text: expression("@{owner.sel_receipt_id != '' ? owner.sel_receipt_id : 'Order #' + owner.sel_order_id}"), font_size: 17, font_weight: 'bold', text_color: '#0F172A' }),
                new DivText({ text: expression('@{owner.sel_time}'), font_size: 12, text_color: '#64748B', margins: { top: 2 } }),
              ],
            }),
            container({
              width: { type: 'fixed', value: 30 },
              height: { type: 'fixed', value: 30 },
              background: [new DivSolidBackground({ color: '#F1F5F9' })],
              border: { corner_radius: 15 },
              content_alignment_horizontal: 'center',
              content_alignment_vertical: 'center',
              actions: [setVar('close_rcp_x', 'owner.show_receipt_modal', 'closed')],
              items: [new DivText({ text: '✕', font_size: 13, font_weight: 'bold', text_color: '#475569', width: matchParent(), text_alignment_horizontal: 'center' })],
            }),
          ],
        }),
        container({
          width: { type: 'wrap_content' },
          border: { corner_radius: 6 },
          paddings: { left: 8, right: 8, top: 4, bottom: 4 },
          margins: { bottom: 12 },
          background: [{ type: 'solid', color: expression("@{owner.sel_status == 'void' ? '#FEE2E2' : '#DCFCE7'}") }],
          items: [
            new DivText({
              text: expression("@{owner.sel_status == 'void' ? 'VOID / REFUNDED' : 'PAID • COMPLETED'}"),
              font_size: 11,
              font_weight: 'bold',
              width: { type: 'wrap_content' },
              text_color: expression("@{owner.sel_status == 'void' ? '#DC2626' : '#15803D'}"),
            }),
          ],
        }),
        container({
          orientation: 'vertical',
          width: matchParent(),
          background: [new DivSolidBackground({ color: '#F8FAFC' })],
          border: { corner_radius: 12, stroke: { color: '#E2E8F0', width: 1 } },
          paddings: { top: 12, bottom: 12, left: 12, right: 12 },
          margins: { bottom: 12 },
          items: [
            new DivText({ text: 'ORDER LINES', font_size: 10, font_weight: 'bold', text_color: '#94A3B8', margins: { bottom: 4 } }),
            listBlock('owner.sel_lines_json', modalLineRowCard, 4, 'Summary order (no child lines)'),
            container({ width: matchParent(), height: { type: 'fixed', value: 1 }, background: [new DivSolidBackground({ color: '#E2E8F0' })], margins: { top: 8, bottom: 10 } }),
            container({
              orientation: 'horizontal',
              width: matchParent(),
              content_alignment_vertical: 'center',
              items: [
                new DivText({ text: expression('Paid via @{owner.sel_method}'), font_size: 12, text_color: '#64748B', width: weighted(1) }),
                new DivText({ text: expression('KES @{owner.sel_amount}'), font_size: 18, font_weight: 'bold', text_color: '#059669' }),
              ],
            }),
          ],
        }),
        new DivText({ text: expression('Printer: @{owner.print_status} • Clipboard: @{owner.clipboard_status} • Auth: @{owner.bio_status}'), font_size: 10, text_color: '#64748B', margins: { bottom: 10 } }),
        container({
          orientation: 'horizontal',
          width: matchParent(),
          margins: { bottom: 8 },
          items: [
            container({
              width: weighted(1),
              height: { type: 'fixed', value: 38 },
              background: [new DivSolidBackground({ color: '#EFF6FF' })],
              border: { corner_radius: 10 },
              margins: { right: 8 },
              content_alignment_horizontal: 'center',
              content_alignment_vertical: 'center',
              actions: [
                {
                  log_id: 'rcp_print',
                  url: 'tools://print/print',
                  payload: {
                    options: {
                      receipt: 'APEX MARKET\nOrder #@{owner.sel_order_id}\nItems: @{toInteger(owner.sel_item_count)}\nTotal: KES @{owner.sel_amount}\nPaid: @{owner.sel_method}',
                      align: 'left',
                      cut: 'true',
                    },
                    output: { status: 'owner.print_status' },
                  },
                },
              ],
              items: [new DivText({ text: 'Print', font_size: 13, font_weight: 'bold', text_color: '#2563EB', width: matchParent(), text_alignment_horizontal: 'center' })],
            }),
            container({
              width: weighted(1),
              height: { type: 'fixed', value: 38 },
              background: [new DivSolidBackground({ color: '#F1F5F9' })],
              border: { corner_radius: 10 },
              content_alignment_horizontal: 'center',
              content_alignment_vertical: 'center',
              actions: [
                {
                  log_id: 'rcp_copy',
                  url: 'tools://clipboard/copy',
                  payload: { options: { op: 'copy', text: 'Receipt @{owner.sel_receipt_id} • KES @{owner.sel_amount} (@{owner.sel_method})' }, output: { status: 'owner.clipboard_status' } },
                },
              ],
              items: [new DivText({ text: 'Copy Summary', font_size: 13, font_weight: 'bold', text_color: '#0F172A', width: matchParent(), text_alignment_horizontal: 'center' })],
            }),
          ],
        }),
        // Z-Report button -> packs receipt chunks, generates QR image per chunk into owner.z_qr_0..7, opens bottom sheet
        container({
          orientation: 'horizontal',
          width: matchParent(),
          height: { type: 'fixed', value: 42 },
          margins: { bottom: 8 },
          background: [new DivSolidBackground({ color: '#2563EB' })],
          border: { corner_radius: 10 },
          content_alignment_horizontal: 'center',
          content_alignment_vertical: 'center',
          actions: openZReportActions('sales_z'),
          items: [
            new DivImage({ image_url: 'icons://native/qr', tint_color: '#FFFFFF', width: { type: 'fixed', value: 18 }, height: { type: 'fixed', value: 18 }, margins: { right: 8 } }),
            new DivText({ text: 'Z-Report (Transfer QR)', font_size: 13, font_weight: 'bold', text_color: '#FFFFFF', width: { type: 'wrap_content' } }),
          ],
        }),
        container({
          orientation: 'horizontal',
          width: matchParent(),
          items: [
            container({
              width: weighted(1),
              height: { type: 'fixed', value: 42 },
              background: [new DivSolidBackground({ color: '#FEE2E2' })],
              border: { corner_radius: 10 },
              content_alignment_horizontal: 'center',
              content_alignment_vertical: 'center',
              margins: { right: 8 },
              visibility: expression("@{owner.sel_status != 'void' && !owner.bio_ok ? 'visible' : 'gone'}"),
              actions: [
                {
                  log_id: 'rcp_auth_refund',
                  url: 'tools://biometrics/authenticate',
                  payload: { options: { prompt: 'Authorize refund for @{owner.sel_receipt_id}', required_role: 'SUPERVISOR' }, output: { authenticated: 'owner.bio_ok', status: 'owner.bio_status' } },
                },
              ],
              items: [new DivText({ text: 'Authorize Refund', font_size: 13, font_weight: 'bold', text_color: '#DC2626', width: matchParent(), text_alignment_horizontal: 'center' })],
            }),
            container({
              width: weighted(1),
              height: { type: 'fixed', value: 42 },
              background: [new DivSolidBackground({ color: '#DC2626' })],
              border: { corner_radius: 10 },
              content_alignment_horizontal: 'center',
              content_alignment_vertical: 'center',
              margins: { right: 8 },
              visibility: expression("@{owner.sel_status != 'void' && owner.bio_ok ? 'visible' : 'gone'}"),
              actions: [
                { log_id: 'rcp_confirm_void', url: 'local-db://op/db.update', payload: { collection: 'orders', id: '@{owner.sel_order_id}', data: { status: 'void' } } },
                ...salesLedgerActions('rcp_refresh_after_void'),
                setVar('rcp_set_void', 'owner.sel_status', 'void'),
                setVar('rcp_reset_bio', 'owner.bio_ok', false, 'boolean'),
                setVar('rcp_void_sub', 'owner.sales_subtitle', expression("@{'Voided ' + owner.sel_receipt_id}")),
                setVar('rcp_close_after_void', 'owner.show_receipt_modal', 'closed'),
              ],
              items: [new DivText({ text: 'Confirm Void', font_size: 13, font_weight: 'bold', text_color: '#FFFFFF', width: matchParent(), text_alignment_horizontal: 'center' })],
            }),
            container({
              width: weighted(1),
              height: { type: 'fixed', value: 42 },
              background: [new DivSolidBackground({ color: '#FEE2E2' })],
              border: { corner_radius: 10 },
              content_alignment_horizontal: 'center',
              content_alignment_vertical: 'center',
              margins: { right: 8 },
              actions: [
                { log_id: 'rcp_delete_order', url: 'local-db://op/db.delete', payload: { collection: 'orders', id: '@{owner.sel_order_id}' } },
                ...salesLedgerActions('rcp_refresh_after_delete'),
                setVar('rcp_delete_sub', 'owner.sales_subtitle', expression("@{'Deleted ' + owner.sel_receipt_id}")),
                setVar('rcp_close_after_delete', 'owner.show_receipt_modal', 'closed'),
              ],
              items: [new DivText({ text: 'Delete', font_size: 13, font_weight: 'bold', text_color: '#DC2626', width: matchParent(), text_alignment_horizontal: 'center' })],
            }),
            container({
              width: weighted(1),
              height: { type: 'fixed', value: 42 },
              background: [new DivSolidBackground({ color: '#0F172A' })],
              border: { corner_radius: 10 },
              content_alignment_horizontal: 'center',
              content_alignment_vertical: 'center',
              actions: [setVar('close_rcp_btn', 'owner.show_receipt_modal', 'closed')],
              items: [new DivText({ text: 'Close', font_size: 13, font_weight: 'bold', text_color: '#FFFFFF', width: matchParent(), text_alignment_horizontal: 'center' })],
            }),
          ],
        }),
      ],
    }),
  ],
})

export const salesHistoryCard = divCard({}, {
  log_id: 'styled_sales_history_card',
  variables,
  timers: zReportTimers,
  variable_triggers: zReportVariableTriggers,
  states: [
    {
      state_id: 0,
      div: container({
        orientation: 'overlap',
        width: matchParent(),
        height: matchParent(),
        items: [mainSalesLayer, receiptModalLayer, reportInfoModalLayer],
      }),
    },
  ],
})
