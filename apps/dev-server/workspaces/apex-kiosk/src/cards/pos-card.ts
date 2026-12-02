import {
  expression,
  divCard,
  DivContainer,
  DivText,
  DivImage,
  DivSolidBackground,
  NumberVariable,
  StringVariable,
  DivState,
  DivGallery,
  matchParent,
  weighted,
} from '@divkitframework/jsonbuilder'

/** jsonbuilder types container props as a union that wants `item_builder`; cards pass plain props (as the kit does). */
const container = (props: any) => new DivContainer(props as any)
;

// ---------------------------------------------------------------------------
// 1. Global POS State
// ---------------------------------------------------------------------------
const variables = [
  new StringVariable({ name: 'pos_view', value: 'quick_items' }), // 'quick_items' | 'cart'
  new StringVariable({ name: 'pay_method', value: 'M-Pesa' }), // 'M-Pesa' | 'Cash' | 'Card'
  new StringVariable({ name: 'sale_status', value: 'Ready for checkout' }),
  new NumberVariable({ name: 'qty_1', value: 1 }),
  new NumberVariable({ name: 'qty_2', value: 0 }),
  new NumberVariable({ name: 'qty_3', value: 0 }),
  new NumberVariable({ name: 'qty_4', value: 0 }),

  // Scan sink: written by `tools://scan/scan` on the header Scan button.
  // Never rendered directly — read by the auto-add expressions below.
  new StringVariable({ name: 'scanned_sku', value: '' }),
];

// ---------------------------------------------------------------------------
// 2. Styled POS Components
// ---------------------------------------------------------------------------

// Segmented Tab Toggle Button ("Quick Items" / "Cart (N)")
function viewToggleTab(labelExpr, targetView) {
  return container({
    width: weighted(1),
    height: { type: 'fixed', value: 36 },
    border: { corner_radius: 8 },
    background: [
      {
        type: 'solid',
        color: expression(`@{pos_view == '${targetView}' ? '#0F172A' : '#E2E8F0'}`),
      },
    ],
    content_alignment_horizontal: 'center',
    content_alignment_vertical: 'center',
    actions: [
      {
        log_id: `toggle_${targetView}`,
        url: `div-action://set_variable?name=pos_view&value=${targetView}`,
      },
    ],
    items: [
      new DivText({
        text: labelExpr,
        font_size: 13,
        font_weight: 'bold',
        text_color: expression(`@{pos_view == '${targetView}' ? '#FFFFFF' : '#475569'}`),
        text_alignment_horizontal: 'center',
      }),
    ],
  });
}

// Reusable Compact Quantity Stepper
function qtyStepper(index) {
  return container({
    orientation: 'horizontal',
    width: { type: 'wrap_content' },
    alignment_vertical: 'center',
    items: [
      container({
        width: { type: 'fixed', value: 28 },
        height: { type: 'fixed', value: 28 },
        background: [new DivSolidBackground({ color: '#F1F5F9' })],
        border: { corner_radius: 8 },
        content_alignment_horizontal: 'center',
        content_alignment_vertical: 'center',
        actions: [
          {
            log_id: `dec_${index}`,
            url: expression(`div-action://set_variable?name=qty_${index}&value=@{qty_${index} > 0 ? qty_${index} - 1 : 0}`),
          },
        ],
        items: [
          new DivText({
            text: '-',
            font_size: 16,
            font_weight: 'bold',
            text_color: '#475569',
            text_alignment_horizontal: 'center',
          }),
        ],
      }),
      new DivText({
        text: expression(`@{toInteger(qty_${index})}`),
        font_size: 14,
        font_weight: 'bold',
        text_color: '#0F172A',
        width: { type: 'fixed', value: 24 },
        text_alignment_horizontal: 'center',
      }),
      container({
        width: { type: 'fixed', value: 28 },
        height: { type: 'fixed', value: 28 },
        background: [new DivSolidBackground({ color: '#0F172A' })],
        border: { corner_radius: 8 },
        content_alignment_horizontal: 'center',
        content_alignment_vertical: 'center',
        actions: [
          {
            log_id: `inc_${index}`,
            url: expression(`div-action://set_variable?name=qty_${index}&value=@{qty_${index} + 1}`),
          },
        ],
        items: [
          new DivText({
            text: '+',
            font_size: 16,
            font_weight: 'bold',
            text_color: '#FFFFFF',
            text_alignment_horizontal: 'center',
          }),
        ],
      }),
    ],
  });
}

