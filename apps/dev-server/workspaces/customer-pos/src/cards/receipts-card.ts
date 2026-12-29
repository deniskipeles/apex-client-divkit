import {
  BooleanVariable,
  DivGallery,
  DivImage,
  DivSolidBackground,
  DivText,
  NumberVariable,
  StringVariable,
  divCard,
  expression,
  matchParent,
  weighted,
} from '@divkitframework/jsonbuilder'
import { receiptsListQuery, receiptsSearchQuery, type PaymentMethod } from '../queries.ts'
import {
  container,
  filterPill,
  formInput,
  headerBar,
  icon,
  kpiCard,
  listBlock,
  refreshReceiptsActions,
  setVar,
} from './shared.ts'
import { searchInput } from '../../../core/kit/custom.ts'
import { scrollPanel } from '../../../core/kit/div.ts'

const variables = [
  new StringVariable({ name: 'cust.pay_filter', value: 'All' }),
  new StringVariable({ name: 'cust.receipts_search', value: '' }),
  new StringVariable({ name: 'cust.receipts_subtitle', value: 'Digital receipt wallet' }),
  new StringVariable({ name: 'cust.receipts_json', value: '[]' }),
  new NumberVariable({ name: 'cust.receipts_count', value: 0 }),
  new NumberVariable({ name: 'cust.total_spent', value: 0 }),

  // Animated QR Scanner modal state (`doc.append` + `doc.unpack`)
  new StringVariable({ name: 'cust.show_scan_modal', value: 'closed' }),
  new StringVariable({ name: 'cust.scan_chunks_json', value: '[]' }),
  new NumberVariable({ name: 'cust.scan_chunk_count', value: 0 }),
  new StringVariable({ name: 'cust.last_scanned_chunk', value: '' }),
  new StringVariable({ name: 'cust.scan_tool_status', value: 'IDLE' }),
  new StringVariable({ name: 'cust.scan_reason', value: '' }),
  new StringVariable({ name: 'cust.scan_unpack_reason', value: '' }),
  new BooleanVariable({ name: 'cust.scan_ok', value: false }),
  new BooleanVariable({ name: 'cust.rx_checksum_ok', value: false }),
  new StringVariable({ name: 'cust.rx_order_id', value: '' }),
  new StringVariable({ name: 'cust.rx_receipt_no', value: '' }),
  new StringVariable({ name: 'cust.rx_shop_name', value: '' }),
  new StringVariable({ name: 'cust.rx_shop_terminal', value: '' }),
  new StringVariable({ name: 'cust.rx_payment_method', value: '' }),
  new StringVariable({ name: 'cust.rx_status', value: '' }),
  new NumberVariable({ name: 'cust.rx_total', value: 0 }),
  new StringVariable({ name: 'cust.rx_total_display', value: '0.00' }),
  new NumberVariable({ name: 'cust.rx_item_count', value: 0 }),
  new StringVariable({ name: 'cust.rx_created_at', value: '' }),
  new StringVariable({ name: 'cust.rx_lines_json', value: '[]' }),
  new StringVariable({ name: 'cust.rx_payload_json', value: '' }),
  new StringVariable({ name: 'cust.rx_checksum', value: '' }),

  // Receipt detail modal state
  new StringVariable({ name: 'cust.show_receipt_modal', value: 'closed' }),
  new StringVariable({ name: 'cust.sel_id', value: '' }),
  new StringVariable({ name: 'cust.sel_receipt_no', value: '' }),
  new StringVariable({ name: 'cust.sel_shop_name', value: '' }),
  new StringVariable({ name: 'cust.sel_shop_terminal', value: '' }),
  new StringVariable({ name: 'cust.sel_received_at', value: '' }),
  new StringVariable({ name: 'cust.sel_method', value: 'M-Pesa' }),
  new StringVariable({ name: 'cust.sel_amount', value: '0.00' }),
  new NumberVariable({ name: 'cust.sel_item_count', value: 0 }),
  new StringVariable({ name: 'cust.sel_status', value: 'paid' }),
  new StringVariable({ name: 'cust.sel_lines_json', value: '[]' }),
  new StringVariable({ name: 'cust.sel_payload_json', value: '' }),
  new StringVariable({ name: 'cust.clipboard_status', value: 'IDLE' }),
]

