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
import {
  C,
  TARGET,
  box,
  card,
  earnTodayExpr,
  icon,
  kes,
  netTodayExpr,
  pctExpr,
  solid,
  targetHitExpr,
  tripCountExpr,
  txt,
} from './shared.ts'

const variables = [
  new NumberVariable({ name: 'user.cash_today', value: 0 }),
  new NumberVariable({ name: 'user.mpesa_today', value: 0 }),
  new NumberVariable({ name: 'user.cash_count', value: 0 }),
  new NumberVariable({ name: 'user.mpesa_count', value: 0 }),
  new NumberVariable({ name: 'user.exp_fuel', value: 0 }),
  new NumberVariable({ name: 'user.exp_oil', value: 0 }),
  new NumberVariable({ name: 'user.exp_repair', value: 0 }),
  new NumberVariable({ name: 'user.exp_other', value: 0 }),
  new StringVariable({ name: 'user.top_routes_json', value: '[]' }),
  new NumberVariable({ name: 'user.top_routes_count', value: 0 }),
]

const statTile = (opts: {
  iconName: string
  iconBg: string
  iconFg: string
  label: string
  valueExpr: any
  valueColor?: any
  bg?: string
  stroke?: string
  margins?: any
}) =>
  box({
    orientation: 'vertical',
    width: weighted(1),
    background: [solid(opts.bg ?? C.surface)],
    border: { corner_radius: 16, stroke: { color: opts.stroke ?? C.line, width: 1 } },
    paddings: { left: 14, right: 14, top: 12, bottom: 12 },
    ...(opts.margins ? { margins: opts.margins } : {}),
    items: [
      box({
        orientation: 'horizontal',
        width: matchParent(),
        content_alignment_vertical: 'center',
        items: [
          box({
            width: fixed(28),
            height: fixed(28),
            background: [solid(opts.iconBg)],
            border: { corner_radius: 8 },
            content_alignment_horizontal: 'center',
            content_alignment_vertical: 'center',
            items: [icon(opts.iconName, opts.iconFg, 16)],
          }),
          txt({
            width: wrapContent(),
            text: opts.label,
            font_size: 11,
            font_weight: 'bold',
            text_color: C.muted,
            margins: { left: 8 },
          }),
        ],
      }),
      txt({
        text: opts.valueExpr,
        font_size: 18,
        font_weight: 'bold',
        text_color: opts.valueColor ?? C.ink,
        margins: { top: 10 },
      }),
    ],
  })

const heroHeader = box({
  orientation: 'vertical',
  width: matchParent(),
  background: [solid(C.primaryDeep)],
  paddings: { left: 16, right: 16, top: 28, bottom: 20 },
  items: [
    box({
      orientation: 'horizontal',
      width: wrapContent(),
      paddings: { left: 10, right: 10, top: 5, bottom: 5 },
      background: [solid('#1F34D399')],
      border: { corner_radius: 20 },
      content_alignment_vertical: 'center',
      items: [
        icon('speed', C.headerSub, 14, { right: 6 }),
        txt({
          width: wrapContent(),
          text: 'BODA DRIVER TERMINAL',
          font_size: 10,
          font_weight: 'bold',
          letter_spacing: 1,
          text_color: C.headerSub,
        }),
      ],
    }),
    txt({
      width: wrapContent(),
      text: 'Daily Shift Overview',
      font_size: 24,
      font_weight: 'bold',
      text_color: '#FFFFFF',
      margins: { top: 12 },
    }),
    txt({
      width: wrapContent(),
      text: 'Live SQLite earnings, saved routes, and fuel costs.',
      font_size: 12,
      text_color: C.headerSub,
      margins: { top: 4 },
    }),
    card({
      radius: 20,
      noStroke: true,
      margins: { top: 16 },
      items: [
        txt({
          text: "TODAY'S EARNINGS",
          font_size: 10,
          font_weight: 'bold',
          letter_spacing: 1,
          text_color: C.faint,
        }),
        txt({
          text: expression(kes(earnTodayExpr)),
          font_size: 32,
          font_weight: 'bold',
          text_color: C.ink,
          margins: { top: 6 },
        }),
        box({
          orientation: 'horizontal',
          width: matchParent(),
          margins: { top: 14 },
          items: Array.from({ length: 10 }, (_, k) =>
            box({
              width: weighted(1),
              height: fixed(6),
              background: [
                solid(
                  expression(
                    `@{${earnTodayExpr} >= ${(TARGET / 10) * (k + 1)} ? '${C.primaryVivid}' : '${C.track}'}`,
                  ),
                ),
              ],
              border: { corner_radius: 3 },
              margins: { right: k === 9 ? 0 : 3 },
            }),
          ),
        }),
        box({
          orientation: 'horizontal',
          width: matchParent(),
          content_alignment_vertical: 'center',
          margins: { top: 10 },
          items: [
            txt({
              width: weighted(1),
              text: `Daily target - KES ${TARGET}`,
              font_size: 11,
              text_color: C.faint,
            }),
            txt({
              width: wrapContent(),
              text: expression(
                `@{${targetHitExpr} ? 'Target reached' : toString(${pctExpr}) + '% of target'}`,
              ),
              font_size: 11,
              font_weight: 'bold',
              text_color: expression(`@{${targetHitExpr} ? '${C.onTint}' : '${C.muted}'}`),
            }),
          ],
        }),
      ],
    }),
  ],
})