// Product Card for "Quick Items" View
function posItemCard(index, name, subtitle, price, imageUrl) {
  return container({
    orientation: 'horizontal',
    width: matchParent(),
    background: [new DivSolidBackground({ color: '#FFFFFF' })],
    border: { corner_radius: 14, stroke: { color: '#E2E8F0', width: 1 } },
    margins: { bottom: 10 },
    paddings: { top: 10, bottom: 10, left: 10, right: 10 },
    alignment_vertical: 'center',
    items: [
      new DivImage({
        image_url: imageUrl,
        width: { type: 'fixed', value: 56 },
        height: { type: 'fixed', value: 56 },
        border: { corner_radius: 10 },
        margins: { right: 10 },
      }),
      container({
        orientation: 'vertical',
        width: weighted(1),
        items: [
          new DivText({ text: name, font_size: 14, font_weight: 'bold', text_color: '#0F172A', max_lines: 1 }),
          new DivText({ text: subtitle, font_size: 11, text_color: '#64748B', margins: { top: 2, bottom: 4 }, max_lines: 1 }),
          new DivText({ text: `KES ${price}`, font_size: 14, font_weight: 'bold', text_color: '#059669' }),
        ],
      }),
      qtyStepper(index),
    ],
  });
}

// Active Line Item Card for "Cart" View (Only visible when qty > 0)
function cartLineItem(index, name, price, imageUrl) {
  return container({
    orientation: 'horizontal',
    width: matchParent(),
    background: [new DivSolidBackground({ color: '#FFFFFF' })],
    border: { corner_radius: 14, stroke: { color: '#E2E8F0', width: 1 } },
    margins: { bottom: 10 },
    paddings: { top: 10, bottom: 10, left: 10, right: 10 },
    alignment_vertical: 'center',
    visibility: expression(`@{qty_${index} > 0 ? 'visible' : 'gone'}`),
    items: [
      new DivImage({
        image_url: imageUrl,
        width: { type: 'fixed', value: 48 },
        height: { type: 'fixed', value: 48 },
        border: { corner_radius: 10 },
        margins: { right: 10 },
      }),
      container({
        orientation: 'vertical',
        width: weighted(1),
        items: [
          new DivText({ text: name, font_size: 14, font_weight: 'bold', text_color: '#0F172A', max_lines: 1 }),
          new DivText({ text: `KES ${price} each`, font_size: 11, text_color: '#64748B', margins: { top: 2, bottom: 3 } }),
          new DivText({
            text: expression(`Subtotal: KES @{toInteger(qty_${index} * ${price})}`),
            font_size: 13,
            font_weight: 'bold',
            text_color: '#059669',
          }),
        ],
      }),
      qtyStepper(index),
    ],
  });
}

// Payment Method Pill
function paymentPill(label, activeColor) {
  return container({
    width: weighted(1),
    height: { type: 'fixed', value: 34 },
    border: {
      corner_radius: 8,
      stroke: {
        color: expression(`@{pay_method == '${label}' ? '${activeColor}' : '#E2E8F0'}`),
        width: 1,
      },
    },
    background: [
      {
        type: 'solid',
        color: expression(`@{pay_method == '${label}' ? '${activeColor}' : '#F8FAFC'}`),
      },
    ],
    content_alignment_horizontal: 'center',
    content_alignment_vertical: 'center',
    actions: [
      {
        log_id: `pay_${label}`,
        url: `div-action://set_variable?name=pay_method&value=${label}`,
      },
    ],
    items: [
      new DivText({
        text: label,
        font_size: 12,
        font_weight: 'bold',
        text_color: expression(`@{pay_method == '${label}' ? '#FFFFFF' : '#475569'}`),
        text_alignment_horizontal: 'center',
      }),
    ],
  });
}

