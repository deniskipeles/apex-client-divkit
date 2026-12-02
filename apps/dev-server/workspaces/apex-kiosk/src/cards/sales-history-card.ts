import {
  expression,
  divCard,
  DivContainer,
  DivText,
  DivImage,
  DivSolidBackground,
  NumberVariable,
  StringVariable,
  DivGallery,
  matchParent,
  weighted,
} from '@divkitframework/jsonbuilder'

/** jsonbuilder types container props as a union that wants `item_builder`; cards pass plain props (as the kit does). */
const container = (props: any) => new DivContainer(props as any)
;

// ---------------------------------------------------------------------------
// 1. Global Sales History State
// ---------------------------------------------------------------------------
const variables = [
  new StringVariable({ name: 'pay_filter', value: 'All' }), // 'All' | 'M-Pesa' | 'Cash' | 'Card'
  new StringVariable({ name: 'sales_subtitle', value: 'Wed, Dec 2, 2026 • Shift #01' }),

  // Z-Report QR — written by `tools://code-generate` on the Z-Report tap.
  // Not rendered here (no UI change); available for a future preview tile.
  new StringVariable({ name: 'z_report_qr', value: '' }),

  // Receipt Modal State
  new StringVariable({ name: 'show_receipt_modal', value: 'closed' }), // 'open' | 'closed'
  new NumberVariable({ name: 'sel_idx', value: 1 }),
  new StringVariable({ name: 'sel_receipt_id', value: '#RCP-1048' }),
  new StringVariable({ name: 'sel_time', value: 'Today, 1:32 PM' }),
  new StringVariable({ name: 'sel_items', value: 'Espresso Blend 250g x1, Oat Milk 1L x1' }),
  new StringVariable({ name: 'sel_method', value: 'M-Pesa' }),
  new NumberVariable({ name: 'sel_amount', value: 2050 }),
  new StringVariable({ name: 'sel_status', value: 'Completed' }),

  // Individual Transaction Statuses (Allows live refunds in the playground)
  new StringVariable({ name: 'status_1', value: 'Completed' }),
  new StringVariable({ name: 'status_2', value: 'Completed' }),
  new StringVariable({ name: 'status_3', value: 'Completed' }),
  new StringVariable({ name: 'status_4', value: 'Completed' }),
  new StringVariable({ name: 'status_5', value: 'Refunded' }),
  new StringVariable({ name: 'status_6', value: 'Completed' }),
];

// ---------------------------------------------------------------------------
// 2. Reusable Styled Components
// ---------------------------------------------------------------------------

// Payment Filter Pill
function filterPill(label) {
  return container({
    width: weighted(1),
    height: { type: 'fixed', value: 34 },
    border: {
      corner_radius: 8,
      stroke: {
        color: expression(`@{pay_filter == '${label}' ? '#0F172A' : '#E2E8F0'}`),
        width: 1,
      },
    },
    background: [
      {
        type: 'solid',
        color: expression(`@{pay_filter == '${label}' ? '#0F172A' : '#FFFFFF'}`),
      },
    ],
    content_alignment_horizontal: 'center',
    content_alignment_vertical: 'center',
    actions: [
      {
        log_id: `filter_${label}`,
        url: `div-action://set_variable?name=pay_filter&value=${label}`,
      },
    ],
    items: [
      new DivText({
        text: label,
        font_size: 12,
        font_weight: 'bold',
        text_color: expression(`@{pay_filter == '${label}' ? '#FFFFFF' : '#64748B'}`),
        text_alignment_horizontal: 'center',
      }),
    ],
  });
}

