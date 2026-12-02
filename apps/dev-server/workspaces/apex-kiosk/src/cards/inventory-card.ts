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
// 1. Global Inventory & Modal State
// ---------------------------------------------------------------------------
const variables = [
  new StringVariable({ name: 'filter_mode', value: 'All' }), // 'All' | 'Low' | 'Healthy'
  new StringVariable({ name: 'inv_status', value: '4 SKUs tracked • Live Stock' }),
  new StringVariable({ name: 'show_add_modal', value: 'closed' }), // 'open' | 'closed'

  // Add Item Modal Form Inputs
  new StringVariable({ name: 'new_item_name', value: '' }),
  new StringVariable({ name: 'new_item_sku', value: '' }),
  new StringVariable({ name: 'new_item_price', value: '' }),
  new StringVariable({ name: 'new_item_qty', value: '' }),

  // Add Item Modal — chosen image (filled by tools://image/source, previewed live)
  new StringVariable({ name: 'new_item_image', value: '' }),

  // Existing Item Stock Counts
  new NumberVariable({ name: 'stock_1', value: 14 }), // Healthy
  new NumberVariable({ name: 'stock_2', value: 3 }),  // Low Stock
  new NumberVariable({ name: 'stock_3', value: 0 }),  // Out of Stock
  new NumberVariable({ name: 'stock_4', value: 9 }),  // Healthy

  // Dynamic 5th Item (Populated when saving from the Add Item modal)
  new StringVariable({ name: 'added_item_visible', value: 'gone' }),
  new StringVariable({ name: 'custom_name', value: 'New Product' }),
  new StringVariable({ name: 'custom_sku', value: 'SKU-501' }),
  new NumberVariable({ name: 'price_5', value: 0 }),
  new NumberVariable({ name: 'stock_5', value: 0 }),

  // 5th Item image — seeded with a coffee-themed placeholder so the card keeps
  // its look until the user picks a replacement through the modal.
  new StringVariable({
    name: 'custom_image',
    value: 'https://images.unsplash.com/photo-1556742049-0cfed4f6a45d?w=150&h=150&fit=crop',
  }),
];

// ---------------------------------------------------------------------------
// 2. Styled Helpers & Components
// ---------------------------------------------------------------------------

// Styled DivInput Field
function formInput(
  id: string,
  textVar: string,
  hint: string,
  keyboardType = 'single_line_text',
  widthSpec: any = matchParent(),
): any {
  return {
    type: 'input',
    id,
    text_variable: textVar,
    hint_text: hint,
    hint_color: '#94A3B8',
    text_color: '#0F172A',
    font_size: 14,
    keyboard_type: keyboardType,
    native_interface: { color: '#00000000' },
    width: widthSpec,
    paddings: { top: 10, bottom: 10, left: 12, right: 12 },
    background: [{ type: 'solid', color: '#F8FAFC' }],
    border: { corner_radius: 10, stroke: { color: '#CBD5E1', width: 1 } },
  };
}

// Filter Pill Button
function filterPill(label, modeValue) {
  return container({
    width: weighted(1),
    height: { type: 'fixed', value: 34 },
    border: {
      corner_radius: 8,
      stroke: {
        color: expression(`@{filter_mode == '${modeValue}' ? '#0F172A' : '#E2E8F0'}`),
        width: 1,
      },
    },
    background: [
      {
        type: 'solid',
        color: expression(`@{filter_mode == '${modeValue}' ? '#0F172A' : '#FFFFFF'}`),
      },
    ],
    content_alignment_horizontal: 'center',
    content_alignment_vertical: 'center',
    actions: [
      {
        log_id: `filter_${modeValue}`,
        url: `div-action://set_variable?name=filter_mode&value=${modeValue}`,
      },
    ],
    items: [
      new DivText({
        text: label,
        font_size: 12,
        font_weight: 'bold',
        text_color: expression(`@{filter_mode == '${modeValue}' ? '#FFFFFF' : '#64748B'}`),
        text_alignment_horizontal: 'center',
      }),
    ],
  });
}

