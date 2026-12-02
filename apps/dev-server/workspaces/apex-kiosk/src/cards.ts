import {
  divCard,
  DivContainer,
  DivGallery,
  DivSolidBackground,
  DivText,
  fixed,
  matchParent,
  weighted,
} from '@divkitframework/jsonbuilder'
import {
  type DivAction,
  dbOp,
  bodyText,
  chip,
  disclosure,
  displayText,
  divider,
  expression,
  fab,
  inlineBanner,
  jsonList,
  labelText,
  metricPill,
  panel,
  queryAction,
  setVars,
  textField,
  titleText,
  upsertAction,
  visibilityOf,
} from './blocks.ts'
import { TOKENS } from './tokens.ts'
import { customerVariables } from './variables.ts'

/** `round`/`formatNumber` do not exist in DivKit 33, so cents are decided with `%` and `toString`. */
const moneyExpr = (field: string) =>
  `'$' + toString(${field}) + (${field} % 1 == 0 ? '.00' : (${field} * 10) % 1 == 0 ? '0' : '')`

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