// Transaction Row Card
function saleRowCard(index, receiptId, time, itemsSummary, method, amount) {
  const iconMap = {
    'M-Pesa': 'https://img.icons8.com/ios-filled/50/16A34A/smartphone.png',
    'Card': 'https://img.icons8.com/ios-filled/50/2563EB/bank-card-back-side.png',
    'Cash': 'https://img.icons8.com/ios-filled/50/475569/banknotes.png',
  };
  const iconBgMap = {
    'M-Pesa': '#DCFCE7',
    'Card': '#EFF6FF',
    'Cash': '#F1F5F9',
  };
  const pillTextMap = {
    'M-Pesa': '#15803D',
    'Card': '#1D4ED8',
    'Cash': '#475569',
  };

  return container({
    orientation: 'horizontal',
    width: matchParent(),
    background: [new DivSolidBackground({ color: '#FFFFFF' })],
    border: { corner_radius: 14, stroke: { color: '#E2E8F0', width: 1 } },
    margins: { bottom: 10 },
    paddings: { top: 12, bottom: 12, left: 12, right: 12 },
    alignment_vertical: 'center',
    visibility: expression(`@{pay_filter == 'All' || pay_filter == '${method}' ? 'visible' : 'gone'}`),
    actions: [
      { log_id: `open_idx_${index}`, url: `div-action://set_variable?name=sel_idx&value=${index}` },
      { log_id: `open_id_${index}`, url: `div-action://set_variable?name=sel_receipt_id&value=${receiptId}` },
      { log_id: `open_time_${index}`, url: `div-action://set_variable?name=sel_time&value=${time}` },
      { log_id: `open_items_${index}`, url: `div-action://set_variable?name=sel_items&value=${itemsSummary}` },
      { log_id: `open_method_${index}`, url: `div-action://set_variable?name=sel_method&value=${method}` },
      { log_id: `open_amt_${index}`, url: `div-action://set_variable?name=sel_amount&value=${amount}` },
      { log_id: `open_st_${index}`, url: expression(`div-action://set_variable?name=sel_status&value=@{status_${index}}`) },
      { log_id: `open_modal_${index}`, url: 'div-action://set_variable?name=show_receipt_modal&value=open' },
    ],
    items: [
      // Payment Method Icon Badge
      container({
        width: { type: 'fixed', value: 42 },
        height: { type: 'fixed', value: 42 },
        background: [new DivSolidBackground({ color: iconBgMap[method] })],
        border: { corner_radius: 10 },
        content_alignment_horizontal: 'center',
        content_alignment_vertical: 'center',
        margins: { right: 10 },
        items: [
          new DivImage({
            image_url: iconMap[method],
            width: { type: 'fixed', value: 20 },
            height: { type: 'fixed', value: 20 },
          }),
        ],
      }),

      // Receipt ID, Time & Items Summary
      container({
        orientation: 'vertical',
        width: weighted(1),
        margins: { right: 8 },
        items: [
          new DivText({
            text: `${receiptId} • ${time}`,
            font_size: 13,
            font_weight: 'bold',
            text_color: '#0F172A',
            max_lines: 1,
          }),
          new DivText({
            text: itemsSummary,
            font_size: 11,
            text_color: '#64748B',
            margins: { top: 3 },
            max_lines: 1,
          }),
        ],
      }),

      // Amount & Status Pill
      container({
        orientation: 'vertical',
        width: { type: 'wrap_content' },
        items: [
          new DivText({
            text: `KES ${amount}`,
            font_size: 14,
            font_weight: 'bold',
            text_alignment_horizontal: 'end',
            alignment_horizontal: 'end',
            text_color: expression(`@{status_${index} == 'Completed' ? '#059669' : '#94A3B8'}`),
          }),
          container({
            width: { type: 'wrap_content' },
            alignment_horizontal: 'end',
            border: { corner_radius: 5 },
            paddings: { left: 6, right: 6, top: 2, bottom: 2 },
            margins: { top: 4 },
            background: [
              {
                type: 'solid',
                color: expression(`@{status_${index} == 'Completed' ? '${iconBgMap[method]}' : '#FEE2E2'}`),
              },
            ],
            items: [
              new DivText({
                text: expression(`@{status_${index} == 'Completed' ? '${method}' : 'REFUNDED'}`),
                font_size: 10,
                font_weight: 'bold',
                width: { type: 'wrap_content' },
                text_color: expression(`@{status_${index} == 'Completed' ? '${pillTextMap[method]}' : '#DC2626'}`),
              }),
            ],
          }),
        ],
      }),
    ],
  });
}

