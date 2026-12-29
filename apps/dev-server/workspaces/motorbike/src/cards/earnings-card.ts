import {
  DivGallery,
  NumberVariable,
  StringVariable,
  divCard,
  expression,
  fixed,
  matchParent,
  weighted,
  wrapContent,
} from '@divkitframework/jsonbuilder'
import { tripsListQuery, type PaymentMethod } from '../queries.ts'
import {
  C,
  box,
  card,
  earnTodayExpr,
  headerPill,
  icon,
  kes,
  listBlock,
  netTodayExpr,
  refreshTripsActions,
  sectionHeader,
  setVar,
  solid,
  tripCountExpr,
  txt,
} from './shared.ts'

const variables = [
  new StringVariable({ name: 'user.history_filter', value: 'All' }),
  new StringVariable({ name: 'user.trips_json', value: '[]' }),
  new NumberVariable({ name: 'user.trips_count', value: 0 }),
  new StringVariable({ name: 'user.today', value: '' }),
  new NumberVariable({ name: 'user.cash_today', value: 0 }),
  new NumberVariable({ name: 'user.mpesa_today', value: 0 }),
  new NumberVariable({ name: 'user.cash_count', value: 0 }),
  new NumberVariable({ name: 'user.mpesa_count', value: 0 }),
  new NumberVariable({ name: 'user.exp_fuel', value: 0 }),
  new NumberVariable({ name: 'user.exp_oil', value: 0 }),
  new NumberVariable({ name: 'user.exp_repair', value: 0 }),
  new NumberVariable({ name: 'user.exp_other', value: 0 }),
]

const filterTripsAction = (logId: string, method?: PaymentMethod) => ({
  log_id: logId,
  url: 'local-db://op/db.query',
  payload: {
    ...tripsListQuery(method),
    output: { _json: 'user.trips_json', _count: 'user.trips_count' },
  },
})

const filterPill = (label: string, value: string, method?: PaymentMethod) =>
  box({
    width: weighted(1),
    height: fixed(34),
    background: [
      solid(expression(`@{user.history_filter == '${value}' ? '${C.ink}' : '${C.surface}'}`)),
    ],
    border: {
      corner_radius: 8,
      stroke: {
        color: expression(`@{user.history_filter == '${value}' ? '${C.ink}' : '${C.line}'}`),
        width: 1,
      },
    },
    content_alignment_horizontal: 'center',
    content_alignment_vertical: 'center',
    actions: [setVar(`hist_filter_${value}`, 'user.history_filter', value), filterTripsAction(`hist_query_${value}`, method)],
    items: [
      txt({
        text: label,
        font_size: 12,
        font_weight: 'bold',
        width: matchParent(),
        text_color: expression(`@{user.history_filter == '${value}' ? '#FFFFFF' : '${C.muted}'}`),
        text_alignment_horizontal: 'center',
      }),
    ],
  })

const tripRowCard = box({
  orientation: 'horizontal',
  width: matchParent(),
  background: [solid(C.surface)],
  border: { corner_radius: 14, stroke: { color: C.line, width: 1 } },
  paddings: { left: 12, right: 12, top: 10, bottom: 10 },
  content_alignment_vertical: 'center',
  items: [
    box({
      width: fixed(36),
      height: fixed(36),
      background: [solid(expression("@{item.method == 'mpesa' ? '#DCFCE7' : '#FEF3C7'}"))],
      border: { corner_radius: 10 },
      content_alignment_horizontal: 'center',
      content_alignment_vertical: 'center',
      margins: { right: 10 },
      items: [
        icon('navigation', expression("@{item.method == 'mpesa' ? '#16A34A' : '#B45309'}"), 18),
      ],
    }),
    box({
      orientation: 'vertical',
      width: weighted(1),
      margins: { right: 8 },
      items: [
        txt({
          text: expression('@{item.route_label}'),
          font_size: 14,
          font_weight: 'bold',
          text_color: C.ink,
          max_lines: 1,
        }),
        txt({
          text: expression(
            "@{(item.method == 'mpesa' ? 'M-Pesa' : 'Cash') + (item.created_at != '' ? ' • ' + item.created_at : '')}",
          ),
          font_size: 11,
          text_color: C.muted,
          margins: { top: 2 },
          max_lines: 1,
        }),
      ],
    }),
    txt({
      width: wrapContent(),
      // `item.fare` arrives as an integer DivKit value; widen before toInteger.
      text: expression("@{'KES ' + toString(toInteger(item.fare + 0.0))}"),
      font_size: 14,
      font_weight: 'bold',
      text_color: C.primary,
      margins: { right: 8 },
    }),
    box({
      width: fixed(30),
      height: fixed(30),
      background: [solid(C.dangerTint)],
      border: { corner_radius: 8 },
      content_alignment_horizontal: 'center',
      content_alignment_vertical: 'center',
      actions: [
        {
          log_id: 'delete_trip_row',
          url: 'local-db://op/db.delete',
          payload: { collection: 'trips', id: '@{item.id}' },
        },
        ...refreshTripsActions('after_del_trip'),
      ],
      items: [icon('delete', C.danger, 16)],
    }),
  ],
})