// Styled Inventory Item Card (Safe for 320px+ screens)
function inventoryItemCard(index, nameExpr, skuPriceExpr, priceExpr, imageUrl, extraVisibilityExpr: any = null) {
  const baseFilterExpr = `filter_mode == 'All' ? true : (filter_mode == 'Low' && stock_${index} <= 5 ? true : (filter_mode == 'Healthy' && stock_${index} > 5))`;
  const visibilityExpr = extraVisibilityExpr
    ? `@{${extraVisibilityExpr} && (${baseFilterExpr}) ? 'visible' : 'gone'}`
    : `@{${baseFilterExpr} ? 'visible' : 'gone'}`;

  return container({
    orientation: 'vertical',
    width: matchParent(),
    background: [new DivSolidBackground({ color: '#FFFFFF' })],
    border: { corner_radius: 14, stroke: { color: '#E2E8F0', width: 1 } },
    margins: { bottom: 10 },
    paddings: { top: 12, bottom: 12, left: 12, right: 12 },
    visibility: expression(visibilityExpr),
    items: [
      // Top Row: Image + Info + Stock Stepper
      container({
        orientation: 'horizontal',
        width: matchParent(),
        alignment_vertical: 'center',
        items: [
          new DivImage({
            image_url: imageUrl,
            width: { type: 'fixed', value: 54 },
            height: { type: 'fixed', value: 54 },
            border: { corner_radius: 10 },
            margins: { right: 10 },
          }),

          // Item Name, SKU & Status Pill
          container({
            orientation: 'vertical',
            width: weighted(1),
            items: [
              new DivText({
                text: nameExpr,
                font_size: 14,
                font_weight: 'bold',
                text_color: '#0F172A',
                max_lines: 1,
              }),
              new DivText({
                text: skuPriceExpr,
                font_size: 11,
                text_color: '#64748B',
                margins: { top: 2, bottom: 6 },
                max_lines: 1,
              }),
              // Tight Status Badge Pill (wrap_content so it doesn't stretch)
              container({
                width: { type: 'wrap_content' },
                border: { corner_radius: 6 },
                paddings: { left: 8, right: 8, top: 3, bottom: 3 },
                background: [
                  {
                    type: 'solid',
                    color: expression(
                      `@{stock_${index} == 0 ? '#FEE2E2' : (stock_${index} <= 5 ? '#FEF3C7' : '#DCFCE7')}`
                    ),
                  },
                ],
                items: [
                  new DivText({
                    text: expression(
                      `@{stock_${index} == 0 ? 'OUT OF STOCK' : (stock_${index} <= 5 ? 'LOW STOCK' : 'IN STOCK')}`
                    ),
                    font_size: 10,
                    font_weight: 'bold',
                    width: { type: 'wrap_content' },
                    text_color: expression(
                      `@{stock_${index} == 0 ? '#DC2626' : (stock_${index} <= 5 ? '#B45309' : '#15803D')}`
                    ),
                  }),
                ],
              }),
            ],
          }),

          // Compact Stock Stepper
          container({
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
                    log_id: `sub_stock_${index}`,
                    url: expression(
                      `div-action://set_variable?name=stock_${index}&value=@{stock_${index} > 0 ? stock_${index} - 1 : 0}`
                    ),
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
                text: expression(`@{toInteger(stock_${index})}`),
                font_size: 14,
                font_weight: 'bold',
                text_color: '#0F172A',
                width: { type: 'fixed', value: 28 },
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
                    log_id: `add_stock_${index}`,
                    url: expression(`div-action://set_variable?name=stock_${index}&value=@{stock_${index} + 1}`),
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
          }),
        ],
      }),

      // Divider
      container({
        width: matchParent(),
        height: { type: 'fixed', value: 1 },
        background: [new DivSolidBackground({ color: '#F1F5F9' })],
        margins: { top: 10, bottom: 8 },
      }),

      // Bottom Strip: Live Item Valuation + Tight +5 Restock Pill
      container({
        orientation: 'horizontal',
        width: matchParent(),
        alignment_vertical: 'center',
        items: [
          new DivText({
            text: expression(`Value: KES @{toInteger(stock_${index} * ${priceExpr})}`),
            font_size: 12,
            font_weight: 'bold',
            text_color: '#475569',
            width: weighted(1),
          }),
          container({
            width: { type: 'wrap_content' },
            background: [new DivSolidBackground({ color: '#EFF6FF' })],
            border: { corner_radius: 6 },
            paddings: { left: 10, right: 10, top: 5, bottom: 5 },
            actions: [
              {
                log_id: `restock_5_${index}`,
                url: expression(`div-action://set_variable?name=stock_${index}&value=@{stock_${index} + 5}`),
              },
              {
                log_id: `restock_msg_${index}`,
                url: expression(`div-action://set_variable?name=inv_status&value=Restocked +5 ${nameExpr}`),
              },
            ],
            items: [
              new DivText({
                text: '+5 Restock',
                font_size: 11,
                font_weight: 'bold',
                width: { type: 'wrap_content' },
                text_color: '#2563EB',
              }),
            ],
          }),
        ],
      }),
    ],
  });
}