// ---------------------------------------------------------------------------
// 3. Main Sales History Layer
// ---------------------------------------------------------------------------
const netRevenueExpr =
  "(status_1 == 'Completed' ? 2050 : 0) + (status_2 == 'Completed' ? 1500 : 0) + (status_3 == 'Completed' ? 1400 : 0) + (status_4 == 'Completed' ? 2700 : 0) + (status_5 == 'Completed' ? 850 : 0) + (status_6 == 'Completed' ? 3800 : 0)";

const completedCountExpr =
  "(status_1 == 'Completed' ? 1 : 0) + (status_2 == 'Completed' ? 1 : 0) + (status_3 == 'Completed' ? 1 : 0) + (status_4 == 'Completed' ? 1 : 0) + (status_5 == 'Completed' ? 1 : 0) + (status_6 == 'Completed' ? 1 : 0)";

const mpesaTotalExpr =
  "(status_1 == 'Completed' ? 2050 : 0) + (status_4 == 'Completed' ? 2700 : 0) + (status_6 == 'Completed' ? 3800 : 0)";

const cardTotalExpr = "(status_2 == 'Completed' ? 1500 : 0)";
const cashTotalExpr = "(status_3 == 'Completed' ? 1400 : 0) + (status_5 == 'Completed' ? 850 : 0)";

