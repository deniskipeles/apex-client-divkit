import {
  divCard,
  DivContainer,
  DivGallery,
  DivImage,
  DivSolidBackground,
  DivText,
  fixed,
  matchParent,
  weighted,
  wrapContent,
} from '@divkitframework/jsonbuilder'
import {
  type Div,
  type DivAction,
  dbOp,
  bodyText,
  bottomSheet,
  chip,
  cameraViewfinder,
  disclosure,
  displayText,
  divider,
  emptyState,
  expression,
  fab,
  filterChip,
  formModal,
  inlineBanner,
  deleteAction,
  jsonList,
  labelText,
  metricPill,
  panel,
  photoPicker,
  queryAction,
  qrSequenceViewer,
  segmented,
  setExprAction,
  stepper,
  setVarAction,
  setVars,
  stickyFooter,
  stockChip,
  textField,
  titleText,
  toastBlock,
  upsertAction,
  visibilityOf,
} from './blocks.ts'
import { TOKENS } from './tokens.ts'
import { customerVariables, ownerVariables, productFormVariables } from './variables.ts'
import { chart } from '../../core/divkit/chart.ts'

export function buildOwnerPosCard() {
  return divCard(
    {},
    {
      log_id: 'owner_pos',
      variables: ownerVariables(),
      states: [
        {
          state_id: 0,
          div: new DivContainer({
            orientation: 'vertical',
            width: matchParent(),
            height: matchParent(),
            background: [new DivSolidBackground({ color: TOKENS.color.canvas })],
            items: [
              toastBlock({
                visibleVar: 'owner.toast_visible',
                messageVar: 'owner.toast_msg',
                severityVar: 'owner.toast_severity',
                actionLabelVar: 'owner.toast_action',
                onAction: [...setVars('pos_toast_dismiss', { 'owner.toast_visible': false })],
              }),
              new DivGallery({
                orientation: 'vertical',
                width: matchParent(),
                height: weighted(1),
                paddings: { left: 20, right: 20, top: 36, bottom: 20 },
                items: [
                  new DivContainer({
                    orientation: 'horizontal',
                    width: matchParent(),
                    alignment_vertical: 'center',
                    margins: { bottom: 16 },
                    items: [
                      new DivContainer({
                        orientation: 'vertical',
                        width: weighted(1),
                        items: [
                          displayText('Point of Sale'),
                          labelText(
                            "@{owner.cart_count == 0 ? 'Scan a product to start a sale' : toString(owner.cart_count) + (owner.cart_count == 1 ? ' item · $' : ' items · $') + owner.cart_total}",
                          ),
                        ],
                      }),
                      metricPill(
                        "toString(owner.cart_count) + (owner.cart_count == 1 ? ' item' : ' items')",
                      ),
                    ],
                  }),
                  inlineBanner({
                    id: 'pending_qr_banner',
                    visibleIf: 'owner.pending_qr_visible',
                    severity: 'warning',
                    messageExpr: '@{owner.pending_qr_msg}',
                    primaryAction: {
                      label: 'Reopen QR',
                      onTap: [
                        packOrder('reopen_qr_pack', 'owner.pending_qr_order_id'),
                        { log_id: 'reopen_qr_nav', url: 'nav://push?id=owner_qr_sequence' },
                      ],
                    },
                  }),
                  inlineBanner({
                    id: 'resumed_draft_banner',
                    visibleIf: 'owner.draft_resumed_visible',
                    severity: 'warning',
                    messageExpr: '@{owner.draft_resumed_msg}',
                    primaryAction: {
                      label: 'Start new',
                      onTap: [
                        ...setVars('discard_draft', {
                          'owner.cart_id': '',
                          'owner.cart_count': 0,
                          'owner.cart_total': '0.00',
                          'owner.draft_resumed_visible': false,
                        }),
                      ],
                    },
                  }),
                  new DivContainer({
                    width: matchParent(),
                    margins: { top: 8, bottom: 16 },
                    items: [
                      segmented('owner.mode', [
                        { id: 'barcode', label: 'Barcode' },
                        { id: 'qr', label: 'QR' },
                        { id: 'ocr', label: 'OCR' },
                      ]),
                    ],
                  }),
                  new DivContainer({
                    visibility: visibilityOf("@{owner.cart_count == 0 ? 'visible' : 'gone'}"),
                    orientation: 'vertical',
                    width: matchParent(),
                    margins: { top: 12 },
                    paddings: { left: 16, right: 16, top: 16, bottom: 16 },
                    background: [new DivSolidBackground({ color: TOKENS.color.surface })],
                    border: {
                      corner_radius: TOKENS.radius.card,
                      stroke: { color: TOKENS.color.line, width: 1 },
                    },
                    items: [
                      new DivText({
                        text: 'Cart is empty',
                        font_size: 16,
                        line_height: 22,
                        font_weight: 'bold',
                        text_color: TOKENS.color.ink,
                      }),
                      labelText('Scan a barcode or key in a code to start the sale.'),
                      new DivContainer({
                        orientation: 'horizontal',
                        width: matchParent(),
                        margins: { top: 14 },
                        items: [
                          new DivContainer({
                            width: weighted(1),
                            height: fixed(TOKENS.touch.secondary),
                            margins: { right: 8 },
                            border: { corner_radius: TOKENS.radius.button },
                            background: [new DivSolidBackground({ color: TOKENS.color.accent })],
                            content_alignment_horizontal: 'center',
                            content_alignment_vertical: 'center',
                            actions: [
                              {
                                log_id: 'pos_enter_code',
                                url: 'sheet://present?card_id=owner_pos_add_sheet',
                              },
                            ],
                            items: [
                              new DivText({
                                text: 'Enter code',
                                font_size: 14,
                                font_weight: 'bold',
                                text_color: '#FFFFFF',
                              }),
                            ],
                          }),
                          new DivContainer({
                            width: weighted(1),
                            height: fixed(TOKENS.touch.secondary),
                            border: {
                              corner_radius: TOKENS.radius.button,
                              stroke: { color: TOKENS.color.line, width: 1 },
                            },
                            background: [new DivSolidBackground({ color: TOKENS.color.surface })],
                            content_alignment_horizontal: 'center',
                            content_alignment_vertical: 'center',
                            actions: [
                              loadInventory('pos_browse_load'),
                              { log_id: 'pos_browse_catalog', url: 'nav://push?id=owner_inventory' },
                            ],
                            items: [
                              new DivText({
                                text: 'Browse catalog',
                                font_size: 14,
                                font_weight: 'bold',
                                text_color: TOKENS.color.accent,
                              }),
                            ],
                          }),
                        ],
                      }),
                    ],
                  }),
                  fab({
                    icon: 'qr_code_scanner',
                    accessibilityLabel: 'Scan code',
                    // The device scanner is the same capability the web preview falls back to;
                    // opening the sheet only showed a second, redundant entry point.
                    onTap: [{ log_id: 'pos_scan', url: 'tools://scan/scan' }],
                  }),
                  new DivContainer({
                    width: matchParent(),
                    margins: { top: 16 },
                    items: [
                      new DivContainer({
                        orientation: 'horizontal',
                        width: matchParent(),
                        alignment_vertical: 'center',
                        margins: { bottom: 8 },
                        items: [
                          bodyText('Quick add'),
                          new DivContainer({ width: weighted(1), items: [] }),
                          new DivText({
                            width: wrapContent(),
                            text: expression(
                              "toString(owner.inv_count) + (owner.inv_count == 1 ? ' item' : ' items')",
                            ),
                            font_size: 13,
                            line_height: 18,
                            font_weight: 'medium',
                            text_color: TOKENS.color.muted,
                          }),
                        ],
                      }),
                      jsonList(
                        'owner.inv_items',
                        new DivContainer({
                          orientation: 'horizontal',
                          width: matchParent(),
                          paddings: { left: 14, right: 8, top: 10, bottom: 10 },
                          background: [new DivSolidBackground({ color: TOKENS.color.surface })],
                          border: {
                            corner_radius: TOKENS.radius.card,
                            stroke: { color: TOKENS.color.line, width: 1 },
                          },
                          alignment_vertical: 'center',
                          actions: [
                            ensureDraftOrder('quick_add_draft'),
                            appendCartLine(
                              'quick_add_line',
                              '$item.sku',
                              '$item.name',
                              '$item.price',
                            ),
                          ],
                          items: [
                            new DivContainer({
                              orientation: 'vertical',
                              width: weighted(1),
                              items: [
                                bodyText('$item.item_name'),
                                labelText('$item.sku'),
                              ],
                            }),
                            bodyText(expression(PRICE_EXPR)),
                            new DivContainer({
                              height: fixed(48),
                              paddings: { left: 12, right: 12 },
                              content_alignment_vertical: 'center',
                              items: [bodyText('+ Add', TOKENS.color.accent)],
                            }),
                          ],
                        }),
                        8,
                        'No catalog items',
                      ),
                    ],
                  }),
                  new DivContainer({
                    visibility: expression(
                      "@{owner.mode == 'ocr' && owner.ocr_candidates_count > 0 ? 'visible' : 'gone'}",
                    ),
                    width: matchParent(),
                    margins: { top: 12 },
                    paddings: { left: 16, right: 16, top: 16, bottom: 16 },
                    background: [new DivSolidBackground({ color: TOKENS.color.surface })],
                    border: { corner_radius: TOKENS.radius.card },
                    items: [
                      labelText('Tap a match to add'),
                      jsonList(
                        'owner.ocr_candidates',
                        chip('$item.name', [
                          ensureDraftOrder('ocr_pick_draft'),
                          appendCartLine('ocr_pick_line', '$item.sku', '$item.name', '$item.price'),
                        ]),
                        8,
                      ),
                    ],
                  }),
                  new DivContainer({
                    visibility: expression("@{owner.last_scan_visible ? 'visible' : 'gone'}"),
                    orientation: 'horizontal',
                    width: matchParent(),
                    margins: { top: 12 },
                    paddings: { left: 16, right: 16, top: 14, bottom: 14 },
                    background: [new DivSolidBackground({ color: TOKENS.color.surface })],
                    border: { corner_radius: TOKENS.radius.card },
                    alignment_vertical: 'center',
                    items: [
                      new DivText({
                        text: expression('@{owner.last_scan}'),
                        width: weighted(1),
                        font_size: 16,
                        text_color: TOKENS.color.ink,
                      }),
                      new DivContainer({
                        visibility: expression(
                          "@{owner.last_scan_can_undo ? 'visible' : 'gone'}",
                        ),
                        height: fixed(48),
                        paddings: { left: 12, right: 4 },
                        content_alignment_vertical: 'center',
                        actions: [
                          ...setVars('dismiss_scan', {
                            'owner.last_scan_visible': false,
                            'owner.scan_error_visible': false,
                          }),
                        ],
                        items: [
                          new DivText({
                            text: 'Dismiss',
                            font_size: 16,
                            font_weight: 'bold',
                            text_color: TOKENS.color.accent,
                          }),
                        ],
                      }),
                    ],
                  }),
                  inlineBanner({
                    id: 'scan_error_banner',
                    visibleIf: 'owner.scan_error_visible',
                    severity: 'danger',
                    messageExpr: '@{owner.scan_error_msg}',
                    primaryAction: {
                      label: 'Map to product',
                      onTap: [
                        { log_id: 'open_map_picker', url: 'sheet://present?card_id=map_barcode_picker' },
                      ],
                    },
                  }),
                  new DivContainer({
                    visibility: expression("@{owner.cart_count > 0 ? 'visible' : 'gone'}"),
                    width: matchParent(),
                    margins: { top: 16 },
                    items: [
                      jsonList(
                        'owner.cart_lines',
                        new DivContainer({
                          orientation: 'horizontal',
                          width: matchParent(),
                          paddings: { left: 16, right: 12, top: 14, bottom: 14 },
                          background: [new DivSolidBackground({ color: TOKENS.color.surface })],
                          border: { corner_radius: TOKENS.radius.card },
                          alignment_vertical: 'center',
                          items: [
                            new DivContainer({
                              orientation: 'vertical',
                              width: weighted(1),
                              items: [
                                bodyText('$item.name'),
                                new DivText({
                                  text: expression(moneyExpr('item.unit_price')),
                                  font_size: 13,
                                  text_color: TOKENS.color.muted,
                                  font_feature_settings: 'tnum',
                                }),
                              ],
                            }),
                            stepper({
                              valueExpr: '@{toInteger(item.quantity)}',
                              minus: [
                                setCartQty('qty_minus', '$item.id', 'item.quantity * 1 - 1'),
                              ],
                              plus: [setCartQty('qty_plus', '$item.id', 'item.quantity * 1 + 1')],
                            }),
                            new DivText({
                              text: expression("'$' + toString(item.line_total_display)"),
                              font_size: 22,
                              line_height: 28,
                              font_weight: 'bold',
                              text_color: TOKENS.color.ink,
                              font_feature_settings: 'tnum',
                              text_alignment_horizontal: 'end',
                              width: fixed(84),
                              margins: { left: 8 },
                            }),
                            new DivContainer({
                              width: fixed(48),
                              height: fixed(48),
                              content_alignment_horizontal: 'center',
                              content_alignment_vertical: 'center',
                              actions: [removeCartLine('remove_line', '$item.id')],
                              items: [
                                new DivText({
                                  text: '⋯',
                                  font_size: 20,
                                  text_color: TOKENS.color.muted,
                                }),
                              ],
                            }),
                          ],
                        }),
                        12,
                      ),
                    ],
                  }),
                  new DivContainer({
                    orientation: 'vertical',
                    width: matchParent(),
                    height: fixed(96),
                    background: [new DivSolidBackground({ color: TOKENS.color.canvas })],
                    items: [],
                  }),
                ],
                }),

                new DivContainer({
                  visibility: expression("@{owner.cart_count > 0 ? 'visible' : 'gone'}"),
                  width: matchParent(),
                  items: [
                    stickyFooter({
                      summaryExpr: CART_SUMMARY,
                      actionLabel: 'Checkout',
                      enabledIf: 'owner.cart_count > 0',
                      onTap: [
                        { log_id: 'open_checkout', url: 'sheet://present?card_id=owner_checkout_sheet' },
                      ],
                    }),
                  ],
                }),
              ],
            }),
        },
      ],
    },
  )
}