// ---------------------------------------------------------------------------
// 3. Tab Views: Quick Items & Cart
// ---------------------------------------------------------------------------

// Tab 1: Quick Items Listing — coffee/retail owner-POS products
const quickItemsView = new DivGallery({
  orientation: 'vertical',
  width: matchParent(),
  height: matchParent(),
  paddings: { top: 10, bottom: 10, left: 12, right: 12 },
  items: [
    new DivText({
      text: 'TAP + TO ADD ITEMS TO TICKET',
      font_size: 11,
      font_weight: 'bold',
      text_color: '#94A3B8',
      margins: { bottom: 10 },
    }),
    posItemCard(1, 'Espresso Blend 250g', 'SKU-104 • Whole Bean', 1200, 'https://images.unsplash.com/photo-1447933601403-0c6688de566e?w=150&h=150&fit=crop'),
    posItemCard(2, 'Ceramic Pour-Over', 'SKU-201 • Brew Kit', 1500, 'https://images.unsplash.com/photo-1495474472287-4d71bcdd2085?w=150&h=150&fit=crop'),
    posItemCard(3, 'Oat Milk 1L', 'SKU-209 • Dairy Alt', 850, 'https://images.unsplash.com/photo-1563636619-e9143da7973b?w=150&h=150&fit=crop'),
    posItemCard(4, 'Cold Brew Pack', 'SKU-405 • 4-Pack', 700, 'https://images.unsplash.com/photo-1461023058943-07fcbe16d735?w=150&h=150&fit=crop'),
  ],
});

// Tab 2: Active Cart View
const cartView = new DivGallery({
  orientation: 'vertical',
  width: matchParent(),
  height: matchParent(),
  paddings: { top: 10, bottom: 10, left: 12, right: 12 },
  items: [
    // Active Cart Header Label (hidden when cart is empty)
    new DivText({
      text: 'CURRENT TICKET ITEMS',
      font_size: 11,
      font_weight: 'bold',
      text_color: '#94A3B8',
      margins: { bottom: 10 },
      visibility: expression("@{(qty_1 + qty_2 + qty_3 + qty_4) > 0 ? 'visible' : 'gone'}"),
    }),

    // Active Line Items
    cartLineItem(1, 'Espresso Blend 250g', 1200, 'https://images.unsplash.com/photo-1447933601403-0c6688de566e?w=150&h=150&fit=crop'),
    cartLineItem(2, 'Ceramic Pour-Over', 1500, 'https://images.unsplash.com/photo-1495474472287-4d71bcdd2085?w=150&h=150&fit=crop'),
    cartLineItem(3, 'Oat Milk 1L', 850, 'https://images.unsplash.com/photo-1563636619-e9143da7973b?w=150&h=150&fit=crop'),
    cartLineItem(4, 'Cold Brew Pack', 700, 'https://images.unsplash.com/photo-1461023058943-07fcbe16d735?w=150&h=150&fit=crop'),

    // Empty Cart Placeholder Card (visible when total qty == 0)
    container({
      orientation: 'vertical',
      width: matchParent(),
      background: [new DivSolidBackground({ color: '#FFFFFF' })],
      border: { corner_radius: 16, stroke: { color: '#E2E8F0', width: 1 } },
      paddings: { top: 28, bottom: 28, left: 20, right: 20 },
      content_alignment_horizontal: 'center',
      content_alignment_vertical: 'center',
      visibility: expression("@{(qty_1 + qty_2 + qty_3 + qty_4) == 0 ? 'visible' : 'gone'}"),
      items: [
        new DivImage({
          image_url: 'https://img.icons8.com/ios/100/94A3B8/shopping-cart.png',
          width: { type: 'fixed', value: 44 },
          height: { type: 'fixed', value: 44 },
          margins: { bottom: 12 },
          alignment_horizontal: 'center',
        }),
        new DivText({
          text: 'Your Cart is Empty',
          font_size: 16,
          font_weight: 'bold',
          text_color: '#0F172A',
          text_alignment_horizontal: 'center',
        }),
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
          actions: [{ log_id: 'empty_goto_quick', url: 'div-action://set_variable?name=pos_view&value=quick_items' }],
          items: [
            new DivText({
              text: 'Browse Quick Items',
              font_size: 13,
              font_weight: 'bold',
              text_color: '#FFFFFF',
              width: { type: 'wrap_content' },
            }),
          ],
        }),
      ],
    }),
  ],
});