const quickActions = box({
  orientation: 'horizontal',
  width: matchParent(),
  margins: { top: 12 },
  items: [
    box({
      orientation: 'horizontal',
      width: weighted(1),
      height: fixed(50),
      background: [solid(C.primary)],
      border: { corner_radius: 14 },
      content_alignment_horizontal: 'center',
      content_alignment_vertical: 'center',
      margins: { right: 8 },
      actions: [{ log_id: 'home_goto_trip', url: 'nav://reset?id=trip' }],
      items: [
        icon('navigation', '#FFFFFF', 18, { right: 8 }),
        txt({ width: wrapContent(), text: 'Record Trip', font_size: 14, font_weight: 'bold', text_color: '#FFFFFF' }),
      ],
    }),
    box({
      orientation: 'horizontal',
      width: weighted(1),
      height: fixed(50),
      background: [solid(C.amberSoft)],
      border: { corner_radius: 14, stroke: { color: C.amberLine, width: 1 } },
      content_alignment_horizontal: 'center',
      content_alignment_vertical: 'center',
      actions: [{ log_id: 'home_goto_expenses', url: 'nav://reset?id=expenses' }],
      items: [
        icon('fuel', C.amberInk, 18, { right: 8 }),
        txt({ width: wrapContent(), text: 'Log Expense', font_size: 14, font_weight: 'bold', text_color: C.amberInk }),
      ],
    }),
  ],
})

export const homeCard = divCard({}, {
  log_id: 'boda_home_card',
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
          new DivGallery({
            orientation: 'vertical',
            width: matchParent(),
            height: matchParent(),
            item_spacing: 0,
            items: [
              heroHeader,
              box({
                orientation: 'vertical',
                width: matchParent(),
                paddings: { left: 16, right: 16, top: 14, bottom: 18 },
                items: [
                  box({
                    orientation: 'horizontal',
                    width: matchParent(),
                    items: [
                      statTile({
                        iconName: 'navigation',
                        iconBg: C.tint,
                        iconFg: C.onTint,
                        label: 'Trips Logged',
                        valueExpr: expression(`@{toString(${tripCountExpr})}`),
                        margins: { right: 8 },
                      }),
                      statTile({
                        iconName: 'trending_up',
                        iconBg: '#EFF6FF',
                        iconFg: '#2563EB',
                        label: 'Net Profit',
                        valueExpr: expression(kes(netTodayExpr)),
                        valueColor: expression(`@{${netTodayExpr} >= 0 ? '${C.primary}' : '${C.danger}'}`),
                      }),
                    ],
                  }),
                  box({
                    orientation: 'horizontal',
                    width: matchParent(),
                    margins: { top: 8 },
                    items: [
                      statTile({
                        iconName: 'cash',
                        iconBg: '#FEF3C7',
                        iconFg: C.amberInk,
                        label: 'Cash',
                        valueExpr: expression(kes('user.cash_today')),
                        valueColor: C.amberInk,
                        bg: C.amberSoft,
                        stroke: C.amberLine,
                        margins: { right: 8 },
                      }),
                      statTile({
                        iconName: 'payment',
                        iconBg: '#D1FAE5',
                        iconFg: C.onTint,
                        label: 'M-Pesa',
                        valueExpr: expression(kes('user.mpesa_today')),
                        valueColor: C.onTint,
                        bg: C.tint,
                        stroke: '#A7F3D0',
                      }),
                    ],
                  }),
                  quickActions,
                  card({
                    radius: 14,
                    margins: { top: 12 },
                    paddings: { left: 14, right: 14, top: 12, bottom: 12 },
                    items: [
                      box({
                        orientation: 'horizontal',
                        width: matchParent(),
                        content_alignment_vertical: 'center',
                        items: [
                          icon('location', C.primary, 16, { right: 8 }),
                          txt({
                            width: weighted(1),
                            text: expression(
                              "@{'Top routes saved: ' + toString(toInteger(user.top_routes_count)) + ' ready in Trip'}",
                            ),
                            font_size: 12,
                            font_weight: 'medium',
                            text_color: C.body,
                          }),
                        ],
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
})