const summaryCard = card({
  items: [
    txt({ text: 'GROSS EARNINGS', font_size: 10, font_weight: 'bold', letter_spacing: 1, text_color: C.faint }),
    txt({
      text: expression(kes(earnTodayExpr)),
      font_size: 28,
      font_weight: 'bold',
      text_color: C.ink,
      margins: { top: 4 },
    }),
    box({
      orientation: 'horizontal',
      width: matchParent(),
      content_alignment_vertical: 'center',
      margins: { top: 12 },
      items: [
        icon('cash', C.amberInk, 16, { right: 8 }),
        txt({ width: weighted(1), text: 'Cash', font_size: 13, text_color: C.body }),
        txt({
          width: wrapContent(),
          text: expression(kes('user.cash_today')),
          font_size: 13,
          font_weight: 'bold',
          text_color: C.ink,
        }),
      ],
    }),
    box({
      orientation: 'horizontal',
      width: matchParent(),
      content_alignment_vertical: 'center',
      margins: { top: 8 },
      items: [
        icon('payment', C.onTint, 16, { right: 8 }),
        txt({ width: weighted(1), text: 'M-Pesa', font_size: 13, text_color: C.body }),
        txt({
          width: wrapContent(),
          text: expression(kes('user.mpesa_today')),
          font_size: 13,
          font_weight: 'bold',
          text_color: C.onTint,
        }),
      ],
    }),
    box({
      height: fixed(1),
      width: matchParent(),
      background: [solid(C.line)],
      margins: { top: 12, bottom: 10 },
    }),
    box({
      orientation: 'horizontal',
      width: matchParent(),
      content_alignment_vertical: 'center',
      items: [
        txt({ width: weighted(1), text: 'Net after expenses', font_size: 13, font_weight: 'bold', text_color: C.muted }),
        txt({
          width: wrapContent(),
          text: expression(kes(netTodayExpr)),
          font_size: 16,
          font_weight: 'bold',
          text_color: expression(`@{${netTodayExpr} >= 0 ? '${C.primary}' : '${C.danger}'}`),
        }),
      ],
    }),
  ],
})

export const earningsCard = divCard({}, {
  log_id: 'boda_earnings_card',
  variables: variables as any,
  states: [
    {
      state_id: 0,
      div: box({
        orientation: 'vertical',
        width: matchParent(),
        height: matchParent(),
        background: [solid(C.page)],
        items: [
          sectionHeader(
            'Earnings',
            headerPill(expression(`@{toString(${tripCountExpr}) + ' trips'}`), 'wallet'),
          ),
          new DivGallery({
            orientation: 'vertical',
            width: matchParent(),
            height: weighted(1),
            paddings: { left: 16, right: 16, top: 14, bottom: 18 },
            items: [
              summaryCard,
              box({
                orientation: 'horizontal',
                width: matchParent(),
                margins: { top: 12, bottom: 10 },
                items: [
                  filterPill('All', 'All'),
                  box({ width: fixed(6) }),
                  filterPill('Cash', 'cash', 'cash'),
                  box({ width: fixed(6) }),
                  filterPill('M-Pesa', 'mpesa', 'mpesa'),
                ],
              }),
              listBlock('user.trips_json', tripRowCard, 8, 'No trips logged yet — record one in Trip'),
            ],
          }),
        ],
      }),
    },
  ],
})