export function buildOwnerCheckoutSheet() {
  return divCard(
    {},
    {
      log_id: 'owner_checkout_sheet',
      variables: ownerVariables(),
      states: [
        {
          state_id: 0,
          div: bottomSheet('owner_checkout_sheet', 'Confirm order', [
            new DivContainer({
              visibility: expression("@{owner.cart_count > 0 ? 'visible' : 'gone'}"),
              width: matchParent(),
              items: [
                jsonList(
              'owner.cart_lines',
              new DivContainer({
                orientation: 'horizontal',
                width: matchParent(),
                paddings: { top: 8, bottom: 8 },
                alignment_vertical: 'center',
                items: [
                  new DivText({
                    text: '$item.item_name',
                    width: weighted(1),
                    font_size: 16,
                    text_color: TOKENS.color.ink,
                  }),
                  new DivText({
                    text: '\u00d7',
                    font_size: 13,
                    text_color: TOKENS.color.muted,
                    margins: { right: 4 },
                  }),
                  new DivText({
                    text: '$item.quantity',
                    font_size: 13,
                    font_feature_settings: 'tnum',
                    text_color: TOKENS.color.muted,
                    width: fixed(28),
                    margins: { right: 12 },
                  }),
                  titleText(expression("@{'$' + toString(item.line_total_display)}"), TOKENS.color.ink, true),
                ],
              }),
              8,
                ),
              ],
            }),
            divider(),
            new DivContainer({
              orientation: 'horizontal',
              width: matchParent(),
              margins: { bottom: 24 },
              alignment_vertical: 'center',
              items: [
                new DivText({
                  text: 'Total',
                  width: weighted(1),
                  font_size: 22,
                  font_weight: 'bold',
                  text_color: TOKENS.color.ink,
                }),
                titleText(expression("@{'$' + owner.cart_total}"), TOKENS.color.ink, true),
              ],
            }),
            new DivContainer({
              orientation: 'horizontal',
              width: matchParent(),
              alignment_vertical: 'center',
              items: [
                new DivContainer({
                  height: fixed(48),
                  paddings: { left: 16, right: 20 },
                  content_alignment_vertical: 'center',
                  actions: [{ log_id: 'cancel_checkout', url: 'sheet://dismiss' }],
                  items: [bodyText('Cancel', TOKENS.color.muted)],
                }),
                new DivContainer({
                  width: weighted(1),
                  height: fixed(56),
                  border: { corner_radius: TOKENS.radius.button },
                  background: [new DivSolidBackground({ color: TOKENS.color.accent })],
                  content_alignment_horizontal: 'center',
                  content_alignment_vertical: 'center',
                  actions: [
                    commitOrder('checkout_commit'),
                    packOrder('checkout_pack'),
                    setVarAction('checkout_qr_index', 'owner.qr_index', 1),
                    setExprAction('checkout_qr_label', 'owner.qr_order_label', "'Order #' + owner.qr_order_id"),
                    ...setVars('checkout_clear_cart', {
                      'owner.cart_id': '',
                      'owner.cart_count': 0,
                      'owner.cart_total': '0.00',
                    }),
                    { log_id: 'checkout_dismiss', url: 'sheet://dismiss' },
                    { log_id: 'open_qr_sequence', url: 'nav://push?id=owner_qr_sequence' },
                  ],
                  items: [
                    new DivText({
                      text: 'Generate QR',
                      font_size: 16,
                      font_weight: 'bold',
                      text_color: TOKENS.color.surface,
                      text_alignment_horizontal: 'center',
                    }),
                  ],
                }),
              ],
            }),
          ]),
        },
      ],
    },
  )
}

/** Renders the visible chunk as a real QR through the terminal's code generator. */
const showChunkQrAction = (logId: string): DivAction =>
  ({
    log_id: logId,
    url: 'tools://code-generate/generate',
    payload: {
      operation: 'generate',
      options: {
        content: expression('getArrayString(owner.qr_chunks, owner.qr_index - 1)'),
        format: 'qr',
        width: '512',
        height: '512',
        margin: '2',
        ec_level: 'M',
      },
      output: {
        uri: 'user.code_image_uri',
        status: 'user.code_status',
        content: 'user.code_content',
      },
    },
  }) as DivAction