// ---------------------------------------------------------------------------
// 4. Root POS Card Layout
// ---------------------------------------------------------------------------
export const posCard = divCard({}, {
  log_id: 'styled_pos_card',
  variables,
  states: [
    {
      state_id: 0,
      div: container({
        orientation: 'vertical',
        width: matchParent(),
        height: matchParent(),
        background: [new DivSolidBackground({ color: '#F8FAFC' })],
        items: [
          // Top POS Header with Barcode Scanner Trigger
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
                    text: 'QuickPOS Checkout',
                    font_size: 19,
                    font_weight: 'bold',
                    text_color: '#FFFFFF',
                    max_lines: 1,
                  }),
                  new DivText({
                    text: expression('@{sale_status}'),
                    font_size: 12,
                    text_color: '#94A3B8',
                    margins: { top: 2 },
                    max_lines: 1,
                  }),
                ],
              }),
              // Hardware Scanner Button (wrap_content so it doesn't crowd the title)
              container({
                orientation: 'horizontal',
                width: { type: 'wrap_content' },
                background: [new DivSolidBackground({ color: '#2563EB' })],
                border: { corner_radius: 10 },
                paddings: { left: 10, right: 10, top: 8, bottom: 8 },
                alignment_vertical: 'center',
                actions: [
                  // 1. Live camera scan — engine's NativeToolsSuite.liveScanSink.
                  //    Result: first decoded symbology written into `scanned_sku`.
                  {
                    log_id: 'scan_barcode_open',
                    url: 'tools://scan/scan?out=scanned_sku',
                  },
                  // 2. If scanned SKU matches a product, add one to its qty.
                  //    All 4 products have SKUs now, so all 4 are wired.
                  {
                    log_id: 'scan_match_1',
                    url: expression(
                      "div-action://set_variable?name=qty_1&value=@{scanned_sku == 'SKU-104' ? qty_1 + 1 : qty_1}"
                    ),
                  },
                  {
                    log_id: 'scan_match_2',
                    url: expression(
                      "div-action://set_variable?name=qty_2&value=@{scanned_sku == 'SKU-201' ? qty_2 + 1 : qty_2}"
                    ),
                  },
                  {
                    log_id: 'scan_match_3',
                    url: expression(
                      "div-action://set_variable?name=qty_3&value=@{scanned_sku == 'SKU-209' ? qty_3 + 1 : qty_3}"
                    ),
                  },
                  {
                    log_id: 'scan_match_4',
                    url: expression(
                      "div-action://set_variable?name=qty_4&value=@{scanned_sku == 'SKU-405' ? qty_4 + 1 : qty_4}"
                    ),
                  },
                  // 3. Status-line feedback — same text element, new content.
                  {
                    log_id: 'scan_status_feedback',
                    url: expression(
                      "div-action://set_variable?name=sale_status&value=Scanned @{scanned_sku}"
                    ),
                  },
                ],
                items: [
                  new DivImage({
                    image_url: 'https://img.icons8.com/ios-filled/50/FFFFFF/barcode-scanner.png',
                    width: { type: 'fixed', value: 18 },
                    height: { type: 'fixed', value: 18 },
                    margins: { right: 6 },
                  }),
                  new DivText({
                    text: 'Scan',
                    font_size: 13,
                    font_weight: 'bold',
                    text_color: '#FFFFFF',
                    width: { type: 'wrap_content' },
                  }),
                ],
              }),
            ],
          }),

          // Segmented View Switcher: Quick Items | Cart (N)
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
                  viewToggleTab(expression('Cart (@{toInteger(qty_1 + qty_2 + qty_3 + qty_4)})'), 'cart'),
                ],
              }),
            ],
          }),

          // Dynamic Body State (Quick Items or Cart)
          container({
            orientation: 'vertical',
            width: matchParent(),
            height: weighted(1),
            items: [
              new DivState({
                id: 'pos_tab_content',
                width: matchParent(),
                height: matchParent(),
                state_id_variable: 'pos_view',
                default_state_id: 'quick_items',
                states: [
                  { state_id: 'quick_items', div: quickItemsView },
                  { state_id: 'cart', div: cartView },
                ],
              }),
            ],
          }),

          // Sticky Checkout Summary Footer
          container({
            orientation: 'vertical',
            width: matchParent(),
            background: [new DivSolidBackground({ color: '#FFFFFF' })],
            border: { stroke: { color: '#E2E8F0', width: 1 } },
            paddings: { top: 12, bottom: 14, left: 14, right: 14 },
            items: [
              // Payment Method Selector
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

              // Total Calculation Row
              container({
                orientation: 'horizontal',
                width: matchParent(),
                alignment_vertical: 'center',
                margins: { bottom: 12 },
                items: [
                  new DivText({
                    text: expression('@{toInteger(qty_1 + qty_2 + qty_3 + qty_4)} pcs • @{pay_method}'),
                    font_size: 13,
                    font_weight: 'bold',
                    text_color: '#64748B',
                    width: weighted(1),
                  }),
                  new DivText({
                    text: expression('KES @{toInteger(qty_1 * 1200 + qty_2 * 1500 + qty_3 * 850 + qty_4 * 700)}'),
                    font_size: 20,
                    font_weight: 'bold',
                    text_color: '#0F172A',
                  }),
                ],
              }),

              // Clear + Charge Buttons Row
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
                      { log_id: 'clr_1', url: 'div-action://set_variable?name=qty_1&value=0' },
                      { log_id: 'clr_2', url: 'div-action://set_variable?name=qty_2&value=0' },
                      { log_id: 'clr_3', url: 'div-action://set_variable?name=qty_3&value=0' },
                      { log_id: 'clr_4', url: 'div-action://set_variable?name=qty_4&value=0' },
                      { log_id: 'clr_msg', url: 'div-action://set_variable?name=sale_status&value=Ticket cleared' },
                    ],
                    items: [
                      new DivText({
                        text: 'Clear',
                        font_size: 14,
                        font_weight: 'bold',
                        text_color: '#DC2626',
                        text_alignment_horizontal: 'center',
                      }),
                    ],
                  }),
                  container({ width: { type: 'fixed', value: 8 } }),
                  container({
                    width: weighted(1),
                    height: { type: 'fixed', value: 46 },
                    background: [
                      {
                        type: 'solid',
                        color: expression('@{(qty_1 + qty_2 + qty_3 + qty_4) > 0 ? "#16A34A" : "#94A3B8"}'),
                      },
                    ],
                    border: { corner_radius: 10 },
                    content_alignment_horizontal: 'center',
                    content_alignment_vertical: 'center',
                    actions: [
                      {
                        log_id: 'charge_sale',
                        url: expression('div-action://set_variable?name=sale_status&value=Paid KES @{toInteger(qty_1 * 1200 + qty_2 * 1500 + qty_3 * 850 + qty_4 * 700)} via @{pay_method}'),
                      },
                      { log_id: 'reset_1', url: 'div-action://set_variable?name=qty_1&value=0' },
                      { log_id: 'reset_2', url: 'div-action://set_variable?name=qty_2&value=0' },
                      { log_id: 'reset_3', url: 'div-action://set_variable?name=qty_3&value=0' },
                      { log_id: 'reset_4', url: 'div-action://set_variable?name=qty_4&value=0' },
                    ],
                    items: [
                      new DivText({
                        text: expression('Charge KES @{toInteger(qty_1 * 1200 + qty_2 * 1500 + qty_3 * 850 + qty_4 * 700)}'),
                        font_size: 15,
                        font_weight: 'bold',
                        text_color: '#FFFFFF',
                        text_alignment_horizontal: 'center',
                      }),
                    ],
                  }),
                ],
              }),
            ],
          }),
        ],
      }),
    },
  ],
});