const resetScanStateActions = (prefix: string) => [
  setVar(`${prefix}_rst_chunks`, 'cust.scan_chunks_json', '[]'),
  setVar(`${prefix}_rst_cnt`, 'cust.scan_chunk_count', 0, 'number'),
  setVar(`${prefix}_rst_last`, 'cust.last_scanned_chunk', ''),
  setVar(`${prefix}_rst_reason`, 'cust.scan_reason', ''),
  setVar(`${prefix}_rst_ureason`, 'cust.scan_unpack_reason', ''),
  setVar(`${prefix}_rst_ok`, 'cust.scan_ok', false, 'boolean'),
  setVar(`${prefix}_rst_chk`, 'cust.rx_checksum_ok', false, 'boolean'),
  setVar(`${prefix}_rst_oid`, 'cust.rx_order_id', ''),
  setVar(`${prefix}_rst_rno`, 'cust.rx_receipt_no', ''),
  setVar(`${prefix}_rst_shop`, 'cust.rx_shop_name', ''),
  setVar(`${prefix}_rst_term`, 'cust.rx_shop_terminal', ''),
  setVar(`${prefix}_rst_pm`, 'cust.rx_payment_method', ''),
  setVar(`${prefix}_rst_st`, 'cust.rx_status', ''),
  setVar(`${prefix}_rst_tot`, 'cust.rx_total', 0, 'number'),
  setVar(`${prefix}_rst_disp`, 'cust.rx_total_display', '0.00'),
  setVar(`${prefix}_rst_ic`, 'cust.rx_item_count', 0, 'number'),
  setVar(`${prefix}_rst_ca`, 'cust.rx_created_at', ''),
  setVar(`${prefix}_rst_lines`, 'cust.rx_lines_json', '[]'),
  setVar(`${prefix}_rst_pay`, 'cust.rx_payload_json', ''),
  setVar(`${prefix}_rst_sum`, 'cust.rx_checksum', ''),
]

const ingestChunkActions = (prefix: string, chunkExpr: string) => [
  {
    log_id: `${prefix}_doc_append`,
    url: 'local-db://op/doc.append',
    payload: {
      chunks_json: '@{cust.scan_chunks_json}',
      chunk: chunkExpr,
      output: {
        reason: 'cust.scan_reason',
        chunks_json: 'cust.scan_chunks_json',
        chunk_count: 'cust.scan_chunk_count',
      },
    },
  },
  {
    log_id: `${prefix}_doc_unpack`,
    url: 'local-db://op/doc.unpack',
    payload: {
      chunks_json: '@{cust.scan_chunks_json}',
      output: {
        ok: 'cust.scan_ok',
        reason: 'cust.scan_unpack_reason',
        payload_json: 'cust.rx_payload_json',
        checksum_ok: 'cust.rx_checksum_ok',
        id: 'cust.rx_order_id',
        receipt_no: 'cust.rx_receipt_no',
        shop_name: 'cust.rx_shop_name',
        shop_terminal: 'cust.rx_shop_terminal',
        payment_method: 'cust.rx_payment_method',
        status: 'cust.rx_status',
        total: 'cust.rx_total',
        total_display: 'cust.rx_total_display',
        item_count: 'cust.rx_item_count',
        created_at: 'cust.rx_created_at',
        // `canonicalPayload` keys the child array by `canonical.child` (order_lines), not by
        // the receipt field name, so an unmapped column leaves `rx_lines_json` at '[]'.
        order_lines: 'cust.rx_lines_json',
      },
    },
  },
]

const filterQueryAction = (logId: string, method?: PaymentMethod) => ({
  log_id: logId,
  url: 'local-db://op/db.query',
  payload: {
    ...receiptsListQuery(method),
    output: { _json: 'cust.receipts_json', _count: 'cust.receipts_count' },
  },
})

const receiptsQueryAction = (logId: string) => ({
  log_id: logId,
  url: 'local-db://op/db.query',
  payload: {
    ...receiptsSearchQuery('@{cust.receipts_search}'),
    output: { _json: 'cust.receipts_json', _count: 'cust.receipts_count' },
  },
})

const searchActions = (logId: string) => [
  setVar(`sync_${logId}`, 'cust.receipts_search', expression('@{cust.receipts_search}')),
  receiptsQueryAction(logId),
]