export function buildOwnerQrSequenceCard() {
  return divCard(
    {},
    {
      log_id: 'owner_qr_sequence',
      variables: ownerVariables(),
      states: [
        {
          state_id: 0,
          div: new DivContainer({
            orientation: 'vertical',
            width: matchParent(),
            height: matchParent(),
            background: [new DivSolidBackground({ color: TOKENS.color.canvas })],
            items: [
              toastBlock({
                visibleVar: 'owner.toast_visible',
                messageVar: 'owner.toast_msg',
                severityVar: 'owner.toast_severity',
                actionLabelVar: 'owner.toast_action',
                onAction: setVars('qr_toast_dismiss', { 'owner.toast_visible': false }),
              }),
              new DivContainer({
                orientation: 'vertical',
                width: matchParent(),
                height: weighted(1),
                items: [
                  new DivGallery({
                    orientation: 'vertical',
                    width: matchParent(),
                    height: matchParent(),
                    paddings: { left: 20, right: 20, top: 36, bottom: 96 },
                    items: [
                      new DivContainer({
                        orientation: 'horizontal',
                        width: matchParent(),
                        alignment_vertical: 'center',
                        items: [
                          new DivContainer({
                            orientation: 'vertical',
                            width: weighted(1),
                            items: [
                              displayText('QR handoff'),
                              labelText(
                                "@{owner.qr_order_label == '' ? 'One code per chunk' : owner.qr_order_label}",
                              ),
                            ],
                          }),
                          new DivContainer({
                            visibility: visibilityOf("@{owner.qr_total > 0 ? 'visible' : 'gone'}"),
                            items: [metricPill("owner.qr_index + ' / ' + owner.qr_total")],
                          }),
                        ],
                      }),
                      new DivContainer({
                        visibility: visibilityOf("@{owner.qr_total == 0 ? 'visible' : 'gone'}"),
                        width: matchParent(),
                        items: [
                          emptyState({
                            title: 'No handoff QR yet',
                            messageExpr:
                              "'Charge an order in Point of Sale and its QR appears here. The customer terminal scans each chunk in turn.'",
                            actionLabel: 'Go to Point of Sale',
                            actions: [
                              setVarAction('qr_empty_to_pos', 'owner.tab', 'pos'),
                              { log_id: 'qr_empty_to_pos_nav', url: 'nav://replace?id=owner_pos' },
                            ],
                          }),
                        ],
                      }),
                      new DivContainer({
                        visibility: visibilityOf("@{owner.qr_total > 0 ? 'visible' : 'gone'}"),
                        orientation: 'vertical',
                        width: matchParent(),
                        margins: { top: 16 },
                        items: [
                          panel([
                            labelText('@{owner.qr_progress_label}', TOKENS.color.ink),
                            new DivContainer({
                              orientation: 'vertical',
                              width: matchParent(),
                              height: fixed(280),
                              margins: { top: 12 },
                              border: { corner_radius: TOKENS.radius.card },
                              background: [new DivSolidBackground({ color: TOKENS.color.surface })],
                              content_alignment_horizontal: 'center',
                              content_alignment_vertical: 'center',
                              items: [
                                new DivImage({
                                  image_url: expression('@{user.code_image_uri}'),
                                  visibility: visibilityOf(
                                    "@{user.code_image_uri != '' ? 'visible' : 'gone'}",
                                  ),
                                  width: fixed(248),
                                  height: fixed(248),
                                }),
                                new DivContainer({
                                  visibility: visibilityOf(
                                    "@{user.code_image_uri == '' ? 'visible' : 'gone'}",
                                  ),
                                  orientation: 'vertical',
                                  width: fixed(248),
                                  content_alignment_horizontal: 'center',
                                  items: [
                                    new DivText({
                                      text: 'QR not rendered yet',
                                      font_size: 16,
                                      font_weight: 'bold',
                                      text_color: TOKENS.color.ink,
                                      text_alignment_horizontal: 'center',
                                    }),
                                    labelText(
                                      'Tap “Show this chunk” to encode the code below',
                                      TOKENS.color.muted,
                                    ),
                                  ],
                                }),
                              ],
                            }),
                            new DivContainer({
                              width: matchParent(),
                              margins: { top: 12 },
                              items: [
                                qrSequenceViewer({
                                  chunksVar: 'owner.qr_chunks',
                                  indexVar: 'owner.qr_index',
                                  countVar: 'owner.qr_total',
                                  autoMs: 0,
                                  prev: [
                                    setExprAction(
                                      'qr_prev',
                                      'owner.qr_index',
                                      'max(1, owner.qr_index - 1)',
                                    ),
                                    showChunkQrAction('qr_prev_encode'),
                                  ],
                                  next: [
                                    setExprAction(
                                      'qr_next',
                                      'owner.qr_index',
                                      'min(owner.qr_total, owner.qr_index + 1)',
                                    ),
                                    showChunkQrAction('qr_next_encode'),
                                  ],
                                }),
                              ],
                            }),
                            new DivContainer({
                              width: matchParent(),
                              height: fixed(TOKENS.touch.primary),
                              margins: { top: 12 },
                              border: { corner_radius: TOKENS.radius.button },
                              background: [new DivSolidBackground({ color: TOKENS.color.accent })],
                              content_alignment_horizontal: 'center',
                              content_alignment_vertical: 'center',
                              actions: [showChunkQrAction('qr_show_chunk')],
                              items: [
                                new DivText({
                                  text: 'Show this chunk',
                                  font_size: 16,
                                  font_weight: 'bold',
                                  text_color: TOKENS.color.surface,
                                  text_alignment_horizontal: 'center',
                                }),
                              ],
                            }),
                          ]),
                          new DivContainer({
                            orientation: 'horizontal',
                            width: matchParent(),
                            margins: { top: 12 },
                            items: [
                              new DivContainer({
                                width: weighted(1),
                                height: fixed(48),
                                content_alignment_vertical: 'center',
                                actions: [{ log_id: 'qr_done', url: 'nav://replace?id=owner_pos' }],
                                items: [bodyText('Back to Point of Sale', TOKENS.color.accent)],
                              }),
                              new DivContainer({
                                height: fixed(48),
                                content_alignment_vertical: 'center',
                                actions: [showChunkQrAction('qr_show_chunk_alt')],
                                items: [bodyText('Re-encode', TOKENS.color.muted)],
                              }),
                            ],
                          }),
                          disclosure('Advanced', [
                            new DivText({
                              text: expression(
                                "@{'Chunk ' + toString(owner.qr_index) + ' · ' + getArrayString(owner.qr_chunks, owner.qr_index - 1)}",
                              ),
                              font_size: 12,
                              line_height: 16,
                              font_family: 'monospace',
                              text_color: TOKENS.color.muted,
                              margins: { top: 8 },
                            }),
                          ]),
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
    },
  )
}

/**
 * Cart actions compose the general engine ops: the order row carries the roll-ups and the
 * projected child list (see the `orders` collection's `aggregates` + `canonical` blocks), so
 * every write publishes the whole cart state and the card never recomputes a total itself.
 */
const CART_SUMMARY =
  "@{owner.cart_count} @{owner.cart_count == 1 ? 'item' : 'items'} · $@{owner.cart_total}"

const CART_OUTPUT = {
  lines_json: 'owner.cart_lines',
  item_count: 'owner.cart_count',
  total_display: 'owner.cart_total',
  status: 'owner.cart_status',
}

const ensureDraftOrder = (logId: string): DivAction =>
  dbOp(logId, 'db.upsert', {
    collection: 'orders',
    id: '@{owner.cart_id}',
    data: {
      status: 'draft',
      shop_name: '@{owner.shop_name}',
      shop_terminal: '@{owner.shop_terminal}',
    },
    output: { id: 'owner.cart_id', status: 'owner.cart_status' },
  })

const appendCartLine = (logId: string, sku: string, name: string, price: string): DivAction =>
  dbOp(logId, 'db.append_child', {
    collection: 'order_lines',
    parent_id: '@{owner.cart_id}',
    data: {
      sku: expression(sku),
      item_name: expression(name),
      unit_price: expression(price),
      quantity: 1,
    },
    output: CART_OUTPUT,
  })

const setCartQty = (logId: string, lineId: string, qtyExpr: string): DivAction =>
  dbOp(logId, 'db.set_child_qty', {
    collection: 'order_lines',
    id: expression(lineId),
    quantity: expression(qtyExpr),
    output: CART_OUTPUT,
  })

const removeCartLine = (logId: string, lineId: string): DivAction =>
  dbOp(logId, 'db.remove_child', {
    collection: 'order_lines',
    id: expression(lineId),
    output: CART_OUTPUT,
  })

/** Resolves a scanned or typed code against the collection's declared lookup rule. */
const findProduct = (logId: string, codeExpr: string): DivAction =>
  queryAction(logId, 'inventory', {
    filter: {
      $or: [{ barcode: expression(codeExpr) }, { sku: expression(codeExpr) }],
    },
    limit: 5,
    listVar: 'owner.scan_matches',
    countVar: 'owner.scan_count',
  })

const commitOrder = (logId: string): DivAction =>
  dbOp(logId, 'db.commit', { collection: 'orders', id: '@{owner.cart_id}', output: CART_OUTPUT })

/** Packs the committed order; the schema decides payload fields, chunks and where they persist. */
const packOrder = (logId: string, idExpr = 'owner.cart_id'): DivAction =>
  dbOp(logId, 'doc.pack', {
    collection: 'orders',
    id: expression(idExpr),
    chunk_bytes: 500,
    output: {
      id: 'owner.qr_order_id',
      chunk_count: 'owner.qr_total',
      checksum: 'owner.qr_checksum',
      payload_json: 'owner.qr_payload',
      chunks_json: 'owner.qr_chunks',
    },
  })

/** `round`/`formatNumber` do not exist in DivKit 33, so cents are decided with `%` and `toString`. */
const moneyExpr = (field: string) =>
  `'$' + toString(${field}) + (${field} % 1 == 0 ? '.00' : (${field} * 10) % 1 == 0 ? '0' : '')`

const PRICE_EXPR = moneyExpr('item.price')

export function buildOwnerInventoryCard() {
  return divCard(
    {},
    {
      log_id: 'owner_inventory',
      variables: [...ownerVariables(), ...productFormVariables()],
      states: [
        {
          state_id: 0,
          div: new DivContainer({
            orientation: 'vertical',
            width: matchParent(),
            height: matchParent(),
            background: [new DivSolidBackground({ color: TOKENS.color.canvas })],
            items: [
              toastBlock({
                visibleVar: 'owner.toast_visible',
                messageVar: 'owner.toast_msg',
                severityVar: 'owner.toast_severity',
                actionLabelVar: 'owner.toast_action',
                onAction: setVars('inv_toast_dismiss', { 'owner.toast_visible': false }),
              }),
              new DivContainer({
                orientation: 'vertical',
                width: matchParent(),
                height: weighted(1),
                items: [
                  new DivGallery({
                    orientation: 'vertical',
                    width: matchParent(),
                    height: matchParent(),
                    paddings: { left: 20, right: 20, top: 36, bottom: 96 },
                    items: [
                      new DivContainer({
                        orientation: 'horizontal',
                        width: matchParent(),
                        alignment_vertical: 'center',
                        items: [
                          new DivContainer({
                            orientation: 'vertical',
                            width: weighted(1),
                            items: [
                              displayText('Inventory'),
                              labelText('Tap to edit · filter to narrow'),
                            ],
                          }),
                          metricPill(
                            "toString(owner.inv_count) + (owner.inv_count == 1 ? ' product' : ' products')",
                          ),
                          new DivContainer({
                            width: wrapContent(),
                            height: fixed(48),
                            margins: { left: 4 },
                            paddings: { left: 8, right: 8 },
                            content_alignment_vertical: 'center',
                            actions: [
                              { log_id: 'inv_to_pos', url: 'nav://replace?id=owner_pos' },
                            ],
                            items: [bodyText('POS', TOKENS.color.accent)],
                          }),
                        ],
                      }),
                      new DivContainer({
                        width: matchParent(),
                        margins: { top: 16, bottom: 12 },
                        items: [
                          textField({
                            id: 'inv_search',
                            label: '',
                            kind: 'text',
                            valueVar: 'owner.inv_query',
                            hint: 'Search products',
                            onBlurOp: [loadInventory('search_inv')],
                            trailingAction: {
                              label: 'Search',
                              onTap: [loadInventory('search_inv')],
                            },
                          }),
                        ],
                      }),
                      new DivGallery({
                        orientation: 'horizontal',
                        width: matchParent(),
                        height: fixed(56),
                        item_spacing: 8,
                        margins: { bottom: 16 },
                        items: [
                          filterChip({
                            label: 'All',
                            value: 'All',
                            selectedVar: 'owner.inv_category',
                            actions: [
                              setVarAction('inv_chip_all', 'owner.inv_category', 'All'),
                              loadInventory('inv_chip_all_load'),
                            ],
                          }),
                          filterChip({
                            label: 'Low stock',
                            value: 'Low stock',
                            selectedVar: 'owner.inv_category',
                            actions: [
                              setVarAction('inv_chip_low', 'owner.inv_category', 'Low stock'),
                              loadInventory('inv_chip_low_load', { $lte: 5 }),
                            ],
                          }),
                          filterChip({
                            label: 'Out of stock',
                            value: 'Out of stock',
                            selectedVar: 'owner.inv_category',
                            actions: [
                              setVarAction('inv_chip_out', 'owner.inv_category', 'Out of stock'),
                              loadInventory('inv_chip_out_load', { $lte: 0 }),
                            ],
                          }),
                          new DivContainer({
                            width: weighted(1),
                            items: [],
                          }),
                          new DivContainer({
                            width: wrapContent(),
                            height: fixed(48),
                            paddings: { left: 14, right: 14 },
                            border: { corner_radius: TOKENS.radius.pill },
                            background: [new DivSolidBackground({ color: TOKENS.color.accent })],
                            content_alignment_horizontal: 'center',
                            content_alignment_vertical: 'center',
                            actions: openProductForm('list_add_prod'),
                            items: [
                              new DivText({
                                text: '+ Add',
                                font_size: 13,
                                font_weight: 'bold',
                                text_color: TOKENS.color.surface,
                              }),
                            ],
                          }),
                        ],
                      }),
                      new DivContainer({
                        visibility: visibilityOf(
                          "@{owner.inv_count == 0 && owner.inv_query == '' && owner.inv_category == 'All' ? 'visible' : 'gone'}",
                        ),
                        width: matchParent(),
                        items: [
                          emptyState({
                            title: 'No products yet',
                            messageExpr:
                              "'Add the first product and its barcode becomes scannable at the till.'",
                            actionLabel: 'Add product',
                            actions: openProductForm('empty_add_prod'),
                          }),
                        ],
                      }),
                      new DivContainer({
                        visibility: visibilityOf(
                          "@{owner.inv_count == 0 && (owner.inv_query != '' || owner.inv_category != 'All') ? 'visible' : 'gone'}",
                        ),
                        width: matchParent(),
                        items: [
                          emptyState({
                            title: 'No matches',
                            messageExpr:
                              "owner.inv_query == '' ? 'Nothing in this filter. Pick another one, or add a product.' : 'Nothing matches “' + owner.inv_query + '”.'",
                            actionLabel: 'Show all products',
                            actions: [
                              setVarAction('inv_clear_query', 'owner.inv_query', ''),
                              setVarAction('inv_clear_chip', 'owner.inv_category', 'All'),
                              loadInventory('inv_clear_load'),
                            ],
                          }),
                        ],
                      }),
                      jsonList(
                        'owner.inv_items',
                        new DivContainer({
                          orientation: 'horizontal',
                          width: matchParent(),
                          height: fixed(84),
                          paddings: { left: 12, right: 14, top: 12, bottom: 12 },
                          background: [new DivSolidBackground({ color: TOKENS.color.surface })],
                          border: {
                            corner_radius: TOKENS.radius.card,
                            stroke: { color: TOKENS.color.line, width: 1 },
                          },
                          alignment_vertical: 'center',
                          actions: openProductForm('edit_prod', true),
                          items: [
                            new DivContainer({
                              width: fixed(48),
                              height: fixed(48),
                              border: { corner_radius: TOKENS.radius.photo },
                              background: [
                                new DivSolidBackground({ color: TOKENS.color.accentTint }),
                              ],
                              content_alignment_horizontal: 'center',
                              content_alignment_vertical: 'center',
                              items: [
                                new DivImage({
                                  image_url: expression('@{item.photo_url}'),
                                  visibility: visibilityOf(
                                    "@{item.photo_url != '' ? 'visible' : 'gone'}",
                                  ),
                                  width: fixed(48),
                                  height: fixed(48),
                                  border: { corner_radius: TOKENS.radius.photo },
                                  placeholder_color: TOKENS.color.line,
                                }),
                                new DivText({
                                  text: expression('@{substring(item.name, 0, 1)}'),
                                  visibility: visibilityOf(
                                    "@{item.photo_url == '' ? 'visible' : 'gone'}",
                                  ),
                                  font_size: 20,
                                  font_weight: 'bold',
                                  text_color: TOKENS.color.accent,
                                }),
                              ],
                            }),
                            new DivContainer({
                              orientation: 'vertical',
                              width: weighted(1),
                              margins: { left: 12 },
                              items: [
                                bodyText('$item.name'),
                                new DivText({
                                  text: expression(
                                    "@{item.sku + (item.code == '' ? '' : '  ·  ' + item.code)}",
                                  ),
                                  font_size: 13,
                                  line_height: 18,
                                  text_color: TOKENS.color.muted,
                                  font_feature_settings: 'tnum',
                                  max_lines: 1,
                                }),
                              ],
                            }),
                            new DivContainer({
                              width: wrapContent(),
                              orientation: 'vertical',
                              alignment_horizontal: 'end',
                              items: [
                                new DivText({
                                  width: wrapContent(),
                                  text: expression(PRICE_EXPR),
                                  font_size: 20,
                                  line_height: 26,
                                  font_weight: 'bold',
                                  text_color: TOKENS.color.ink,
                                  font_feature_settings: 'tnum',
                                }),
                                stockChip('item.stock'),
                              ],
                            }),
                          ],
                        }),
                        10,
                        '',
                      ),
                    ],
                  }),
                ],
              }),
            ],
          }),
        },
      ],
    },
  )
}

export function buildProductModalCard() {
  return divCard(
    {},
    {
      log_id: 'product_modal',
      variables: productFormVariables(),
      states: [
        {
          state_id: 0,
          div: formModal({
            id: 'product_form_modal',
            titleExpr: "@{product.is_edit ? 'Edit product' : 'New product'}",
            dirtyVar: 'product.dirty',
            validVar: 'product.valid',
            onCancel: [{ log_id: 'cancel_product_form', url: 'nav://pop' }],
            onSave: [
              upsertAction(
                'save_product_form',
                'inventory',
                {
                  name: '@{product.name}',
                  sku: '@{product.sku}',
                  price: '@{product.price}',
                  code: '@{product.code}',
                  barcode: '@{product.code}',
                  description: '@{product.description}',
                  photo_url: '@{product.photo_url}',
                  stock: '@{product.stock == \'\' ? 0 : product.stock}',
                },
                { id: '@{product.id}', output: { errors_json: 'product.errors_json' } },
              ),
              loadInventory('reload_after_save'),
              { log_id: 'close_product_form', url: 'nav://pop' },
            ],
            children: [
              new DivContainer({
                orientation: 'vertical',
                width: matchParent(),
                paddings: { left: 20, right: 20, top: 16, bottom: 24 },
                items: [
                  new DivContainer({ margins: { bottom: 16 }, items: [photoPicker('product.photo_url')] }),
                  textField({
                    id: 'field_name',
                    label: 'Name',
                    kind: 'text',
                    valueVar: 'product.name',
                    hint: 'Latte',
                    maxLength: 60,
                    errorExpr: 'product.errors.name',
                  }),
                  textField({
                    id: 'field_price',
                    label: 'Price',
                    kind: 'numeric',
                    prefix: '$',
                    valueVar: 'product.price',
                    hint: '0.00',
                    errorExpr: 'product.errors.price',
                  }),
                  textField({
                    id: 'field_stock',
                    label: 'Stock on hand',
                    kind: 'numeric',
                    valueVar: 'product.stock',
                    hint: '0',
                    errorExpr: 'product.errors.stock',
                  }),
                  textField({
                    id: 'field_code',
                    label: 'Code',
                    kind: 'code',
                    valueVar: 'product.code',
                    hint: 'Barcode or QR value',
                    helper: 'Scan the barcode or type it in',
                    scannedChipVar: 'product.code_scanned',
                    errorExpr: 'product.errors.code',
                    onScanTap: [
                      { log_id: 'open_code_scan_sheet', url: 'sheet://present?card_id=owner_scan_sheet' },
                    ],

                  }),
                  inlineBanner({
                    id: 'save_error_banner',
                    visibleIf: "product.errors_json != ''",
                    severity: 'danger',
                    messageExpr: '@{product.errors_json}',
                    secondaryAction: {
                      label: 'Dismiss',
                      onTap: [setVarAction('dismiss_save_error', 'product.errors_json', '')],
                    },
                  }),
                  textField({
                    id: 'field_sku',
                    label: 'SKU',
                    kind: 'text',
                    valueVar: 'product.sku',
                    hint: 'LAT-01',
                    errorExpr: 'product.errors.sku',
                  }),
                  textField({
                    id: 'field_desc',
                    label: 'Description',
                    kind: 'multiline',
                    valueVar: 'product.description',
                    hint: 'Optional notes',
                    helper: 'Up to 240 characters',
                    maxLength: 240,
                  }),
                  new DivContainer({
                    visibility: expression("@{product.is_edit ? 'visible' : 'gone'}"),
                    width: matchParent(),
                    height: fixed(48),
                    margins: { top: 8 },
                    content_alignment_horizontal: 'center',
                    content_alignment_vertical: 'center',
                    actions: [
                      { log_id: 'confirm_delete_prod', url: 'nav://push?id=confirm_delete_product' },
                    ],
                    items: [
                      new DivText({
                        text: 'Delete product',
                        font_size: 16,
                        text_color: TOKENS.color.muted,
                      }),
                    ],
                  }),
                ],
              }),
            ],
          }),
        },
      ],
    },
  )
}

export function buildScanSheetCard() {
  return divCard(
    {},
    {
      log_id: 'owner_scan_sheet',
      variables: productFormVariables(),
      states: [
        {
          state_id: 0,
          div: bottomSheet(
            'owner_scan_sheet',
            'Scan code',
            [
              cameraViewfinder({
                id: 'sheet_viewfinder',
                cutWindowShape: 'rect',
                hintExpr: 'Center the barcode',
                unavailableCopy: 'Camera unavailable on this device — enter the code manually',
                onScanOp: 'lookup.resolve',
              onScanArgs: {
                collection: 'inventory',
                value: '$scan.raw',
                output: { sku: 'product.sku', name: 'product.name', price: 'product.price' },
              },
            }),
              new DivContainer({
                margins: { top: 20 },
                width: matchParent(),
                items: [
                  textField({
                    id: 'sheet_manual_code',
                    label: 'Manual entry',
                    kind: 'text',
                    valueVar: 'product.scan_pending_code',
                    hint: 'Enter barcode or SKU',
                    trailingAction: {
                      label: 'Use',
                      onTap: [
                        ...setVars('use_scanned_code', {
                          'product.code': '@{product.scan_pending_code}',
                          'product.code_scanned': true,
                        }),
                        { log_id: 'pop_scan_sheet', url: 'nav://pop' },
                      ],
                    },
                  }),
                ],
              }),
            ],
            0.9,
          ),
        },
      ],
    },
  )
}

/**
 * POS "Add item" sheet: resolve a typed or scanned code against the inventory lookup rule, show
 * what was found, then append it to the open order. Both the resolve and the append are general
 * engine operations - the card names the collection and the fields it wants back.
 */
export function buildOwnerPosAddSheet() {
  return divCard(
    {},
    {
      log_id: 'owner_pos_add_sheet',
      variables: ownerVariables(),
      states: [
        {
          state_id: 0,
          div: bottomSheet('owner_pos_add_sheet', 'Add item', [
            cameraViewfinder({
              id: 'add_sheet_viewfinder',
              cutWindowShape: 'rect',
              hintExpr: 'Center the barcode',
              unavailableCopy: 'Camera unavailable on this device — type the code below',
              onScanOp: 'lookup.resolve',
              onScanArgs: { collection: 'inventory', value: '$scan.raw' },
            }),
            new DivContainer({
              margins: { top: 20 },
              width: matchParent(),
              items: [
                textField({
                  id: 'add_sheet_code',
                  label: 'Barcode or SKU',
                  kind: 'text',
                  valueVar: 'owner.scan_code',
                  hint: '0123456789012',
                  onBlurOp: [findProduct('add_sheet_find_blur', 'owner.scan_code')],
                  trailingAction: {
                    label: 'Find',
                    onTap: [findProduct('add_sheet_find', 'owner.scan_code')],
                  },
                }),
              ],
            }),
            new DivContainer({
              visibility: visibilityOf("@{owner.scan_count > 0 ? 'visible' : 'gone'}"),
              width: matchParent(),
              margins: { top: 16 },
              items: [
                labelText('Tap a match to add it'),
                jsonList(
                  'owner.scan_matches',
                  new DivContainer({
                    orientation: 'horizontal',
                    width: matchParent(),
                    paddings: { left: 16, right: 16, top: 14, bottom: 14 },
                    background: [new DivSolidBackground({ color: TOKENS.color.surface })],
                    border: { corner_radius: TOKENS.radius.card },
                    alignment_vertical: 'center',
                    actions: [
                      ensureDraftOrder('add_sheet_draft'),
                      appendCartLine('add_sheet_line', '$item.sku', '$item.name', '$item.price'),
                      setExprAction(
                        'add_sheet_toast_msg',
                        'owner.toast_msg',
                        "'Added ' + $item.name",
                      ),
                      ...setVars('add_sheet_after_add', {
                        'owner.toast_visible': true,
                        'owner.toast_severity': 'success',
                        'owner.toast_action': 'Dismiss',
                        'owner.scan_code': '',
                      }),
                      { log_id: 'add_sheet_close', url: 'nav://pop' },
                    ],
                    items: [
                      new DivContainer({
                        orientation: 'vertical',
                        width: weighted(1),
                        items: [
                          bodyText('$item.name'),
                          labelText(expression(`${PRICE_EXPR} + ' \u00b7 ' + item.stock + ' in stock'`)),
                        ],
                      }),
                      new DivText({
                        text: 'Add',
                        font_size: 14,
                        font_weight: 'bold',
                        text_color: TOKENS.color.accent,
                      }),
                    ],
                  }),
                  8,
                ),
              ],
            }),
            new DivContainer({
              visibility: visibilityOf(
                "@{owner.scan_count == 0 && owner.scan_code != '' ? 'visible' : 'gone'}",
              ),
              width: matchParent(),
              margins: { top: 12 },
              items: [
                inlineBanner({
                  id: 'add_sheet_miss',
                  visibleIf: "owner.scan_count == 0 && owner.scan_code != ''",
                  severity: 'warning',
                  messageExpr:
                    "@{'No product matches ' + owner.scan_code + '. Map the code to a product first.'}",
                  primaryAction: {
                    label: 'Map to product',
                    onTap: [
                      { log_id: 'add_sheet_open_map', url: 'nav://push?id=map_barcode_picker' },
                    ],
                  },
                }),
              ],
            }),
          ]),
        },
      ],
    },
  )
}

// ---------------------------------------------------------------------------
// Customer handoff. The owner packs a committed order (`doc.pack`); this surface
// only ever calls engine operations: `doc.append` per chunk, `doc.unpack` to
// decode the transfer, `db.insert` to keep the receipt, and `db.query` /
// `db.query_one` to read it back.
// ---------------------------------------------------------------------------

const loadCustHistory = (logId = 'load_cust_history'): DivAction =>
  queryAction(logId, 'cust_history', {
    limit: 50,
    listVar: 'cust.history',
    countVar: 'cust.history_count',
  })

const loadCustCatalog = (logId = 'load_cust_catalog'): DivAction =>
  queryAction(logId, 'inventory', {
    orderBy: 'name',
    limit: 20,
    listVar: 'cust.catalog_preview',
    countVar: 'cust.catalog_count',
  })

const searchCustCatalog = (logId = 'search_cust_catalog'): DivAction =>
  queryAction(logId, 'inventory', {
    filter: { name: { $contains: '@{cust.search_query}' } },
    orderBy: 'name',
    limit: 20,
    listVar: 'cust.catalog_preview',
    countVar: 'cust.catalog_count',
  })

/** `chunks_json` is both the accumulated set and the target it is written back to. */
const appendChunk = (logId = 'cust_append_chunk'): DivAction =>
  dbOp(logId, 'doc.append', {
    chunks_json: '@{cust.scan_chunks_json}',
    chunk: '@{cust.scan_input}',
    output: {
      reason: 'cust.scan_reason',
      chunks_json: 'cust.scan_chunks_json',
      chunk_count: 'cust.scan_count',
    },
    error_variable: 'cust.scan_reason',
  })

/** The payload fields land as scalars, so the receipt is built without host parsing. */
const unpackChunks = (logId = 'cust_verify_chunks'): DivAction =>
  dbOp(logId, 'doc.unpack', {
    chunks_json: '@{cust.scan_chunks_json}',
    output: {
      reason: 'cust.received_reason',
      payload_json: 'cust.received_payload',
      id: 'cust.received_order_id',
      shop_name: 'cust.received_shop',
      shop_terminal: 'cust.received_terminal',
      total: 'cust.received_total',
      item_count: 'cust.received_items',
    },
    error_variable: 'cust.received_reason',
  })

const saveCustOrder = (logId = 'cust_save_order'): DivAction =>
  dbOp(logId, 'db.insert', {
    collection: 'cust_history',
    data: {
      shop_terminal: '@{cust.received_terminal}',
      shop_name: '@{cust.received_shop}',
      order_id: '@{cust.received_order_id}',
      payload_json: '@{cust.received_payload}',
      item_count: '@{cust.received_items}',
      total: '@{cust.received_total}',
      received_at: "@{format_date(now(), 'yyyy-MM-dd HH:mm')}",
    },
    output: { id: 'cust.saved_id' },
    error_variable: 'cust.save_reason',
  })

const resetScan = (logId = 'cust_reset_scan'): DivAction[] =>
  setVars(logId, {
    'cust.scan_input': '',
    'cust.scan_chunks_json': '[]',
    'cust.scan_count': 0,
    'cust.scan_status': 'No chunks yet',
    'cust.scan_reason': '',
    'cust.received_reason': '',
    'cust.received_payload': '',
    'cust.received_order_id': '',
    'cust.received_shop': '',
    'cust.received_terminal': '',
    'cust.received_total': 0,
    'cust.received_items': 0,
    'cust.saved_id': '',
    'cust.save_reason': '',
  })

export function buildCustomerShopCard() {
  return divCard(
    {},
    {
      log_id: 'customer_shop',
      variables: customerVariables(),
      states: [
        {
          state_id: 0,
          div: new DivContainer({
            orientation: 'vertical',
            width: matchParent(),
            height: matchParent(),
            background: [new DivSolidBackground({ color: TOKENS.color.canvas })],
            items: [
              new DivContainer({
                width: matchParent(),
                height: weighted(1),
                items: [
                  new DivGallery({
                    orientation: 'vertical',
                    width: matchParent(),
                    height: matchParent(),
                    paddings: { left: 20, right: 20, top: 36, bottom: 88 },
                    items: [
                      displayText('@{cust.shop_name}'),
                      labelText('@{cust.shop_terminal}'),
                      new DivContainer({
                        width: matchParent(),
                        margins: { top: 24 },
                        items: [
                          panel([
                            new DivContainer({
                              orientation: 'horizontal',
                              width: matchParent(),
                              alignment_vertical: 'center',
                              items: [
                                new DivContainer({
                                  orientation: 'vertical',
                                  width: weighted(1),
                                  items: [
                                    titleText(
                                      "@{cust.history_count == 0 ? 'No orders yet' : toString(cust.history_count) + (cust.history_count == 1 ? ' order received' : ' orders received')}",
                                    ),
                                    labelText('Scan the owner screen to receive one'),
                                  ],
                                }),
                                chip('History', [
                                  { log_id: 'shop_open_history', url: 'nav://push?id=history' },
                                ]),
                              ],
                            }),
                          ]),
                        ],
                      }),
                      new DivContainer({
                        width: matchParent(),
                        margins: { top: 16, bottom: 12 },
                        items: [
                          textField({
                            id: 'cust_search',
                            label: '',
                            kind: 'text',
                            valueVar: 'cust.search_query',
                            hint: 'Search the catalog',
                            onBlurOp: [searchCustCatalog('shop_search')],
                            trailingAction: {
                              label: 'Search',
                              onTap: [searchCustCatalog('shop_search_tap')],
                            },
                          }),
                        ],
                      }),
                      new DivContainer({
                        orientation: 'horizontal',
                        width: matchParent(),
                        margins: { top: 8 },
                        alignment_vertical: 'center',
                        items: [
                          bodyText('Catalog'),
                          new DivContainer({ width: weighted(1), items: [] }),
                          chip('Refresh', [loadCustCatalog('shop_refresh')]),
                        ],
                      }),
                      new DivContainer({
                        visibility: visibilityOf("@{cust.catalog_count == 0 ? 'visible' : 'gone'}"),
                        width: matchParent(),
                        paddings: { top: 24, bottom: 24 },
                        items: [
                          new DivText({
                            text: 'The shop catalog is empty.',
                            font_size: 16,
                            text_color: TOKENS.color.muted,
                          }),
                        ],
                      }),
                      jsonList(
                        'cust.catalog_preview',
                        new DivContainer({
                          orientation: 'horizontal',
                          width: matchParent(),
                          paddings: { left: 14, right: 14, top: 12, bottom: 12 },
                          background: [new DivSolidBackground({ color: TOKENS.color.surface })],
                          border: {
                            corner_radius: TOKENS.radius.card,
                            stroke: { color: TOKENS.color.line, width: 1 },
                          },
                          alignment_vertical: 'center',
                          items: [
                            new DivContainer({
                              orientation: 'vertical',
                              width: weighted(1),
                              items: [
                                bodyText('$item.name'),
                                labelText('On the menu'),
                              ],
                            }),
                            bodyText(expression(moneyExpr('item.price')), TOKENS.color.ink),
                          ],
                        }),
                        8,
                        '',
                      ),
                      new DivContainer({
                        orientation: 'vertical',
                        width: matchParent(),
                        height: fixed(96),
                        background: [new DivSolidBackground({ color: TOKENS.color.canvas })],
                        items: [],
                      }),
                    ],
                  }),
                  fab({
                    icon: 'scan',
                    accessibilityLabel: 'Scan order',
                    onTap: [
                      { log_id: 'push_cust_scan', url: 'nav://push?id=customer_scan' },
                      ...resetScan('shop_scan_reset'),
                    ],
                  }),
                ],
              }),
            ],
          }),
        },
      ],
    },
  )
}

export function buildCustomerHistoryCard() {
  return divCard(
    {},
    {
      log_id: 'customer_history',
      variables: customerVariables(),
      states: [
        {
          state_id: 0,
          div: new DivContainer({
            orientation: 'vertical',
            width: matchParent(),
            height: matchParent(),
            background: [new DivSolidBackground({ color: TOKENS.color.canvas })],
            items: [
              new DivContainer({
                width: matchParent(),
                height: weighted(1),
                items: [
                  new DivGallery({
                    orientation: 'vertical',
                    width: matchParent(),
                    height: matchParent(),
                    paddings: { left: 20, right: 20, top: 36, bottom: 88 },
                    items: [
                      new DivContainer({
                        orientation: 'horizontal',
                        width: matchParent(),
                        alignment_vertical: 'center',
                        items: [
                          new DivContainer({
                            width: weighted(1),
                            items: [displayText('History')],
                          }),
                          chip('Refresh', [loadCustHistory('history_refresh')]),
                        ],
                      }),
                      new DivContainer({
                        visibility: visibilityOf("@{cust.history_count == 0 ? 'visible' : 'gone'}"),
                        width: matchParent(),
                        paddings: { top: 56 },
                        items: [
                          new DivText({
                            text: 'No orders yet — tap scan to receive your first one.',
                            font_size: 16,
                            text_color: TOKENS.color.muted,
                            text_alignment_horizontal: 'center',
                          }),
                        ],
                      }),
                      jsonList(
                        'cust.history',
                        new DivContainer({
                          orientation: 'horizontal',
                          width: matchParent(),
                          paddings: { left: 16, right: 16, top: 14, bottom: 14 },
                          background: [new DivSolidBackground({ color: TOKENS.color.surface })],
                          border: { corner_radius: TOKENS.radius.card },
                          alignment_vertical: 'center',
                          actions: [
                            dbOp('open_hist_detail', 'db.query_one', {
                              collection: 'cust_history',
                              where: [{ field: 'id', op: '=', value: '@{item.id}' }],
                              output: {
                                id: 'cust.detail_id',
                                order_id: 'cust.detail_order_id',
                                shop_name: 'cust.detail_shop',
                                shop_terminal: 'cust.detail_terminal',
                                item_count: 'cust.detail_items',
                                total: 'cust.detail_total',
                                received_at: 'cust.detail_received',
                                payload_json: 'cust.detail_payload',
                              },
                              error_variable: 'cust.save_reason',
                            }),
                            { log_id: 'open_hist_detail_nav', url: 'nav://push?id=customer_history_detail' },
                          ],
                          items: [
                            new DivContainer({
                              orientation: 'vertical',
                              width: weighted(1),
                              items: [
                                bodyText('@{item.order_id}'),
                                labelText("@{item.item_count + ' items · ' + item.received_at}"),
                              ],
                            }),
                            titleText(expression("'$' + toString(item.total)"), TOKENS.color.ink, true),
                          ],
                        }),
                        12,
                        '',
                      ),
                      new DivContainer({
                        orientation: 'vertical',
                        width: matchParent(),
                        height: fixed(96),
                        background: [new DivSolidBackground({ color: TOKENS.color.canvas })],
                        items: [],
                      }),
                    ],
                  }),
                  fab({
                    icon: 'qr_code_scanner',
                    accessibilityLabel: 'Scan order',
                    onTap: [
                      { log_id: 'hist_push_scan', url: 'nav://push?id=customer_scan' },
                      ...resetScan('hist_scan_reset'),
                    ],
                  }),
                ],
              }),
            ],
          }),
        },
      ],
    },
  )
}

/** One stored receipt, read straight from the row the history tap queried. */
export function buildCustomerHistoryDetailCard() {
  return divCard(
    {},
    {
      log_id: 'customer_history_detail',
      variables: customerVariables(),
      states: [
        {
          state_id: 0,
          div: new DivContainer({
            orientation: 'vertical',
            width: matchParent(),
            height: matchParent(),
            background: [new DivSolidBackground({ color: TOKENS.color.canvas })],
            paddings: { left: 20, right: 20, top: 16, bottom: 24 },
            items: [
              new DivContainer({
                orientation: 'horizontal',
                width: matchParent(),
                height: fixed(48),
                alignment_vertical: 'center',
                items: [
                  new DivContainer({
                    height: fixed(48),
                    paddings: { right: 16 },
                    content_alignment_vertical: 'center',
                    actions: [{ log_id: 'detail_back', url: 'nav://pop' }],
                    items: [bodyText('Back', TOKENS.color.accent)],
                  }),
                  new DivContainer({ width: weighted(1), items: [] }),
                  new DivText({
                    text: 'Receipt',
                    font_size: 13,
                    text_color: TOKENS.color.muted,
                  }),
                ],
              }),
              new DivContainer({
                width: matchParent(),
                margins: { top: 12 },
                items: [
                  panel([
                    labelText('Order'),
                    titleText('@{cust.detail_order_id}'),
                    divider(),
                    new DivContainer({
                      orientation: 'horizontal',
                      width: matchParent(),
                      items: [
                        new DivContainer({
                          orientation: 'vertical',
                          width: weighted(1),
                          items: [
                            labelText('Items'),
                            bodyText('@{cust.detail_items}'),
                          ],
                        }),
                        new DivContainer({
                          orientation: 'vertical',
                          width: weighted(1),
                          items: [
                            labelText('Total'),
                            titleText(expression("'$' + cust.detail_total"), TOKENS.color.ink, true),
                          ],
                        }),
                      ],
                    }),
                    divider(),
                    new DivContainer({
                      orientation: 'horizontal',
                      width: matchParent(),
                      items: [
                        new DivContainer({
                          orientation: 'vertical',
                          width: weighted(1),
                          items: [labelText('Shop'), bodyText('@{cust.detail_shop}')],
                        }),
                        new DivContainer({
                          orientation: 'vertical',
                          width: weighted(1),
                          items: [labelText('Terminal'), bodyText('@{cust.detail_terminal}')],
                        }),
                      ],
                    }),
                    new DivContainer({
                      margins: { top: 12 },
                      items: [labelText(expression("'Received ' + cust.detail_received"))],
                    }),
                  ]),
                ],
              }),
              new DivContainer({
                width: matchParent(),
                margins: { top: 16 },
                items: [
                  disclosure('Transfer payload', [
                    new DivContainer({
                      margins: { top: 8 },
                      paddings: { left: 12, right: 12, top: 12, bottom: 12 },
                      background: [new DivSolidBackground({ color: TOKENS.color.surface })],
                      border: { corner_radius: TOKENS.radius.card },
                      items: [
                        new DivText({
                          text: '@{cust.detail_payload}',
                          font_size: 12,
                          text_color: TOKENS.color.muted,
                        }),
                      ],
                    }),
                  ]),
                ],
              }),
            ],
          }),
        },
      ],
    },
  )
}

export function buildCustomerScanCard() {
  return divCard(
    {},
    {
      log_id: 'customer_scan',
      variables: customerVariables(),
      states: [
        {
          state_id: 0,
          div: new DivContainer({
            orientation: 'vertical',
            width: matchParent(),
            height: matchParent(),
            background: [new DivSolidBackground({ color: TOKENS.color.canvas })],
            paddings: { left: 20, right: 20, top: 16, bottom: 24 },
            items: [
              new DivContainer({
                orientation: 'horizontal',
                width: matchParent(),
                height: fixed(48),
                alignment_vertical: 'center',
                items: [
                  new DivContainer({
                    height: fixed(48),
                    paddings: { right: 16 },
                    content_alignment_vertical: 'center',
                    actions: [{ log_id: 'scan_back', url: 'nav://pop' }],
                    items: [bodyText('Cancel', TOKENS.color.muted)],
                  }),
                  new DivContainer({ width: weighted(1), items: [] }),
                  new DivContainer({
                    height: fixed(48),
                    content_alignment_vertical: 'center',
                    actions: resetScan('scan_header_reset'),
                    items: [bodyText('Start over', TOKENS.color.accent)],
                  }),
                ],
              }),
              inlineBanner({
                id: 'cust_scan_error',
                visibleIf: "cust.received_reason != ''",
                severity: 'danger',
                messageExpr: 'cust.received_reason',
              }),
              new DivContainer({
                width: matchParent(),
                margins: { top: 16 },
                items: [
                  displayText('Receive order'),
                  labelText('Add each chunk the owner screen shows'),
                ],
              }),
              new DivContainer({
                margins: { top: 20 },
                items: [
                  textField({
                    id: 'cust_chunk_input',
                    label: 'Order chunk',
                    kind: 'text',
                    valueVar: 'cust.scan_input',
                    hint: 'Paste one chunk',
                    helper: '@{cust.scan_status}',
                    trailingAction: { label: 'Add', onTap: [appendChunk()] },
                  }),
                ],
              }),
              new DivContainer({
                orientation: 'horizontal',
                width: matchParent(),
                alignment_vertical: 'center',
                items: [
                  metricPill("'Chunks: ' + cust.scan_count"),
                  new DivContainer({ width: weighted(1), items: [] }),
                  chip('Verify', [unpackChunks()]),
                ],
              }),
              new DivContainer({
                visibility: visibilityOf("@{cust.received_payload == '' ? 'gone' : 'visible'}"),
                orientation: 'vertical',
                width: matchParent(),
                margins: { top: 20 },
                items: [
                  panel([
                    labelText('Transfer decoded'),
                    titleText('@{cust.received_shop}'),
                    labelText('@{cust.received_terminal}'),
                    divider(),
                    new DivContainer({
                      orientation: 'horizontal',
                      width: matchParent(),
                      items: [
                        new DivContainer({
                          orientation: 'vertical',
                          width: weighted(1),
                          items: [labelText('Items'), bodyText('@{cust.received_items}')],
                        }),
                        new DivContainer({
                          orientation: 'vertical',
                          width: weighted(1),
                          items: [
                            labelText('Total'),
                            titleText(expression("@{'$' + cust.received_total}"), TOKENS.color.ink, true),
                          ],
                        }),
                      ],
                    }),
                    new DivContainer({
                      margins: { top: 12 },
                      items: [labelText(expression("'Order ' + cust.received_order_id"))],
                    }),
                  ]),
                  new DivContainer({
                    visibility: visibilityOf("@{cust.saved_id == '' ? 'visible' : 'gone'}"),
                    width: matchParent(),
                    height: fixed(56),
                    margins: { top: 16 },
                    border: { corner_radius: TOKENS.radius.button },
                    background: [new DivSolidBackground({ color: TOKENS.color.accent })],
                    content_alignment_horizontal: 'center',
                    content_alignment_vertical: 'center',
                    actions: [saveCustOrder()],
                    items: [
                      new DivText({
                        text: 'Save to history',
                        font_size: 16,
                        font_weight: 'bold',
                        text_color: TOKENS.color.surface,
                      }),
                    ],
                  }),
                  new DivContainer({
                    visibility: visibilityOf("@{cust.saved_id == '' ? 'gone' : 'visible'}"),
                    width: matchParent(),
                    margins: { top: 12 },
                    paddings: { left: 12, right: 12, top: 6, bottom: 6 },
                    border: { corner_radius: TOKENS.radius.pill },
                    background: [new DivSolidBackground({ color: TOKENS.color.successTint })],
                    items: [labelText('✓ Receipt saved', TOKENS.color.success)],
                  }),
                  new DivContainer({
                    visibility: visibilityOf("@{cust.saved_id == '' ? 'gone' : 'visible'}"),
                    width: matchParent(),
                    height: fixed(56),
                    margins: { top: 16 },
                    border: { corner_radius: TOKENS.radius.button },
                    background: [new DivSolidBackground({ color: TOKENS.color.surface })],
                    content_alignment_horizontal: 'center',
                    content_alignment_vertical: 'center',
                    actions: [
                      loadCustHistory('saved_open_history'),
                      { log_id: 'saved_open_history_nav', url: 'nav://push?id=history' },
                    ],
                    items: [
                      new DivText({
                        text: 'View history',
                        font_size: 16,
                        font_weight: 'bold',
                        text_color: TOKENS.color.accent,
                      }),
                    ],
                  }),
                ],
              }),
              disclosure('Advanced', [
                new DivContainer({
                  orientation: 'horizontal',
                  width: matchParent(),
                  items: [
                    new DivContainer({
                      height: fixed(48),
                      paddings: { right: 16 },
                      content_alignment_vertical: 'center',
                      actions: [unpackChunks('demo_verify')],
                      items: [labelText('Verify chunks', TOKENS.color.accent)],
                    }),
                    new DivContainer({
                      height: fixed(48),
                      content_alignment_vertical: 'center',
                      actions: resetScan('demo_reset'),
                      items: [labelText('Reset', TOKENS.color.muted)],
                    }),
                  ],
                }),
              ]),
            ],
          }),
        },
      ],
    },
  )
}

/** Browse is a plain collection query: the card decides table, filter and target vars. */
const inventorySearch = () => [
  { name: { $contains: '@{owner.inv_query}' } },
  { sku: { $contains: '@{owner.inv_query}' } },
  { barcode: { $contains: '@{owner.inv_query}' } },
  { code: { $contains: '@{owner.inv_query}' } },
]

/** Inventory list query; `stock` narrows to a stock window for the filter chips. */
const loadInventory = (
  logId = 'load_inventory',
  stock?: Record<string, number>,
): DivAction =>
  queryAction(logId, 'inventory', {
    filter: stock
      ? { $and: [{ $or: inventorySearch() }, { stock }] }
      : { $or: inventorySearch() },
    orderBy: 'name',
    limit: 100,
    listVar: 'owner.inv_items',
    countVar: 'owner.inv_count',
  })

/** Seeds the product form from a row (or blanks it) with in-card `set_variable` actions. */
const openProductForm = (logId: string, fromRow = false): DivAction[] => [
  ...(fromRow
    ? setVars(logId, {
        'product.id': '@{item.id}',
        'product.name': '@{item.name}',
        'product.sku': '@{item.sku}',
        'product.price': '@{item.price}',
        'product.stock': '@{item.stock}',
        'product.code': "@{item.barcode != '' ? item.barcode : item.code}",
        'product.photo_url': '@{item.photo_url}',
        'product.description': '@{item.description}',
        'product.is_edit': true,
      })
    : setVars(logId, {
        'product.id': '',
        'product.name': '',
        'product.sku': '',
        'product.price': '',
        'product.stock': 0,
        'product.code': '',
        'product.photo_url': '',
        'product.description': '',
        'product.is_edit': false,
      })),
  ...setVars(`${logId}_reset`, {
    'product.errors_json': '',
    'product.dirty': false,
    'product.valid': true,
  }),
  { log_id: 'open_product_modal', url: 'nav://push?id=product_modal' },
]

function navRow(
  title: string,
  subtitle: string,
  targetId: string,
  icon: string,
  extraActions: DivAction[] = [],
) {
  return new DivContainer({
    orientation: 'horizontal',
    width: matchParent(),
    height: fixed(56),
    content_alignment_vertical: 'center',
    actions: [
      { log_id: `nav_${targetId}`, url: `nav://push?id=${targetId}` },
      ...extraActions,
    ],
    items: [
      new DivContainer({
        orientation: 'vertical',
        width: weighted(1),
        items: [
          new DivText({ text: title, font_size: 16, font_weight: 'bold', text_color: TOKENS.color.ink }),
          new DivText({ text: subtitle, font_size: 12, text_color: TOKENS.color.muted, margins: { top: 2 } }),
        ],
      }),
      new DivText({ text: '›', font_size: 24, text_color: TOKENS.color.muted }),
    ],
  })
}

export function buildHomeCard() {
  return divCard(
    {},
    {
      log_id: 'home',
      variables: [...ownerVariables(), ...productFormVariables(), ...customerVariables()],
      states: [
        {
          state_id: 0,
          div: new DivContainer({
            orientation: 'vertical',
            width: matchParent(),
            height: matchParent(),
            background: [new DivSolidBackground({ color: TOKENS.color.canvas })],
            items: [
              new DivContainer({
                orientation: 'vertical',
                width: matchParent(),
                paddings: { left: 20, right: 20, top: 24, bottom: 20 },
                background: [new DivSolidBackground({ color: TOKENS.color.surface })],
                items: [
                  titleText('APEX POS & Handoff'),
                  new DivText({
                    text: 'Owner POS terminal and customer verification',
                    font_size: 14,
                    text_color: TOKENS.color.muted,
                    margins: { top: 4 },
                  }),
                ],
              }),
              new DivContainer({
                orientation: 'vertical',
                width: matchParent(),
                paddings: { left: 20, right: 20, top: 20, bottom: 20 },
                items: [
                  titleText('Owner Operations'),
                  new DivContainer({
                    orientation: 'vertical',
                    width: matchParent(),
                    margins: { top: 12 },
                    background: [new DivSolidBackground({ color: TOKENS.color.surface })],
                    border: { corner_radius: TOKENS.radius.card },
                    paddings: { left: 16, right: 16, top: 8, bottom: 8 },
                    items: [
                      navRow('Point of Sale', 'Cart, barcode scan & checkout', 'owner_pos', 'pos'),
                      divider(),
                      navRow('Inventory', 'Manage catalog, stock & pricing', 'owner_inventory', 'box', [
                        loadInventory(),
                      ]),
                      divider(),
                      navRow('QR Handoff', 'Deterministic QR sequence', 'owner_qr_sequence', 'qr'),
                    ],
                  }),
                  new DivContainer({
                    margins: { top: 24 },
                    items: [titleText('Customer Handoff')],
                  }),
                  new DivContainer({
                    orientation: 'vertical',
                    width: matchParent(),
                    margins: { top: 12 },
                    background: [new DivSolidBackground({ color: TOKENS.color.surface })],
                    border: { corner_radius: TOKENS.radius.card },
                    paddings: { left: 16, right: 16, top: 8, bottom: 8 },
                    items: [
                      navRow('Customer Shop', 'Browse items & start order', 'customer_shop', 'shop', [
                        ...setVars('cust_shop_enter', { 'cust.tab': 'shop' }),
                        loadCustCatalog('cust_shop_catalog'),
                        loadCustHistory('cust_shop_history'),
                      ]),
                      divider(),
                      navRow('Customer History', 'Past orders & receipts', 'customer_history', 'history', [
                        ...setVars('cust_hist_enter', { 'cust.tab': 'history' }),
                        loadCustHistory('cust_hist_load'),
                      ]),
                      divider(),
                      navRow('Scan Order', 'Verify QR order chunks', 'customer_scan', 'scan'),
                    ],
                  }),
                ],
              }),
            ],
          }),
        },
      ],
    },
  )
}

export function buildMapBarcodePickerCard() {
  return divCard(
    {},
    {
      log_id: 'map_barcode_picker',
      variables: ownerVariables(),
      states: [
        {
          state_id: 0,
          div: bottomSheet('map_barcode_picker_sheet', 'Map Barcode to Product', [
            new DivText({
              text: 'Select an inventory item to assign the scanned barcode.',
              font_size: 14,
              text_color: TOKENS.color.muted,
              margins: { bottom: 12 },
            }),
            jsonList(
              'owner.inventory_list',
              new DivContainer({
                orientation: 'horizontal',
                width: matchParent(),
                height: fixed(56),
                content_alignment_vertical: 'center',
                actions: [
                  dbOp('map_barcode_item', 'db.update', {
                    collection: 'inventory',
                    id: expression('item.id'),
                    data: { code: expression('owner.scanned_code'), barcode: expression('owner.scanned_code') },
                  }),
                  { log_id: 'pop_after_map', url: 'nav://pop' },
                ],
                items: [
                  new DivContainer({
                    orientation: 'vertical',
                    width: weighted(1),
                    items: [
                      new DivText({ text: expression('item.name'), font_size: 16, font_weight: 'bold', text_color: TOKENS.color.ink }),
                      new DivText({ text: expression('item.sku'), font_size: 12, text_color: TOKENS.color.muted }),
                    ],
                  }),
                  new DivText({ text: expression('item.price'), font_size: 14, font_weight: 'bold', text_color: TOKENS.color.accent }),
                ],
              }),
            ),
          ]),
        },
      ],
    },
  )
}

export function buildConfirmDeleteProductCard() {
  return divCard(
    {},
    {
      log_id: 'confirm_delete_product',
      variables: productFormVariables(),
      states: [
        {
          state_id: 0,
          // Pushed as a workspace page (not a host sheet) so its pops unwind the page stack the
          // product modal lives on: Cancel closes the dialog, Delete closes dialog + modal.
          div: bottomSheet('confirm_delete_product_sheet', 'Delete Product?', [
            new DivText({
              text: 'This product will be permanently removed unless referenced by past orders.',
              font_size: 14,
              text_color: TOKENS.color.danger,
              margins: { bottom: 16 },
            }),
            new DivContainer({
              orientation: 'horizontal',
              width: matchParent(),
              height: fixed(56),
              items: [
                new DivContainer({
                  width: weighted(1),
                  height: fixed(48),
                  border: { corner_radius: TOKENS.radius.button, stroke: { color: TOKENS.color.line, width: 1 } },
                  content_alignment_horizontal: 'center',
                  content_alignment_vertical: 'center',
                  actions: [{ log_id: 'cancel_delete', url: 'nav://pop' }],
                  items: [bodyText('Cancel', TOKENS.color.ink)],
                }),
                new DivContainer({
                  width: weighted(1),
                  height: fixed(48),
                  margins: { left: 12 },
                  border: { corner_radius: TOKENS.radius.button },
                  background: [new DivSolidBackground({ color: TOKENS.color.danger })],
                  content_alignment_horizontal: 'center',
                  content_alignment_vertical: 'center',
                  actions: [
                    deleteAction('delete_product', 'inventory', '@{product.id}'),
                    loadInventory('reload_after_delete'),
                    // Pop dismisses the confirm sheet, the second pop closes the edit modal it
                    // was opened from, so a deleted product's form cannot be re-saved.
                    { log_id: 'pop_after_delete', url: 'nav://pop' },
                    { log_id: 'pop_after_delete_form', url: 'nav://pop' },
                  ],
                  items: [new DivText({ text: 'Delete', font_size: 16, font_weight: 'bold', text_color: TOKENS.color.surface })],
                }),
              ],
            }),
          ], 0.65, 'nav://pop'),
        },
      ],
    },
  )
}

/**
 * Analytics tab: KPI tiles, a bar chart of order totals and the recent-order list. Every value
 * comes from `owner.orders_json`, which the hub's `seed_ops` fills with `db.query`.
 */
export function buildOwnerAnalyticsCard() {
  return divCard(
    {},
    {
      log_id: 'owner_analytics',
      variables: ownerVariables(),
      states: [
        {
          state_id: 0,
          div: new DivContainer({
            orientation: 'vertical',
            width: matchParent(),
            height: matchParent(),
            background: [new DivSolidBackground({ color: TOKENS.color.canvas })],
            items: [
              new DivGallery({
                orientation: 'vertical',
                width: matchParent(),
                height: matchParent(),
                paddings: { left: 20, right: 20, top: 36, bottom: 20 },
                items: [
                  new DivContainer({
                    orientation: 'horizontal',
                    width: matchParent(),
                    alignment_vertical: 'center',
                    items: [
                      new DivContainer({
                        orientation: 'vertical',
                        width: weighted(1),
                        items: [
                          displayText('Analytics'),
                          labelText('Orders and catalog at a glance'),
                        ],
                      }),
                      metricPill("toString(owner.orders_count) + ' orders'"),
                    ],
                  }),
                  new DivContainer({
                    orientation: 'horizontal',
                    width: matchParent(),
                    margins: { top: 20 },
                    items: [
                      panel([
                        labelText('Orders'),
                        titleText(expression('toString(owner.orders_count)'), TOKENS.color.ink, true),
                      ]),
                      new DivContainer({ width: fixed(12), items: [] }),
                      panel([
                        labelText('Catalog SKUs'),
                        titleText(expression('toString(owner.inv_count)'), TOKENS.color.ink, true),
                      ]),
                    ],
                  }),
                  new DivContainer({
                    width: matchParent(),
                    margins: { top: 20 },
                    items: [
                      chart({
                        chartType: 'bar',
                        title: 'Orders by status',
                        dataVar: 'owner.orders_json',
                        labelField: 'status',
                        valueField: 'total',
                        valuePrefix: '$',
                        accentColor: TOKENS.color.accent,
                        height: 200,
                      }),
                    ],
                  }),
                  new DivContainer({
                    margins: { top: 20, bottom: 8 },
                    items: [titleText('Recent orders')],
                  }),
                  jsonList(
                    'owner.orders_json',
                    new DivContainer({
                      orientation: 'horizontal',
                      width: matchParent(),
                      paddings: { left: 16, right: 16, top: 14, bottom: 14 },
                      background: [new DivSolidBackground({ color: TOKENS.color.surface })],
                      border: { corner_radius: TOKENS.radius.card },
                      alignment_vertical: 'center',
                      actions: [
                        dbOp('analytics_pack_order', 'doc.pack', {
                          collection: 'orders',
                          id: '@{item.id}',
                          chunk_bytes: 500,
                          output: {
                            id: 'owner.qr_order_id',
                            chunk_count: 'owner.qr_total',
                            checksum: 'owner.qr_checksum',
                            payload_json: 'owner.qr_payload',
                            chunks_json: 'owner.qr_chunks',
                          },
                        }),
                        { log_id: 'analytics_open_qr', url: 'nav://push?id=owner_qr_sequence' },
                      ],
                      items: [
                        new DivContainer({
                          orientation: 'vertical',
                          width: weighted(1),
                          items: [
                            bodyText('@{item.status}'),
                            labelText("@{toString(item.item_count) + ' items'}"),
                          ],
                        }),
                        titleText(expression(moneyExpr('item.total')), TOKENS.color.ink, true),
                      ],
                    }),
                    10,
                    'No orders yet',
                  ),
                ],
              }),
            ],
          }),
        },
      ],
    },
  )
}

/**
 * Customer profile tab: editable identity fields plus the saved-receipt summary. Saving goes
 * through the general `db.upsert`; the loyalty id is copied with the clipboard capability.
 */
export function buildCustomerProfileCard() {
  return divCard(
    {},
    {
      log_id: 'customer_profile',
      variables: customerVariables(),
      states: [
        {
          state_id: 0,
          div: new DivContainer({
            orientation: 'vertical',
            width: matchParent(),
            height: matchParent(),
            background: [new DivSolidBackground({ color: TOKENS.color.canvas })],
            items: [
              new DivGallery({
                orientation: 'vertical',
                width: matchParent(),
                height: matchParent(),
                paddings: { left: 20, right: 20, top: 36, bottom: 20 },
                items: [
                  new DivContainer({
                    orientation: 'horizontal',
                    width: matchParent(),
                    alignment_vertical: 'center',
                    items: [
                      new DivContainer({
                        orientation: 'vertical',
                        width: weighted(1),
                        items: [displayText('Profile'), labelText('Loyalty and receipt settings')],
                      }),
                      metricPill("cust.loyalty_tier + ' tier'"),
                    ],
                  }),
                  new DivContainer({
                    width: matchParent(),
                    margins: { top: 20 },
                    items: [
                      textField({
                        id: 'profile_name',
                        label: 'Name',
                        kind: 'text',
                        valueVar: 'cust.customer_name',
                        hint: 'Your name',
                      }),
                      textField({
                        id: 'profile_loyalty',
                        label: 'Loyalty ID',
                        kind: 'code',
                        valueVar: 'cust.loyalty_id',
                        hint: 'LOY-0000',
                      }),
                      textField({
                        id: 'profile_store',
                        label: 'Preferred store',
                        kind: 'text',
                        valueVar: 'cust.preferred_store',
                        hint: 'Store · register',
                      }),
                    ],
                  }),
                  new DivContainer({
                    orientation: 'horizontal',
                    width: matchParent(),
                    item_spacing: 12,
                    items: [
                      chip('Save Profile', [
                        upsertAction(
                          'save_profile',
                          'cust_profile',
                          {
                            customer_name: '@{cust.customer_name}',
                            loyalty_id: '@{cust.loyalty_id}',
                            preferred_store: '@{cust.preferred_store}',
                            loyalty_tier: '@{cust.loyalty_tier}',
                          },
                          { id: '@{cust.profile_id}', output: { id: 'cust.profile_id' } },
                        ),
                        ...setVars('profile_saved_flag', { 'cust.profile_saved': 'Profile saved' }),
                      ]),
                      chip('Copy Loyalty ID', [
                        {
                          log_id: 'copy_loyalty_id',
                          url: 'tools://clipboard/copy',
                          payload: { text: '@{cust.loyalty_id}' },
                        } as DivAction,
                      ]),
                    ],
                  }),
                  new DivContainer({
                    visibility: visibilityOf("@{cust.profile_saved == '' ? 'gone' : 'visible'}"),
                    width: matchParent(),
                    margins: { top: 12 },
                    items: [labelText(expression('cust.profile_saved'), TOKENS.color.success)],
                  }),
                  new DivContainer({
                    width: matchParent(),
                    margins: { top: 20 },
                    items: [
                      panel([
                        bodyText(expression("toString(cust.history_count) + ' saved receipts'")),
                        labelText('Scan an owner QR to add another order.'),
                      ]),
                    ],
                  }),
                  new DivContainer({
                    width: matchParent(),
                    margins: { top: 16 },
                    items: [
                      chip('Scan Order QR', [
                        { log_id: 'profile_open_scan', url: 'nav://push?id=customer_scan' },
                        ...resetScan('profile_scan_reset'),
                      ]),
                    ],
                  }),
                ],
              }),
            ],
          }),
        },
      ],
    },
  )
}