// ---------------------------------------------------------------------------
// 3. Main Inventory Screen Layer
// ---------------------------------------------------------------------------
const mainInventoryLayer = container({
  orientation: 'vertical',
  width: matchParent(),
  height: matchParent(),
  background: [new DivSolidBackground({ color: '#F8FAFC' })],
  items: [
    // Top Header with "+ Add Item" Button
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
              text: 'Inventory Control',
              font_size: 19,
              font_weight: 'bold',
              text_color: '#FFFFFF',
              max_lines: 1,
            }),
            new DivText({
              text: expression('@{inv_status}'),
              font_size: 12,
              text_color: '#94A3B8',
              margins: { top: 2 },
              max_lines: 1,
            }),
          ],
        }),
        // "+ Add Item" Modal Trigger (wrap_content so it doesn't crowd the title)
        container({
          orientation: 'horizontal',
          width: { type: 'wrap_content' },
          background: [new DivSolidBackground({ color: '#2563EB' })],
          border: { corner_radius: 10 },
          paddings: { left: 12, right: 12, top: 8, bottom: 8 },
          alignment_vertical: 'center',
          actions: [
            {
              log_id: 'open_add_item_modal',
              url: 'div-action://set_variable?name=show_add_modal&value=open',
            },
          ],
          items: [
            new DivText({
              text: '+ Add Item',
              font_size: 13,
              font_weight: 'bold',
              text_color: '#FFFFFF',
              width: { type: 'wrap_content' },
            }),
          ],
        }),
      ],
    }),

    // Scrollable Inventory Body
    new DivGallery({
      orientation: 'vertical',
      width: matchParent(),
      height: weighted(1),
      paddings: { top: 14, bottom: 10, left: 12, right: 12 },
      items: [
        // 2-Column KPI Summary Row
        container({
          orientation: 'horizontal',
          width: matchParent(),
          margins: { bottom: 12 },
          items: [
            container({
              orientation: 'vertical',
              width: weighted(1),
              background: [new DivSolidBackground({ color: '#FFFFFF' })],
              border: { corner_radius: 12, stroke: { color: '#E2E8F0', width: 1 } },
              paddings: { top: 10, bottom: 10, left: 12, right: 12 },
              items: [
                new DivText({ text: 'TOTAL STOCK', font_size: 10, font_weight: 'bold', text_color: '#64748B' }),
                new DivText({
                  text: expression('@{toInteger(stock_1 + stock_2 + stock_3 + stock_4 + stock_5)} units'),
                  font_size: 17,
                  font_weight: 'bold',
                  text_color: '#0F172A',
                  margins: { top: 2 },
                }),
              ],
            }),
            container({ width: { type: 'fixed', value: 10 } }),
            container({
              orientation: 'vertical',
              width: weighted(1),
              background: [new DivSolidBackground({ color: '#FFFFFF' })],
              border: { corner_radius: 12, stroke: { color: '#FECACA', width: 1 } },
              paddings: { top: 10, bottom: 10, left: 12, right: 12 },
              items: [
                new DivText({ text: 'NEEDS RESTOCK', font_size: 10, font_weight: 'bold', text_color: '#DC2626' }),
                new DivText({
                  text: expression(
                    "@{toInteger((stock_1 <= 5 ? 1 : 0) + (stock_2 <= 5 ? 1 : 0) + (stock_3 <= 5 ? 1 : 0) + (stock_4 <= 5 ? 1 : 0) + (added_item_visible == 'visible' && stock_5 <= 5 ? 1 : 0))} alerts"
                  ),
                  font_size: 17,
                  font_weight: 'bold',
                  text_color: '#DC2626',
                  margins: { top: 2 },
                }),
              ],
            }),
          ],
        }),

        // Filter Tabs Row
        container({
          orientation: 'horizontal',
          width: matchParent(),
          margins: { bottom: 12 },
          items: [
            filterPill('All Items', 'All'),
            container({ width: { type: 'fixed', value: 8 } }),
            filterPill('Low / Out', 'Low'),
            container({ width: { type: 'fixed', value: 8 } }),
            filterPill('Healthy', 'Healthy'),
          ],
        }),

        // Product Stock Cards — coffee/retail owner-POS inventory
        inventoryItemCard(1, 'Espresso Blend 250g', 'SKU-104 • KES 1200', '1200', 'https://images.unsplash.com/photo-1447933601403-0c6688de566e?w=150&h=150&fit=crop'),
        inventoryItemCard(2, 'Oat Milk 1L', 'SKU-209 • KES 850', '850', 'https://images.unsplash.com/photo-1563636619-e9143da7973b?w=150&h=150&fit=crop'),
        inventoryItemCard(3, 'Filter Papers 100ct', 'SKU-312 • KES 450', '450', 'https://images.unsplash.com/photo-1442512595331-e89e73853f31?w=150&h=150&fit=crop'),
        inventoryItemCard(4, 'Coffee Grinder', 'SKU-418 • KES 600', '600', 'https://images.unsplash.com/photo-1521389508051-d7ffb5dc8bbf?w=150&h=150&fit=crop'),

        // Dynamically Added 5th Item (Appears when saved from the modal form)
        // Image is wired to `custom_image` so whatever the user picks in the modal
        // carries through to this card.
        inventoryItemCard(
          5,
          expression('@{custom_name}'),
          expression('@{custom_sku} • KES @{toInteger(price_5)}'),
          'price_5',
          expression('@{custom_image}'),
          "added_item_visible == 'visible'"
        ),
      ],
    }),

    // Clean Sticky Footer (Total Stock Value Only)
    container({
      orientation: 'horizontal',
      width: matchParent(),
      background: [new DivSolidBackground({ color: '#FFFFFF' })],
      border: { stroke: { color: '#E2E8F0', width: 1 } },
      paddings: { top: 14, bottom: 14, left: 16, right: 16 },
      alignment_vertical: 'center',
      items: [
        new DivText({
          text: 'Total Stock Value',
          font_size: 13,
          font_weight: 'bold',
          text_color: '#64748B',
          width: weighted(1),
        }),
        new DivText({
          text: expression('KES @{toInteger(stock_1 * 1200 + stock_2 * 850 + stock_3 * 450 + stock_4 * 600 + stock_5 * price_5)}'),
          font_size: 19,
          font_weight: 'bold',
          text_color: '#059669',
          width: { type: 'wrap_content' },
        }),
      ],
    }),
  ],
});