const mainSalesLayer = container({
  orientation: 'vertical',
  width: matchParent(),
  height: matchParent(),
  background: [new DivSolidBackground({ color: '#F8FAFC' })],
  items: [
    // Top Header
    container({
      orientation: 'horizontal',
      width: matchParent(),
      paddings: { top: 20, bottom: 14, left: 14, right: 14 },
      background: [new DivSolidBackground({ color: '#0F172A' })],
      alignment_vertical: 'center',
      items: [
        container({
          orientation: 'vertical',
          width: weighted(1),
          margins: { right: 8 },
          items: [
            new DivText({
              text: 'Sales History',
              font_size: 19,
              font_weight: 'bold',
              text_color: '#FFFFFF',
              max_lines: 1,
            }),
            new DivText({
              text: expression('@{sales_subtitle}'),
              font_size: 12,
              text_color: '#94A3B8',
              margins: { top: 2 },
              max_lines: 1,
            }),
          ],
        }),
        // Compact Z-Report Action Button
        // Wired to `tools://code-generate` — generates a QR of the day's totals
        // into `z_report_qr`, ready to print/share/display. Subtitle updates to
        // confirm the artifact exists (no layout change; it's the same text node).
        container({
          orientation: 'horizontal',
          width: { type: 'wrap_content' },
          background: [new DivSolidBackground({ color: '#2563EB' })],
          border: { corner_radius: 10 },
          paddings: { left: 12, right: 12, top: 8, bottom: 8 },
          alignment_vertical: 'center',
          actions: [
            {
              log_id: 'export_z_report',
              url: expression(
                `tools://code-generate?out=z_report_qr&format=QR_CODE&data=ZREPORT-20261202-KES@{toInteger(${netRevenueExpr})}-@{toInteger(${completedCountExpr})}TXN-MPESA@{toInteger(${mpesaTotalExpr})}-CARD@{toInteger(${cardTotalExpr})}-CASH@{toInteger(${cashTotalExpr})}`
              ),
            },
            {
              log_id: 'export_z_report_msg',
              url: 'div-action://set_variable?name=sales_subtitle&value=Z-Report QR ready • Dec 2',
            },
          ],
          items: [
            new DivText({
              text: 'Z-Report',
              font_size: 12,
              font_weight: 'bold',
              text_color: '#FFFFFF',
              width: { type: 'wrap_content' },
            }),
          ],
        }),
      ],
    }),

    // Scrollable Body
    new DivGallery({
      orientation: 'vertical',
      width: matchParent(),
      height: weighted(1),
      paddings: { top: 14, bottom: 10, left: 12, right: 12 },
      items: [
        // 2-Column Revenue KPI Cards
        container({
          orientation: 'horizontal',
          width: matchParent(),
          margins: { bottom: 12 },
          items: [
            container({
              orientation: 'vertical',
              width: weighted(1),
              background: [new DivSolidBackground({ color: '#FFFFFF' })],
              border: { corner_radius: 12, stroke: { color: '#D1FAE5', width: 1 } },
              paddings: { top: 10, bottom: 10, left: 12, right: 12 },
              items: [
                new DivText({ text: 'NET REVENUE', font_size: 10, font_weight: 'bold', text_color: '#059669' }),
                new DivText({
                  text: expression(`KES @{toInteger(${netRevenueExpr})}`),
                  font_size: 17,
                  font_weight: 'bold',
                  text_color: '#059669',
                  margins: { top: 2 },
                }),
              ],
            }),
            container({ width: { type: 'fixed', value: 10 } }),
            container({
              orientation: 'vertical',
              width: weighted(1),
              background: [new DivSolidBackground({ color: '#FFFFFF' })],
              border: { corner_radius: 12, stroke: { color: '#E2E8F0', width: 1 } },
              paddings: { top: 10, bottom: 10, left: 12, right: 12 },
              items: [
                new DivText({ text: 'COMPLETED SALES', font_size: 10, font_weight: 'bold', text_color: '#64748B' }),
                new DivText({
                  text: expression(`@{toInteger(${completedCountExpr})} receipts`),
                  font_size: 17,
                  font_weight: 'bold',
                  text_color: '#0F172A',
                  margins: { top: 2 },
                }),
              ],
            }),
          ],
        }),

        // Payment Method Filter Row
        container({
          orientation: 'horizontal',
          width: matchParent(),
          margins: { bottom: 12 },
          items: [
            filterPill('All'),
            container({ width: { type: 'fixed', value: 6 } }),
            filterPill('M-Pesa'),
            container({ width: { type: 'fixed', value: 6 } }),
            filterPill('Cash'),
            container({ width: { type: 'fixed', value: 6 } }),
            filterPill('Card'),
          ],
        }),

        new DivText({
          text: 'TAP A RECEIPT FOR DETAILS OR REFUND',
          font_size: 10,
          font_weight: 'bold',
          text_color: '#94A3B8',
          margins: { bottom: 8 },
        }),

        // Sales Transaction Cards — now general/owner-POS items (not beauty).
        // Amounts unchanged so KPIs, footer breakdown and refund math still match.
        saleRowCard(1, '#RCP-1048', '1:32 PM', 'Espresso Blend 250g x1, Oat Milk 1L x1', 'M-Pesa', 2050),
        saleRowCard(2, '#RCP-1047', '12:48 PM', 'Ceramic Pour-Over x1', 'Card', 1500),
        saleRowCard(3, '#RCP-1046', '11:55 AM', 'Cold Brew Pack x2', 'Cash', 1400),
        saleRowCard(4, '#RCP-1045', '11:10 AM', 'Gift Bundle x1, Coffee Grinder x1', 'M-Pesa', 2700),
        saleRowCard(5, '#RCP-1044', '10:20 AM', 'Filter Papers x1', 'Cash', 850),
        saleRowCard(6, '#RCP-1043', '9:35 AM', 'Bulk Order x1 + Delivery', 'M-Pesa', 3800),
      ],
    }),

    // Sticky Footer: Payment Method Breakdown
    container({
      orientation: 'horizontal',
      width: matchParent(),
      background: [new DivSolidBackground({ color: '#FFFFFF' })],
      border: { stroke: { color: '#E2E8F0', width: 1 } },
      paddings: { top: 12, bottom: 14, left: 14, right: 14 },
      items: [
        container({
          orientation: 'vertical',
          width: weighted(1),
          items: [
            new DivText({ text: 'M-PESA', font_size: 10, font_weight: 'bold', text_color: '#16A34A' }),
            new DivText({
              text: expression(`KES @{toInteger(${mpesaTotalExpr})}`),
              font_size: 13,
              font_weight: 'bold',
              text_color: '#0F172A',
              margins: { top: 2 },
            }),
          ],
        }),
        container({
          orientation: 'vertical',
          width: weighted(1),
          items: [
            new DivText({ text: 'CARD', font_size: 10, font_weight: 'bold', text_color: '#2563EB', text_alignment_horizontal: 'center' }),
            new DivText({
              text: expression(`KES @{toInteger(${cardTotalExpr})}`),
              font_size: 13,
              font_weight: 'bold',
              text_color: '#0F172A',
              text_alignment_horizontal: 'center',
              margins: { top: 2 },
            }),
          ],
        }),
        container({
          orientation: 'vertical',
          width: weighted(1),
          items: [
            new DivText({ text: 'CASH', font_size: 10, font_weight: 'bold', text_color: '#64748B', text_alignment_horizontal: 'end' }),
            new DivText({
              text: expression(`KES @{toInteger(${cashTotalExpr})}`),
              font_size: 13,
              font_weight: 'bold',
              text_color: '#0F172A',
              text_alignment_horizontal: 'end',
              margins: { top: 2 },
            }),
          ],
        }),
      ],
    }),
  ],
});