const receiptRowCard = container({
  orientation: 'horizontal',
  width: matchParent(),
  background: [new DivSolidBackground({ color: '#FFFFFF' })],
  border: { corner_radius: 14, stroke: { color: '#E2E8F0', width: 1 } },
  paddings: { top: 12, bottom: 12, left: 12, right: 12 },
  content_alignment_vertical: 'center',
  actions: [
    {
      log_id: 'cust_open_receipt',
      url: 'local-db://op/db.query_one',
      payload: {
        collection: 'cust_receipts',
        where: [{ field: 'id', op: '=', value: '@{item.id}' }],
        output: {
          id: 'cust.sel_id',
          receipt_no: 'cust.sel_receipt_no',
          shop_name: 'cust.sel_shop_name',
          shop_terminal: 'cust.sel_shop_terminal',
          received_at: 'cust.sel_received_at',
          payment_method: 'cust.sel_method',
          total_display: 'cust.sel_amount',
          item_count: 'cust.sel_item_count',
          status: 'cust.sel_status',
          lines_json: 'cust.sel_lines_json',
          payload_json: 'cust.sel_payload_json',
        },
      },
    },
    setVar('cust_open_receipt_modal', 'cust.show_receipt_modal', 'open'),
  ],
  items: [
    container({
      width: { type: 'fixed', value: 42 },
      height: { type: 'fixed', value: 42 },
      background: [
        {
          type: 'solid',
          color: expression(
            "@{item.payment_method == 'M-Pesa' ? '#DCFCE7' : (item.payment_method == 'Card' ? '#EFF6FF' : '#F1F5F9')}",
          ),
        },
      ],
      border: { corner_radius: 10 },
      content_alignment_horizontal: 'center',
      content_alignment_vertical: 'center',
      margins: { right: 10 },
      items: [
        icon(
          'receipt',
          expression(
            "@{item.payment_method == 'M-Pesa' ? '#16A34A' : (item.payment_method == 'Card' ? '#2563EB' : '#475569')}",
          ),
          20,
        ),
      ],
    }),
    container({
      orientation: 'vertical',
      width: weighted(1),
      margins: { right: 8 },
      items: [
        new DivText({
          text: expression("@{item.receipt_no != '' ? item.receipt_no : 'Order #' + item.order_id}"),
          font_size: 13,
          font_weight: 'bold',
          text_color: '#0F172A',
          max_lines: 1,
        }),
        new DivText({
          text: expression(
            '@{item.shop_name} • @{toInteger(item.item_count + 0.0)} @{toInteger(item.item_count + 0.0) == 1 ? \'item\' : \'items\'} • @{item.payment_method}',
          ),
          font_size: 11,
          text_color: '#64748B',
          margins: { top: 3 },
          max_lines: 1,
        }),
        new DivText({
          text: expression('@{item.received_at}'),
          font_size: 10,
          text_color: '#94A3B8',
          margins: { top: 2 },
          max_lines: 1,
        }),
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
          text_color: '#059669',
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
              text: expression("@{item.status == 'void' ? 'VOID' : (item.status == 'paid' ? 'PAID' : 'SAVED')}"),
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
    new DivText({
      text: expression('@{item.item_name} × @{toInteger(item.quantity + 0.0)}'),
      font_size: 12,
      font_weight: 'bold',
      text_color: '#0F172A',
      width: weighted(1),
    }),
    new DivText({
      text: expression('KES @{round((item.unit_price + 0.0) * (item.quantity + 0.0) * 100) / 100}'),
      font_size: 12,
      font_weight: 'bold',
      text_color: '#059669',
    }),
  ],
})

const mainReceiptsLayer = container({
  orientation: 'vertical',
  width: matchParent(),
  height: matchParent(),
  background: [new DivSolidBackground({ color: '#F8FAFC' })],
  items: [
    headerBar(
      'My Receipts',
      expression('@{cust.receipts_subtitle}'),
      container({
        orientation: 'horizontal',
        width: { type: 'wrap_content' },
        background: [new DivSolidBackground({ color: '#2563EB' })],
        border: { corner_radius: 10 },
        paddings: { left: 12, right: 12, top: 8, bottom: 8 },
        content_alignment_vertical: 'center',
        actions: [
          ...resetScanStateActions('open_scan'),
          setVar('open_scan_modal', 'cust.show_scan_modal', 'open'),
        ],
        items: [
          icon('scan', '#FFFFFF', 16, { right: 6 }),
          new DivText({
            text: 'Scan QR',
            font_size: 12,
            font_weight: 'bold',
            text_color: '#FFFFFF',
            width: { type: 'wrap_content' },
          }),
        ],
      }),
    ),
    new DivGallery({
      orientation: 'vertical',
      width: matchParent(),
      height: weighted(1),
      paddings: { top: 14, bottom: 14, left: 12, right: 12 },
      items: [
        container({
          orientation: 'horizontal',
          width: matchParent(),
          margins: { bottom: 12 },
          items: [
            kpiCard('SAVED RECEIPTS', expression('@{toInteger(cust.receipts_count)} saved')),
            container({ width: { type: 'fixed', value: 10 } }),
            kpiCard(
              'TOTAL SPENT',
              expression('KES @{round(cust.total_spent * 100) / 100}'),
              '#059669',
              '#059669',
              '#D1FAE5',
            ),
          ],
        }),
        container({
          orientation: 'horizontal',
          width: matchParent(),
          margins: { bottom: 10 },
          items: [
            filterPill('cust_filter', 'cust.pay_filter', 'All', 'All', filterQueryAction('cust_q_all')),
            container({ width: { type: 'fixed', value: 6 } }),
            filterPill('cust_filter', 'cust.pay_filter', 'M-Pesa', 'M-Pesa', filterQueryAction('cust_q_mpesa', 'M-Pesa')),
            container({ width: { type: 'fixed', value: 6 } }),
            filterPill('cust_filter', 'cust.pay_filter', 'Cash', 'Cash', filterQueryAction('cust_q_cash', 'Cash')),
            container({ width: { type: 'fixed', value: 6 } }),
            filterPill('cust_filter', 'cust.pay_filter', 'Card', 'Card', filterQueryAction('cust_q_card', 'Card')),
          ],
        }),
        container({
          orientation: 'horizontal',
          width: matchParent(),
          margins: { bottom: 12 },
          content_alignment_vertical: 'center',
          items: [
            searchInput({
              variable: 'cust.receipts_search',
              placeholder: 'Search receipt # or shop',
              debounceMs: 300,
              on_search: [receiptsQueryAction('cust_search_typed')],
              on_clear: [receiptsQueryAction('cust_search_clear')],
              id: 'cust_search_input',
              width: weighted(1),
            }),
            container({
              width: { type: 'wrap_content' },
              height: { type: 'fixed', value: 40 },
              margins: { left: 8 },
              paddings: { left: 14, right: 14 },
              background: [new DivSolidBackground({ color: '#0F172A' })],
              border: { corner_radius: 10 },
              content_alignment_horizontal: 'center',
              content_alignment_vertical: 'center',
              actions: searchActions('cust_search_tap'),
              items: [new DivText({ text: 'Find', font_size: 12, font_weight: 'bold', text_color: '#FFFFFF' })],
            }),
          ],
        }),
        listBlock('cust.receipts_json', receiptRowCard, 10, 'No receipts saved yet — tap Scan QR above'),
      ],
    }),
  ],
})

const scanModalLayer = container({
  orientation: 'vertical',
  width: matchParent(),
  height: matchParent(),
  background: [new DivSolidBackground({ color: '#990F172A' })],
  content_alignment_horizontal: 'center',
  content_alignment_vertical: 'center',
  paddings: { left: 16, right: 16, top: 20, bottom: 20 },
  visibility: expression("@{cust.show_scan_modal == 'open' ? 'visible' : 'gone'}"),
  actions: [{ log_id: 'scan_scrim_noop', url: 'app://noop' }],
  items: [
    scrollPanel({
      orientation: 'vertical',
      width: matchParent(),
      background: [new DivSolidBackground({ color: '#FFFFFF' })],
      border: { corner_radius: 18 },
      paddings: { top: 16, bottom: 16, left: 16, right: 16 },
      actions: [{ log_id: 'scan_panel_noop', url: 'app://noop' }],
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
                new DivText({ text: 'Scan Kiosk Receipt QR', font_size: 17, font_weight: 'bold', text_color: '#0F172A' }),
                new DivText({
                  text: 'Hold steady over the kiosk animated QRs to assemble all chunks',
                  font_size: 11,
                  text_color: '#64748B',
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
              actions: [setVar('close_scan_x', 'cust.show_scan_modal', 'closed')],
              items: [icon('close', '#475569', 16)],
            }),
          ],
        }),
        // Live continuous QR viewfinder: active only while modal is open and receipt isn't complete yet.
        {
          type: 'camera_viewfinder',
          id: 'cust_qr_viewfinder',
          visibility: expression("@{!cust.scan_ok ? 'visible' : 'gone'}"),
          custom_props: {
            mode: 'qr',
            active: "@{cust.show_scan_modal == 'open' && !cust.scan_ok}",
            hint: 'Point camera at the animated kiosk QR',
            unavailable_copy: 'Camera unavailable here — tap Scan Chunk below.',
          },
          actions: ingestChunkActions('live_vf', '$scan.raw'),
        },
        container({
          orientation: 'vertical',
          width: matchParent(),
          margins: { top: 10 },
          paddings: { left: 12, right: 12, top: 10, bottom: 10 },
          background: [new DivSolidBackground({ color: expression("@{cust.scan_ok ? '#DCFCE7' : '#F1F5F9'}") })],
          border: {
            corner_radius: 10,
            stroke: { color: expression("@{cust.scan_ok ? '#86EFAC' : '#E2E8F0'}"), width: 1 },
          },
          items: [
            new DivText({
              text: expression(
                "@{cust.scan_ok ? 'Receipt assembled & verified (' + toString(toInteger(cust.scan_chunk_count)) + ' chunk(s))' : 'Chunks captured: ' + toString(toInteger(cust.scan_chunk_count))}",
              ),
              font_size: 12,
              font_weight: 'bold',
              text_color: expression("@{cust.scan_ok ? '#15803D' : '#0F172A'}"),
            }),
            new DivText({
              text: expression(
                "@{cust.scan_ok ? cust.rx_shop_name + ' • ' + cust.rx_receipt_no + ' • KES ' + cust.rx_total_display : (cust.scan_reason != '' ? cust.scan_reason : (cust.scan_unpack_reason != '' ? cust.scan_unpack_reason : 'Waiting for chunk 1...'))}",
              ),
              font_size: 11,
              text_color: expression("@{cust.scan_ok ? '#166534' : '#64748B'}"),
              margins: { top: 3 },
              max_lines: 2,
            }),
          ],
        }),
        // Decoded preview card when complete
        container({
          orientation: 'vertical',
          width: matchParent(),
          margins: { top: 10 },
          paddings: { left: 12, right: 12, top: 10, bottom: 10 },
          background: [new DivSolidBackground({ color: '#F8FAFC' })],
          border: { corner_radius: 12, stroke: { color: '#E2E8F0', width: 1 } },
          visibility: expression("@{cust.scan_ok ? 'visible' : 'gone'}"),
          items: [
            new DivText({
              text: expression("@{cust.rx_receipt_no != '' ? cust.rx_receipt_no : 'Order #' + cust.rx_order_id}"),
              font_size: 15,
              font_weight: 'bold',
              text_color: '#0F172A',
            }),
            new DivText({
              text: expression(
                '@{cust.rx_shop_name} • @{toInteger(cust.rx_item_count + 0.0)} @{toInteger(cust.rx_item_count + 0.0) == 1 ? \'item\' : \'items\'} • @{cust.rx_payment_method}',
              ),
              font_size: 12,
              text_color: '#64748B',
              margins: { top: 2 },
            }),
            new DivText({
              text: expression('Total: KES @{cust.rx_total_display}'),
              font_size: 15,
              font_weight: 'bold',
              text_color: '#059669',
              margins: { top: 6 },
            }),
          ],
        }),
        container({
          orientation: 'horizontal',
          width: matchParent(),
          margins: { top: 12 },
          items: [
            container({
              width: weighted(1),
              height: { type: 'fixed', value: 40 },
              background: [new DivSolidBackground({ color: '#F1F5F9' })],
              border: { corner_radius: 10 },
              margins: { right: 8 },
              content_alignment_horizontal: 'center',
              content_alignment_vertical: 'center',
              actions: resetScanStateActions('scan_reset'),
              items: [
                new DivText({
                  text: 'Reset',
                  font_size: 13,
                  font_weight: 'bold',
                  text_color: '#475569',
                  width: matchParent(),
                  text_alignment_horizontal: 'center',
                }),
              ],
            }),
            container({
              width: weighted(1.5),
              height: { type: 'fixed', value: 40 },
              background: [new DivSolidBackground({ color: '#2563EB' })],
              border: { corner_radius: 10 },
              content_alignment_horizontal: 'center',
              content_alignment_vertical: 'center',
              visibility: expression("@{!cust.scan_ok ? 'visible' : 'gone'}"),
              actions: [
                {
                  log_id: 'cust_scan_single_chunk',
                  url: 'tools://scan/scan',
                  payload: {
                    options: { target_format: 'qr', camera: 'true' },
                    output: { raw_value: 'cust.last_scanned_chunk', status: 'cust.scan_tool_status' },
                  },
                },
                ...ingestChunkActions('manual_scan', '@{cust.last_scanned_chunk}'),
              ],
              items: [
                new DivText({
                  text: 'Scan Chunk',
                  font_size: 13,
                  font_weight: 'bold',
                  text_color: '#FFFFFF',
                  width: matchParent(),
                  text_alignment_horizontal: 'center',
                }),
              ],
            }),
            container({
              width: weighted(1.5),
              height: { type: 'fixed', value: 40 },
              background: [new DivSolidBackground({ color: '#059669' })],
              border: { corner_radius: 10 },
              content_alignment_horizontal: 'center',
              content_alignment_vertical: 'center',
              visibility: expression("@{cust.scan_ok ? 'visible' : 'gone'}"),
              actions: [
                {
                  log_id: 'cust_save_scanned_receipt',
                  url: 'local-db://op/db.insert',
                  payload: {
                    collection: 'cust_receipts',
                    data: {
                      kind: 'receipt',
                      receipt_no: "@{cust.rx_receipt_no != '' ? cust.rx_receipt_no : '#RCP-' + cust.rx_order_id}",
                      shop_name: "@{cust.rx_shop_name != '' ? cust.rx_shop_name : 'Kiosk'}",
                      shop_terminal: '@{cust.rx_shop_terminal}',
                      order_id: '@{cust.rx_order_id}',
                      payment_method: "@{cust.rx_payment_method != '' ? cust.rx_payment_method : 'Cash'}",
                      status: "@{cust.rx_status != '' ? cust.rx_status : 'paid'}",
                      total: '@{cust.rx_total}',
                      total_display: '@{cust.rx_total_display}',
                      item_count: '@{cust.rx_item_count}',
                      lines_json: '@{cust.rx_lines_json}',
                      payload_json: '@{cust.rx_payload_json}',
                      checksum: '@{cust.rx_checksum}',
                      received_at: "@{format_date(now(), 'dd MMM yyyy HH:mm')}",
                    },
                  },
                },
                ...refreshReceiptsActions('after_save_scan'),
                setVar(
                  'cust_saved_subtitle',
                  'cust.receipts_subtitle',
                  expression("@{'Saved ' + cust.rx_receipt_no + ' • ' + cust.rx_shop_name}"),
                ),
                setVar('close_after_save_scan', 'cust.show_scan_modal', 'closed'),
              ],
              items: [
                new DivText({
                  text: 'Save Receipt',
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
    }),
  ],
})

const receiptDetailModalLayer = container({
  orientation: 'vertical',
  width: matchParent(),
  height: matchParent(),
  background: [new DivSolidBackground({ color: '#990F172A' })],
  content_alignment_horizontal: 'center',
  content_alignment_vertical: 'center',
  paddings: { left: 18, right: 18, top: 20, bottom: 20 },
  visibility: expression("@{cust.show_receipt_modal == 'open' ? 'visible' : 'gone'}"),
  actions: [{ log_id: 'cust_rcp_scrim_noop', url: 'app://noop' }],
  items: [
    scrollPanel({
      orientation: 'vertical',
      width: matchParent(),
      background: [new DivSolidBackground({ color: '#FFFFFF' })],
      border: { corner_radius: 18 },
      paddings: { top: 18, bottom: 18, left: 16, right: 16 },
      actions: [{ log_id: 'cust_rcp_panel_noop', url: 'app://noop' }],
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
                new DivText({ text: expression('@{cust.sel_receipt_no}'), font_size: 17, font_weight: 'bold', text_color: '#0F172A' }),
                new DivText({
                  text: expression('@{cust.sel_shop_name} • @{cust.sel_received_at}'),
                  font_size: 12,
                  text_color: '#64748B',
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
              actions: [setVar('close_cust_rcp_x', 'cust.show_receipt_modal', 'closed')],
              items: [icon('close', '#475569', 16)],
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
            new DivText({ text: 'ITEMS', font_size: 10, font_weight: 'bold', text_color: '#94A3B8', margins: { bottom: 4 } }),
            listBlock('cust.sel_lines_json', modalLineRowCard, 4, 'No line items attached'),
            container({ width: matchParent(), height: { type: 'fixed', value: 1 }, background: [new DivSolidBackground({ color: '#E2E8F0' })], margins: { top: 8, bottom: 10 } }),
            container({
              orientation: 'horizontal',
              width: matchParent(),
              content_alignment_vertical: 'center',
              items: [
                new DivText({ text: expression('Paid via @{cust.sel_method}'), font_size: 12, text_color: '#64748B', width: weighted(1) }),
                new DivText({ text: expression('KES @{cust.sel_amount}'), font_size: 18, font_weight: 'bold', text_color: '#059669' }),
              ],
            }),
          ],
        }),
        container({
          orientation: 'horizontal',
          width: matchParent(),
          items: [
            container({
              width: weighted(1),
              height: { type: 'fixed', value: 40 },
              background: [new DivSolidBackground({ color: '#F1F5F9' })],
              border: { corner_radius: 10 },
              margins: { right: 8 },
              content_alignment_horizontal: 'center',
              content_alignment_vertical: 'center',
              actions: [
                {
                  log_id: 'cust_copy_receipt',
                  url: 'tools://clipboard/copy',
                  payload: {
                    options: {
                      op: 'copy',
                      text: '@{cust.sel_shop_name} @{cust.sel_receipt_no} • KES @{cust.sel_amount} (@{cust.sel_method})',
                    },
                    output: { status: 'cust.clipboard_status' },
                  },
                },
              ],
              items: [new DivText({ text: 'Copy', font_size: 13, font_weight: 'bold', text_color: '#0F172A', width: matchParent(), text_alignment_horizontal: 'center' })],
            }),
            container({
              width: weighted(1),
              height: { type: 'fixed', value: 40 },
              background: [new DivSolidBackground({ color: '#FEE2E2' })],
              border: { corner_radius: 10 },
              margins: { right: 8 },
              content_alignment_horizontal: 'center',
              content_alignment_vertical: 'center',
              actions: [
                {
                  log_id: 'cust_delete_receipt',
                  url: 'local-db://op/db.delete',
                  payload: { collection: 'cust_receipts', id: '@{cust.sel_id}' },
                },
                ...refreshReceiptsActions('after_del_cust_rcp'),
                setVar('close_after_del_cust_rcp', 'cust.show_receipt_modal', 'closed'),
              ],
              items: [new DivText({ text: 'Delete', font_size: 13, font_weight: 'bold', text_color: '#DC2626', width: matchParent(), text_alignment_horizontal: 'center' })],
            }),
            container({
              width: weighted(1),
              height: { type: 'fixed', value: 40 },
              background: [new DivSolidBackground({ color: '#0F172A' })],
              border: { corner_radius: 10 },
              content_alignment_horizontal: 'center',
              content_alignment_vertical: 'center',
              actions: [setVar('close_cust_rcp_btn', 'cust.show_receipt_modal', 'closed')],
              items: [new DivText({ text: 'Close', font_size: 13, font_weight: 'bold', text_color: '#FFFFFF', width: matchParent(), text_alignment_horizontal: 'center' })],
            }),
          ],
        }),
      ],
    }),
  ],
})

export const receiptsCard = divCard({}, {
  log_id: 'cust_receipts_card',
  variables,
  states: [
    {
      state_id: 0,
      div: container({
        orientation: 'overlap',
        width: matchParent(),
        height: matchParent(),
        items: [mainReceiptsLayer, scanModalLayer, receiptDetailModalLayer],
      }),
    },
  ],
})