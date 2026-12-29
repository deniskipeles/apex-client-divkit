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
import { type ExpenseCategory } from '../queries.ts'
import {
  C,
  box,
  card,
  earnTodayExpr,
  expTotalExpr,
  headerPill,
  icon,
  kes,
  listBlock,
  netTodayExpr,
  refreshExpensesActions,
  sectionHeader,
  solid,
  stampExpr,
  todayExpr,
  txt,
} from './shared.ts'

const EXPENSES: Array<{ key: ExpenseCategory; iconName: string; name: string; adds: number[] }> = [
  { key: 'fuel', iconName: 'fuel', name: 'Fuel', adds: [100, 200, 500] },
  { key: 'oil', iconName: 'build', name: 'Oil Change', adds: [50, 100, 200] },
  { key: 'repair', iconName: 'handyman', name: 'Repair', adds: [100, 200, 500] },
  { key: 'other', iconName: 'receipt_short', name: 'Other', adds: [50, 100, 200] },
]

const variables = [
  new StringVariable({ name: 'user.today', value: '' }),
  new NumberVariable({ name: 'user.cash_today', value: 0 }),
  new NumberVariable({ name: 'user.mpesa_today', value: 0 }),
  new NumberVariable({ name: 'user.exp_fuel', value: 0 }),
  new NumberVariable({ name: 'user.exp_oil', value: 0 }),
  new NumberVariable({ name: 'user.exp_repair', value: 0 }),
  new NumberVariable({ name: 'user.exp_other', value: 0 }),
  new StringVariable({ name: 'user.expenses_json', value: '[]' }),
  new NumberVariable({ name: 'user.expenses_count', value: 0 }),
]

const expenseCategoryCard = (e: (typeof EXPENSES)[number]) =>
  card({
    margins: { bottom: 10 },
    items: [
      box({
        orientation: 'horizontal',
        width: matchParent(),
        content_alignment_vertical: 'center',
        items: [
          box({
            width: fixed(34),
            height: fixed(34),
            background: [solid(C.amberSoft)],
            border: { corner_radius: 10 },
            content_alignment_horizontal: 'center',
            content_alignment_vertical: 'center',
            margins: { right: 10 },
            items: [icon(e.iconName, C.amberInk, 18)],
          }),
          txt({ width: weighted(1), text: e.name, font_size: 15, font_weight: 'bold', text_color: C.ink }),
          txt({
            width: wrapContent(),
            text: expression(kes(`user.exp_${e.key}`)),
            font_size: 16,
            font_weight: 'bold',
            text_color: C.ink,
          }),
        ],
      }),
      box({
        orientation: 'horizontal',
        width: matchParent(),
        margins: { top: 12 },
        items: e.adds.map((amount, k) =>
          box({
            width: weighted(1),
            height: fixed(38),
            background: [solid(C.chipBg)],
            border: { corner_radius: 10, stroke: { color: C.line, width: 1 } },
            content_alignment_horizontal: 'center',
            content_alignment_vertical: 'center',
            margins: k === e.adds.length - 1 ? undefined : { right: 6 },
            actions: [
              {
                log_id: `add_exp_${e.key}_${amount}`,
                url: 'local-db://op/db.insert',
                payload: {
                  collection: 'expenses',
                  data: {
                    category: e.key,
                    category_label: e.name,
                    amount,
                    note: `Quick add KES ${amount}`,
                    expense_date: todayExpr,
                    created_at: stampExpr,
                  },
                },
              },
              ...refreshExpensesActions(`exp_${e.key}_${amount}`),
            ],
            items: [
              txt({
                width: wrapContent(),
                text: `+${amount}`,
                font_size: 12,
                font_weight: 'bold',
                text_color: C.body,
              }),
            ],
          }),
        ),
      }),
    ],
  })