// ---------------------------------------------------------------------------
// 4. Receipt Details & Refund Modal Layer
// ---------------------------------------------------------------------------
const receiptModalLayer = container({
  orientation: 'vertical',
  width: matchParent(),
  height: matchParent(),
  background: [new DivSolidBackground({ color: '#990F172A' })],
  content_alignment_horizontal: 'center',
  content_alignment_vertical: 'center',
  paddings: { left: 18, right: 18, top: 20, bottom: 20 },
  visibility: expression("@{show_receipt_modal == 'open' ? 'visible' : 'gone'}"),
  items: [
    container({
      orientation: 'vertical',
      width: matchParent(),
      background: [new DivSolidBackground({ color: '#FFFFFF' })],
      border: { corner_radius: 18 },
      paddings: { top: 18, bottom: 18, left: 16, right: 16 },
      items: [
        // Modal Header
        container({
          orientation: 'horizontal',
          width: matchParent(),
          alignment_vertical: 'center',
          margins: { bottom: 12 },
          items: [
            container({
              orientation: 'vertical',
              width: weighted(1),
              items: [
                new DivText({ text: expression('Receipt @{sel_receipt_id}'), font_size: 17, font_weight: 'bold', text_color: '#0F172A' }),
                new DivText({ text: expression('@{sel_time}'), font_size: 12, text_color: '#64748B', margins: { top: 2 } }),
              ],
            }),
            container({
              width: { type: 'fixed', value: 30 },
              height: { type: 'fixed', value: 30 },
              background: [new DivSolidBackground({ color: '#F1F5F9' })],
              border: { corner_radius: 15 },
              content_alignment_horizontal: 'center',
              content_alignment_vertical: 'center',
              actions: [{ log_id: 'close_rcp_x', url: 'div-action://set_variable?name=show_receipt_modal&value=closed' }],
              items: [
                new DivText({ text: '✕', font_size: 13, font_weight: 'bold', text_color: '#475569', text_alignment_horizontal: 'center' }),
              ],
            }),
          ],
        }),

        // Status Pill
        container({
          width: { type: 'wrap_content' },
          border: { corner_radius: 6 },
          paddings: { left: 8, right: 8, top: 4, bottom: 4 },
          margins: { bottom: 12 },
          background: [
            {
              type: 'solid',
              color: expression("@{sel_status == 'Completed' ? '#DCFCE7' : '#FEE2E2'}"),
            },
          ],
          items: [
            new DivText({
              text: expression("@{sel_status == 'Completed' ? 'PAID • COMPLETED' : 'REFUNDED'}"),
              font_size: 11,
              font_weight: 'bold',
              width: { type: 'wrap_content' },
              text_color: expression("@{sel_status == 'Completed' ? '#15803D' : '#DC2626'}"),
            }),
          ],
        }),

        // Line Summary Box
        container({
          orientation: 'vertical',
          width: matchParent(),
          background: [new DivSolidBackground({ color: '#F8FAFC' })],
          border: { corner_radius: 12, stroke: { color: '#E2E8F0', width: 1 } },
          paddings: { top: 12, bottom: 12, left: 12, right: 12 },
          margins: { bottom: 14 },
          items: [
            new DivText({ text: 'ITEMS', font_size: 10, font_weight: 'bold', text_color: '#94A3B8', margins: { bottom: 4 } }),
            new DivText({ text: expression('@{sel_items}'), font_size: 13, font_weight: 'bold', text_color: '#0F172A', margins: { bottom: 10 } }),
            container({ width: matchParent(), height: { type: 'fixed', value: 1 }, background: [new DivSolidBackground({ color: '#E2E8F0' })], margins: { bottom: 10 } }),
            container({
              orientation: 'horizontal',
              width: matchParent(),
              alignment_vertical: 'center',
              items: [
                new DivText({ text: expression('Paid via @{sel_method}'), font_size: 12, text_color: '#64748B', width: weighted(1) }),
                new DivText({ text: expression('KES @{toInteger(sel_amount)}'), font_size: 18, font_weight: 'bold', text_color: '#059669' }),
              ],
            }),
          ],
        }),

        // Modal Action Buttons
        container({
          orientation: 'horizontal',
          width: matchParent(),
          items: [
            // Issue Refund Button — now authorized through the engine's biometrics
            // gate before the refund actions run. On a device with no lock screen the
            // gate fails closed (see MainActivity.kt / CredentialGate) so the refund
            // chain never fires; remove the `refund_auth` action if that's undesired.
            container({
              width: weighted(1),
              height: { type: 'fixed', value: 42 },
              background: [new DivSolidBackground({ color: '#FEE2E2' })],
              border: { corner_radius: 10 },
              content_alignment_horizontal: 'center',
              content_alignment_vertical: 'center',
              margins: { right: 10 },
              visibility: expression("@{sel_status == 'Completed' ? 'visible' : 'gone'}"),
              actions: [
                {
                  log_id: 'refund_auth',
                  url: 'tools://biometrics/authenticate?prompt=Authorize%20refund&required_role=owner',
                },
                { log_id: 'refund_1', url: expression("div-action://set_variable?name=status_1&value=@{sel_idx == 1 ? 'Refunded' : status_1}") },
                { log_id: 'refund_2', url: expression("div-action://set_variable?name=status_2&value=@{sel_idx == 2 ? 'Refunded' : status_2}") },
                { log_id: 'refund_3', url: expression("div-action://set_variable?name=status_3&value=@{sel_idx == 3 ? 'Refunded' : status_3}") },
                { log_id: 'refund_4', url: expression("div-action://set_variable?name=status_4&value=@{sel_idx == 4 ? 'Refunded' : status_4}") },
                { log_id: 'refund_5', url: expression("div-action://set_variable?name=status_5&value=@{sel_idx == 5 ? 'Refunded' : status_5}") },
                { log_id: 'refund_6', url: expression("div-action://set_variable?name=status_6&value=@{sel_idx == 6 ? 'Refunded' : status_6}") },
                { log_id: 'refund_sel', url: 'div-action://set_variable?name=sel_status&value=Refunded' },
                { log_id: 'refund_sub', url: expression('div-action://set_variable?name=sales_subtitle&value=Refunded @{sel_receipt_id}') },
                { log_id: 'refund_close', url: 'div-action://set_variable?name=show_receipt_modal&value=closed' },
              ],
              items: [
                new DivText({ text: 'Issue Refund', font_size: 13, font_weight: 'bold', text_color: '#DC2626', text_alignment_horizontal: 'center' }),
              ],
            }),
            // Close Button
            container({
              width: weighted(1),
              height: { type: 'fixed', value: 42 },
              background: [new DivSolidBackground({ color: '#0F172A' })],
              border: { corner_radius: 10 },
              content_alignment_horizontal: 'center',
              content_alignment_vertical: 'center',
              actions: [{ log_id: 'close_rcp_btn', url: 'div-action://set_variable?name=show_receipt_modal&value=closed' }],
              items: [
                new DivText({ text: 'Close', font_size: 13, font_weight: 'bold', text_color: '#FFFFFF', text_alignment_horizontal: 'center' }),
              ],
            }),
          ],
        }),
      ],
    }),
  ],
});

// ---------------------------------------------------------------------------
// 5. Root Overlap Card
// ---------------------------------------------------------------------------
export const salesHistoryCard = divCard({}, {
  log_id: 'styled_sales_history_card',
  variables,
  states: [
    {
      state_id: 0,
      div: container({
        orientation: 'overlap',
        width: matchParent(),
        height: matchParent(),
        items: [mainSalesLayer, receiptModalLayer],
      }),
    },
  ],
});