// ---------------------------------------------------------------------------
// 4. Add Item Modal Form Overlay
// ---------------------------------------------------------------------------
const addItemModalLayer = container({
  orientation: 'vertical',
  width: matchParent(),
  height: matchParent(),
  background: [new DivSolidBackground({ color: '#990F172A' })], // Semi-transparent dark backdrop
  content_alignment_horizontal: 'center',
  content_alignment_vertical: 'center',
  paddings: { left: 18, right: 18, top: 20, bottom: 20 },
  visibility: expression("@{show_add_modal == 'open' ? 'visible' : 'gone'}"),
  items: [
    // White Modal Card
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
          margins: { bottom: 14 },
          items: [
            container({
              orientation: 'vertical',
              width: weighted(1),
              items: [
                new DivText({ text: 'Add New Item', font_size: 17, font_weight: 'bold', text_color: '#0F172A' }),
                new DivText({ text: 'Enter product details below', font_size: 12, text_color: '#64748B', margins: { top: 2 } }),
              ],
            }),
            container({
              width: { type: 'fixed', value: 30 },
              height: { type: 'fixed', value: 30 },
              background: [new DivSolidBackground({ color: '#F1F5F9' })],
              border: { corner_radius: 15 },
              content_alignment_horizontal: 'center',
              content_alignment_vertical: 'center',
              actions: [{ log_id: 'close_modal_x', url: 'div-action://set_variable?name=show_add_modal&value=closed' }],
              items: [
                new DivText({ text: '✕', font_size: 13, font_weight: 'bold', text_color: '#475569', text_alignment_horizontal: 'center' }),
              ],
            }),
          ],
        }),

        // Product Name Field
        new DivText({ text: 'PRODUCT NAME', font_size: 10, font_weight: 'bold', text_color: '#64748B', margins: { bottom: 6 } }),
        formInput('input_item_name', 'new_item_name', 'e.g. Kenya AA Beans'),

        // -------------------------------------------------------------------
        // PRODUCT IMAGE — picker + live preview
        // The tap on the blue tile fires the engine's image-source tool, which
        // lets the user choose between the camera and an existing file (same
        // ImageSourceHost.choose(allowCamera) path as NativeToolsSuite in the
        // Android host). The tool writes the resulting cache path into
        // `new_item_image`; the preview below re-renders from that variable.
        // -------------------------------------------------------------------
        new DivText({ text: 'PRODUCT IMAGE', font_size: 10, font_weight: 'bold', text_color: '#64748B', margins: { top: 12, bottom: 6 } }),
        container({
          orientation: 'horizontal',
          width: matchParent(),
          alignment_vertical: 'center',
          items: [
            // Preview tile (56x56) — shows the placeholder until an image is picked
            container({
              width: { type: 'fixed', value: 56 },
              height: { type: 'fixed', value: 56 },
              background: [new DivSolidBackground({ color: '#F8FAFC' })],
              border: { corner_radius: 10, stroke: { color: '#CBD5E1', width: 1 } },
              content_alignment_horizontal: 'center',
              content_alignment_vertical: 'center',
              items: [
                // Chosen image (fills the tile)
                new DivImage({
                  image_url: expression('@{new_item_image}'),
                  width: matchParent(),
                  height: matchParent(),
                  border: { corner_radius: 10 },
                  scale: 'fill',
                  visibility: expression("@{new_item_image != '' ? 'visible' : 'gone'}"),
                }),
                // Placeholder icon (shown only when nothing has been picked yet)
                new DivImage({
                  image_url: 'https://img.icons8.com/ios-filled/50/94A3B8/image.png',
                  width: { type: 'fixed', value: 22 },
                  height: { type: 'fixed', value: 22 },
                  visibility: expression("@{new_item_image == '' ? 'visible' : 'gone'}"),
                }),
              ],
            }),
            container({ width: { type: 'fixed', value: 10 } }),
            // Choose Image button — same footprint as the barcode scan tile
            container({
              orientation: 'horizontal',
              width: weighted(1),
              height: { type: 'fixed', value: 56 },
              background: [new DivSolidBackground({ color: '#EFF6FF' })],
              border: { corner_radius: 10, stroke: { color: '#BFDBFE', width: 1 } },
              content_alignment_horizontal: 'center',
              content_alignment_vertical: 'center',
              actions: [
                {
                  log_id: 'modal_pick_image',
                  // Engine: NativeToolsSuite.imageSourceSink(allowCamera = true)
                  // -> ImageSourceHost.choose(true) -> camera OR file picker
                  // Result: temp cache path written into `new_item_image`
                  url: 'tools://image/source?out=new_item_image&allow_camera=true',
                },
              ],
              items: [
                new DivImage({
                  image_url: 'https://img.icons8.com/ios-filled/50/2563EB/image.png',
                  width: { type: 'fixed', value: 20 },
                  height: { type: 'fixed', value: 20 },
                  margins: { right: 8 },
                }),
                new DivText({ text: 'Choose Image', font_size: 13, font_weight: 'bold', text_color: '#2563EB' }),
              ],
            }),
          ],
        }),

        // SKU / Barcode Field + Live Camera Scan Button
        new DivText({ text: 'SKU / BARCODE', font_size: 10, font_weight: 'bold', text_color: '#64748B', margins: { top: 12, bottom: 6 } }),
        container({
          orientation: 'horizontal',
          width: matchParent(),
          alignment_vertical: 'center',
          items: [
            formInput('input_item_sku', 'new_item_sku', 'e.g. SKU-502', 'single_line_text', weighted(1)),
            container({ width: { type: 'fixed', value: 8 } }),
            container({
              width: { type: 'fixed', value: 40 },
              height: { type: 'fixed', value: 40 },
              background: [new DivSolidBackground({ color: '#EFF6FF' })],
              border: { corner_radius: 10, stroke: { color: '#BFDBFE', width: 1 } },
              content_alignment_horizontal: 'center',
              content_alignment_vertical: 'center',
              actions: [
                {
                  log_id: 'modal_scan_barcode',
                  // Engine: NativeToolsSuite.liveScanSink (CameraX analysis mode)
                  // Result: first decoded symbology written into `new_item_sku`
                  url: 'tools://scan/scan?out=new_item_sku',
                },
              ],
              items: [
                new DivImage({
                  image_url: 'https://img.icons8.com/ios-filled/50/2563EB/barcode-scanner.png',
                  width: { type: 'fixed', value: 20 },
                  height: { type: 'fixed', value: 20 },
                }),
              ],
            }),
          ],
        }),

        // Price & Initial Stock Row
        container({
          orientation: 'horizontal',
          width: matchParent(),
          margins: { top: 12 },
          items: [
            container({
              orientation: 'vertical',
              width: weighted(1),
              items: [
                new DivText({ text: 'PRICE (KES)', font_size: 10, font_weight: 'bold', text_color: '#64748B', margins: { bottom: 6 } }),
                formInput('input_item_price', 'new_item_price', 'e.g. 950', 'number'),
              ],
            }),
            container({ width: { type: 'fixed', value: 10 } }),
            container({
              orientation: 'vertical',
              width: weighted(1),
              items: [
                new DivText({ text: 'INITIAL QTY', font_size: 10, font_weight: 'bold', text_color: '#64748B', margins: { bottom: 6 } }),
                formInput('input_item_qty', 'new_item_qty', 'e.g. 12', 'number'),
              ],
            }),
          ],
        }),

        // Cancel & Save Buttons
        container({
          orientation: 'horizontal',
          width: matchParent(),
          margins: { top: 18 },
          items: [
            container({
              width: weighted(1),
              height: { type: 'fixed', value: 42 },
              background: [new DivSolidBackground({ color: '#F1F5F9' })],
              border: { corner_radius: 10 },
              content_alignment_horizontal: 'center',
              content_alignment_vertical: 'center',
              actions: [{ log_id: 'cancel_add_item', url: 'div-action://set_variable?name=show_add_modal&value=closed' }],
              items: [
                new DivText({ text: 'Cancel', font_size: 13, font_weight: 'bold', text_color: '#475569', text_alignment_horizontal: 'center' }),
              ],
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
                {
                  log_id: 'save_custom_name',
                  url: expression("div-action://set_variable?name=custom_name&value=@{new_item_name == '' ? 'New Product' : new_item_name}"),
                },
                {
                  log_id: 'save_custom_sku',
                  url: expression("div-action://set_variable?name=custom_sku&value=@{new_item_sku == '' ? 'SKU-502' : new_item_sku}"),
                },
                {
                  log_id: 'save_custom_price',
                  url: expression("div-action://set_variable?name=price_5&value=@{new_item_price == '' ? 950 : toInteger(new_item_price)}"),
                },
                {
                  // Picked image follows the item. Falls back to the coffee-themed
                  // placeholder when the user skipped the picker.
                  log_id: 'save_custom_image',
                  url: expression(
                    "div-action://set_variable?name=custom_image&value=@{new_item_image == '' ? 'https://images.unsplash.com/photo-1556742049-0cfed4f6a45d?w=150&h=150&fit=crop' : new_item_image}"
                  ),
                },
                {
                  log_id: 'save_custom_qty',
                  url: expression("div-action://set_variable?name=stock_5&value=@{new_item_qty == '' ? 10 : toInteger(new_item_qty)}"),
                },
                {
                  log_id: 'show_added_item',
                  url: 'div-action://set_variable?name=added_item_visible&value=visible',
                },
                {
                  log_id: 'update_inv_status',
                  url: expression("div-action://set_variable?name=inv_status&value=Added @{new_item_name == '' ? 'New Product' : new_item_name}"),
                },
                {
                  log_id: 'close_modal_on_save',
                  url: 'div-action://set_variable?name=show_add_modal&value=closed',
                },
              ],
              items: [
                new DivText({ text: 'Save Item', font_size: 13, font_weight: 'bold', text_color: '#FFFFFF', text_alignment_horizontal: 'center' }),
              ],
            }),
          ],
        }),
      ],
    }),
  ],
});

// ---------------------------------------------------------------------------
// 5. Root Overlap Card (Main Screen + Modal Overlay)
// ---------------------------------------------------------------------------
export const inventoryCard = divCard({}, {
  log_id: 'styled_inventory_card',
  variables,
  states: [
    {
      state_id: 0,
      div: container({
        orientation: 'overlap', // 🔥 Allows the modal form to float cleanly over the screen
        width: matchParent(),
        height: matchParent(),
        items: [mainInventoryLayer, addItemModalLayer],
      }),
    },
  ],
});