const expenseRowCard = box({
  orientation: 'horizontal',
  width: matchParent(),
  background: [solid(C.surface)],
  border: { corner_radius: 12, stroke: { color: C.line, width: 1 } },
  paddings: { left: 12, right: 12, top: 10, bottom: 10 },
  content_alignment_vertical: 'center',
  items: [
    box({
      width: fixed(32),
      height: fixed(32),
      background: [solid(C.amberSoft)],
      border: { corner_radius: 8 },
      content_alignment_horizontal: 'center',
      content_alignment_vertical: 'center',
      margins: { right: 10 },
      items: [icon('receipt', C.amberInk, 16)],
    }),
    box({
      orientation: 'vertical',
      width: weighted(1),
      margins: { right: 8 },
      items: [
        txt({
          text: expression('@{item.category_label}'),
          font_size: 13,
          font_weight: 'bold',
          text_color: C.ink,
          max_lines: 1,
        }),
        txt({
          text: expression('@{item.created_at}'),
          font_size: 11,
          text_color: C.muted,
          margins: { top: 2 },
          max_lines: 1,
        }),
      ],
    }),
    txt({
      width: wrapContent(),
      // `item.amount` arrives as an integer DivKit value; widen before toInteger.
      text: expression("@{'KES ' + toString(toInteger(item.amount + 0.0))}"),
      font_size: 13,
      font_weight: 'bold',
      text_color: C.danger,
      margins: { right: 8 },
    }),
    box({
      width: fixed(28),
      height: fixed(28),
      background: [solid(C.dangerTint)],
      border: { corner_radius: 8 },
      content_alignment_horizontal: 'center',
      content_alignment_vertical: 'center',
      actions: [
        {
          log_id: 'delete_exp_row',
          url: 'local-db://op/db.delete',
          payload: { collection: 'expenses', id: '@{item.id}' },
        },
        ...refreshExpensesActions('after_del_exp'),
      ],
      items: [icon('delete', C.danger, 15)],
    }),
  ],
})

const totalsCard = card({
  items: [
    txt({ text: 'SUMMARY', font_size: 10, font_weight: 'bold', letter_spacing: 1, text_color: C.faint }),
    box({
      orientation: 'horizontal',
      width: matchParent(),
      margins: { top: 10 },
      items: [
        txt({ width: weighted(1), text: 'Gross earnings', font_size: 14, text_color: C.body }),
        txt({
          width: wrapContent(),
          text: expression(kes(earnTodayExpr)),
          font_size: 14,
          font_weight: 'bold',
          text_color: C.ink,
        }),
      ],
    }),
    box({
      orientation: 'horizontal',
      width: matchParent(),
      margins: { top: 6 },
      items: [
        txt({ width: weighted(1), text: 'Total expenses', font_size: 14, text_color: C.body }),
        txt({
          width: wrapContent(),
          text: expression(kes(expTotalExpr)),
          font_size: 14,
          font_weight: 'bold',
          text_color: C.danger,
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
        txt({ width: weighted(1), text: 'Net profit', font_size: 15, font_weight: 'bold', text_color: C.muted }),
        txt({
          width: wrapContent(),
          text: expression(kes(netTodayExpr)),
          font_size: 18,
          font_weight: 'bold',
          text_color: expression(`@{${netTodayExpr} >= 0 ? '${C.primary}' : '${C.danger}'}`),
        }),
      ],
    }),
  ],
})

export const expensesCard = divCard({}, {
  log_id: 'boda_expenses_card',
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
            'Expenses',
            headerPill(expression(kes(expTotalExpr)), 'fuel', C.dangerTint, C.danger),
          ),
          new DivGallery({
            orientation: 'vertical',
            width: matchParent(),
            height: weighted(1),
            paddings: { left: 16, right: 16, top: 14, bottom: 18 },
            items: [
              ...EXPENSES.map(expenseCategoryCard),
              totalsCard,
              txt({
                text: 'RECENT ENTRIES',
                font_size: 10,
                font_weight: 'bold',
                letter_spacing: 1,
                text_color: C.faint,
                margins: { top: 14, bottom: 8 },
              }),
              listBlock('user.expenses_json', expenseRowCard, 8, 'No expenses logged today'),
            ],
          }),
        ],
      }),
    },
  ],
})