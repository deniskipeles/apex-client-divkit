import {
  DivGallery,
  DivSolidBackground,
  DivText,
  NumberVariable,
  StringVariable,
  divCard,
  expression,
  matchParent,
  weighted,
} from '@divkitframework/jsonbuilder'
import { dateInput } from '../../../core/kit/custom.ts'
import { pickDay } from '../../../core/kit/actions.ts'
import { completedSalesQuery, expensesListQuery } from '../queries.ts'
import {
  container,
  filterPill,
  formInput,
  headerBar,
  kpiCard,
  listBlock,
  palette,
  refreshAllActionSet,
  rowDayExpr,
  sectionLabel,
  setVar,
  statusBadge,
  todayAction,
} from './shared.ts'
import { scrollPanel } from '../../../core/kit/div.ts'

const variables = [
  new StringVariable({ name: 'kinyozi.status', value: 'Chair queue ready' }),
  new StringVariable({ name: 'kinyozi.today', value: '' }),
  new StringVariable({ name: 'kinyozi.sales_filter', value: 'All' }),
  new StringVariable({ name: 'kinyozi.sales_json', value: '[]' }),
  new NumberVariable({ name: 'kinyozi.sales_count', value: 0 }),
  new NumberVariable({ name: 'kinyozi.completed_count', value: 0 }),
  new NumberVariable({ name: 'kinyozi.completed_total', value: 0 }),
  new NumberVariable({ name: 'kinyozi.today_total', value: 0 }),
  new NumberVariable({ name: 'kinyozi.today_count', value: 0 }),
  new NumberVariable({ name: 'kinyozi.total_mpesa', value: 0 }),
  new NumberVariable({ name: 'kinyozi.total_cash', value: 0 }),
  new NumberVariable({ name: 'kinyozi.total_card', value: 0 }),
  new NumberVariable({ name: 'kinyozi.count_mpesa', value: 0 }),
  new NumberVariable({ name: 'kinyozi.count_cash', value: 0 }),
  new NumberVariable({ name: 'kinyozi.count_card', value: 0 }),
  new StringVariable({ name: 'kinyozi.expenses_json', value: '[]' }),
  new NumberVariable({ name: 'kinyozi.expenses_count', value: 0 }),
  new StringVariable({ name: 'kinyozi.expense_categories_json', value: '[]' }),
  new StringVariable({ name: 'kinyozi.show_expense_modal', value: 'closed' }),
  new StringVariable({ name: 'kinyozi.form_expense_category', value: 'Blades' }),
  new StringVariable({ name: 'kinyozi.form_expense_amount', value: '' }),
  new StringVariable({ name: 'kinyozi.form_expense_note', value: '' }),
  new StringVariable({ name: 'kinyozi.form_expense_date', value: '' }),
  new StringVariable({ name: 'kinyozi.form_expense_date_label', value: '' }),
  new StringVariable({ name: 'kinyozi.expense_errors', value: '' }),
  new StringVariable({ name: 'user.engine_error', value: '' }),
]

const salesQueryAction = (logId: string, method?: 'M-Pesa' | 'Cash' | 'Card') => ({
  log_id: logId,
  url: 'local-db://op/db.query',
  payload: {
    ...completedSalesQuery(method),
    output: { _json: 'kinyozi.sales_json', _count: 'kinyozi.sales_count' },
  },
})

const methodBadge = statusBadge(
  expression('@{item.payment_method}'),
  expression(
    `@{item.payment_method == 'M-Pesa' ? '${palette.greenSoft}' : (item.payment_method == 'Cash' ? '${palette.blueSoft}' : '${palette.amberSoft}')}`,
  ),
  expression(
    `@{item.payment_method == 'M-Pesa' ? '${palette.green}' : (item.payment_method == 'Cash' ? '${palette.blue}' : '${palette.amber}')}`,
  ),
)

const saleRow = container({
  orientation: 'horizontal',
  width: matchParent(),
  background: [new DivSolidBackground({ color: palette.card })],
  border: { corner_radius: 12, stroke: { color: palette.border, width: 1 } },
  paddings: { top: 10, bottom: 10, left: 12, right: 12 },
  content_alignment_vertical: 'center',
  items: [
    container({
      orientation: 'vertical',
      width: weighted(1),
      margins: { right: 8 },
      items: [
        new DivText({
          text: expression("@{item.client_name + ' • ' + item.service_name}" ),
          font_size: 13,
          font_weight: 'bold',
          text_color: palette.text,
          max_lines: 1,
        }),
        new DivText({
          text: expression(`@{item.barber_name + ' • ' + ${rowDayExpr('service_date')} + ' • commission KES ' + toString(item.commission_amount)}`),
          font_size: 11,
          text_color: palette.muted,
          margins: { top: 2 },
          max_lines: 1,
        }),
      ],
    }),
    container({
      orientation: 'vertical',
      width: { type: 'wrap_content' },
      content_alignment_horizontal: 'end',
      items: [
        new DivText({
          text: expression("@{'KES ' + toString(item.price)}"),
          font_size: 13,
          font_weight: 'bold',
          text_color: palette.ink,
          text_alignment_horizontal: 'right',
        }),
        container({ margins: { top: 3 }, items: [methodBadge] }),
      ],
    }),
  ],
})

const expenseRow = container({
  orientation: 'horizontal',
  width: matchParent(),
  background: [new DivSolidBackground({ color: palette.card })],
  border: { corner_radius: 12, stroke: { color: palette.border, width: 1 } },
  paddings: { top: 10, bottom: 10, left: 12, right: 12 },
  content_alignment_vertical: 'center',
  items: [
    container({
      orientation: 'vertical',
      width: weighted(1),
      margins: { right: 8 },
      items: [
        new DivText({
          text: expression(`@{item.category + ' · ' + ${rowDayExpr('expense_date')}}`),
          font_size: 13,
          font_weight: 'bold',
          text_color: palette.text,
          max_lines: 1,
        }),
        new DivText({
          text: expression("@{item.note == '' ? 'No note' : item.note}"),
          font_size: 11,
          text_color: palette.muted,
          margins: { top: 2 },
          max_lines: 1,
        }),
      ],
    }),
    new DivText({
      text: expression("@{'-KES ' + toString(item.amount)}"),
      font_size: 13,
      font_weight: 'bold',
      text_color: palette.red,
      width: { type: 'wrap_content' },
    }),
  ],
})

const categoryRow = container({
  orientation: 'horizontal',
  width: matchParent(),
  background: [new DivSolidBackground({ color: palette.page })],
  border: { corner_radius: 10, stroke: { color: palette.border, width: 1 } },
  paddings: { top: 8, bottom: 8, left: 10, right: 10 },
  content_alignment_vertical: 'center',
  items: [
    new DivText({
      text: expression('@{item.category}'),
      font_size: 12,
      font_weight: 'bold',
      text_color: palette.text,
      width: weighted(1),
      max_lines: 1,
    }),
    new DivText({
      text: expression("@{'KES ' + toString(toInteger(item.total))}" ),
      font_size: 12,
      font_weight: 'bold',
      text_color: palette.red,
      width: { type: 'wrap_content' },
    }),
  ],
})

const expenseModal = container({
  orientation: 'vertical',
  width: matchParent(),
  height: matchParent(),
  background: [new DivSolidBackground({ color: '#990F172A' })],
  content_alignment_horizontal: 'center',
  content_alignment_vertical: 'center',
  paddings: { left: 16, right: 16, top: 18, bottom: 18 },
  visibility: expression("@{kinyozi.show_expense_modal == 'open' ? 'visible' : 'gone'}"),
  actions: [{ log_id: 'exp_scrim_noop', url: 'app://noop' }],
  items: [
    scrollPanel({
      orientation: 'vertical',
      width: matchParent(),
      background: [new DivSolidBackground({ color: palette.card })],
      border: { corner_radius: 18 },
      paddings: { top: 16, bottom: 16, left: 14, right: 14 },
      actions: [{ log_id: 'exp_panel_noop', url: 'app://noop' }],
      items: [
        new DivText({ text: 'Log Expense', font_size: 17, font_weight: 'bold', text_color: palette.text, margins: { bottom: 10 } }),
        sectionLabel('CATEGORY', { bottom: 4 }),
        container({
          orientation: 'horizontal',
          width: matchParent(),
          items: [
            filterPill('exp_cat', 'kinyozi.form_expense_category', 'Blades', 'Blades'),
            container({ width: { type: 'fixed', value: 6 } }),
            filterPill('exp_cat', 'kinyozi.form_expense_category', 'Supplies', 'Supplies'),
          ],
        }),
        container({
          orientation: 'horizontal',
          width: matchParent(),
          margins: { top: 6 },
          items: [
            filterPill('exp_cat', 'kinyozi.form_expense_category', 'Utilities', 'Utilities'),
            container({ width: { type: 'fixed', value: 6 } }),
            filterPill('exp_cat', 'kinyozi.form_expense_category', 'Rent', 'Rent'),
          ],
        }),
        sectionLabel('AMOUNT (KES)', { top: 10, bottom: 4 }),
        formInput('in_exp_amount', 'kinyozi.form_expense_amount', '200', 'number'),
        sectionLabel('NOTE', { top: 10, bottom: 4 }),
        formInput('in_exp_note', 'kinyozi.form_expense_note', 'e.g. Razor blades'),
        sectionLabel('DATE PAID', { top: 10, bottom: 4 }),
        dateInput({
          variable: 'kinyozi.form_expense_date',
          id: 'in_exp_date',
          placeholder: 'Pick the day paid',
          on_change: pickDay('kinyozi.form_expense_date', 'kinyozi.form_expense_date_label'),
          width: matchParent(),
        }),
        container({
          orientation: 'horizontal',
          width: matchParent(),
          margins: { top: 6 },
          content_alignment_vertical: 'center',
          items: [
            new DivText({
              text: expression("@{kinyozi.form_expense_date_label != '' ? kinyozi.form_expense_date_label : 'No day picked yet'}"),
              font_size: 12,
              text_color: '#475569',
              width: weighted(1),
            }),
            container({
              width: { type: 'wrap_content' },
              height: { type: 'fixed', value: 30 },
              paddings: { left: 12, right: 12 },
              background: [new DivSolidBackground({ color: palette.blueSoft })],
              border: { corner_radius: 8, stroke: { color: '#BFDBFE', width: 1 } },
              content_alignment_horizontal: 'center',
              content_alignment_vertical: 'center',
              actions: [todayAction('exp_today')],
              items: [new DivText({ text: 'Today', font_size: 11, font_weight: 'bold', text_color: palette.blue })],
            }),
          ],
        }),
        new DivText({
          text: expression('@{kinyozi.expense_errors}'),
          font_size: 11,
          text_color: palette.red,
          margins: { top: 8 },
          visibility: expression("@{kinyozi.expense_errors != '' && kinyozi.expense_errors != '{}' ? 'visible' : 'gone'}"),
        }),
        container({
          orientation: 'horizontal',
          width: matchParent(),
          margins: { top: 14 },
          items: [
            container({
              width: weighted(1),
              height: { type: 'fixed', value: 42 },
              background: [new DivSolidBackground({ color: '#F1F5F9' })],
              border: { corner_radius: 10 },
              content_alignment_horizontal: 'center',
              content_alignment_vertical: 'center',
              actions: [setVar('close_exp_modal', 'kinyozi.show_expense_modal', 'closed')],
              items: [
                new DivText({
                  text: 'Cancel',
                  font_size: 13,
                  font_weight: 'bold',
                  text_color: '#475569',
                  width: matchParent(),
                  text_alignment_horizontal: 'center',
                }),
              ],
            }),
            container({ width: { type: 'fixed', value: 10 } }),
            container({
              width: weighted(1),
              height: { type: 'fixed', value: 42 },
              background: [new DivSolidBackground({ color: palette.ink })],
              border: { corner_radius: 10 },
              content_alignment_horizontal: 'center',
              content_alignment_vertical: 'center',
              actions: [
                {
                  log_id: 'exp_save',
                  url: 'local-db://op/db.upsert',
                  payload: {
                    collection: 'expenses',
                    id: '',
                    data: {
                      category: '@{kinyozi.form_expense_category}',
                      amount: '@{toInteger(kinyozi.form_expense_amount)}',
                      note: '@{kinyozi.form_expense_note}',
                      expense_date: "@{kinyozi.form_expense_date != '' ? kinyozi.form_expense_date : kinyozi.today}",
                      expense_date_label: "@{kinyozi.form_expense_date_label != '' ? kinyozi.form_expense_date_label : format_date(now(), 'dd MMM yyyy')}",
                    },
                    output: { errors_json: 'kinyozi.expense_errors' },
                  },
                },
                setVar(
                  'exp_saved_msg',
                  'kinyozi.status',
                  expression("@{'Logged ' + kinyozi.form_expense_category + ' KES ' + kinyozi.form_expense_amount}"),
                ),
                ...refreshAllActionSet('exp_saved'),
                setVar(
                  'exp_close',
                  'kinyozi.show_expense_modal',
                  expression("@{kinyozi.form_expense_amount != '' ? 'closed' : 'open'}"),
                ),
              ],
              items: [
                new DivText({
                  text: 'Save Expense',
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

const logExpenseButton = container({
  width: { type: 'wrap_content' },
  background: [new DivSolidBackground({ color: palette.red })],
  border: { corner_radius: 10 },
  paddings: { left: 12, right: 12, top: 8, bottom: 8 },
  actions: [todayAction('exp_open_today'), setVar('exp_open', 'kinyozi.show_expense_modal', 'open')],
  items: [new DivText({ text: '+ Expense', font_size: 13, font_weight: 'bold', text_color: '#FFFFFF' })],
})

export const salesCard = divCard({}, {
  log_id: 'kinyozi_sales_card',
  variables,
  states: [
    {
      state_id: 0,
      div: container({
        orientation: 'overlap',
        width: matchParent(),
        height: matchParent(),
        items: [
          container({
            orientation: 'vertical',
            width: matchParent(),
            height: matchParent(),
            background: [new DivSolidBackground({ color: palette.page })],
            items: [
              headerBar(
                'Sales & Expenses',
                expression("@{toString(toInteger(kinyozi.completed_count)) + ' settled cuts · ' + kinyozi.status}"),
                logExpenseButton,
              ),
              new DivGallery({
                orientation: 'vertical',
                width: matchParent(),
                height: weighted(1),
                paddings: { top: 12, bottom: 14, left: 12, right: 12 },
                items: [
                  container({
                    orientation: 'horizontal',
                    width: matchParent(),
                    margins: { bottom: 10 },
                    items: [
                      kpiCard(
                        'SETTLED',
                        expression("@{'KES ' + toString(toInteger(kinyozi.completed_total))}"),
                        palette.ink,
                        palette.ink,
                        palette.border,
                      ),
                      container({ width: { type: 'fixed', value: 10 } }),
                      kpiCard(
                        'TODAY',
                        expression("@{'KES ' + toString(toInteger(kinyozi.today_total))}"),
                        palette.green,
                        palette.green,
                        palette.greenSoft,
                      ),
                    ],
                  }),
                  container({
                    orientation: 'horizontal',
                    width: matchParent(),
                    margins: { bottom: 12 },
                    items: [
                      kpiCard(
                        'M-PESA',
                        expression("@{'KES ' + toString(toInteger(kinyozi.total_mpesa))}"),
                        palette.green,
                        palette.ink,
                        palette.greenSoft,
                      ),
                      container({ width: { type: 'fixed', value: 8 } }),
                      kpiCard(
                        'CASH',
                        expression("@{'KES ' + toString(toInteger(kinyozi.total_cash))}"),
                        palette.blue,
                        palette.ink,
                        '#BFDBFE',
                      ),
                      container({ width: { type: 'fixed', value: 8 } }),
                      kpiCard(
                        'CARD',
                        expression("@{'KES ' + toString(toInteger(kinyozi.total_card))}"),
                        palette.amber,
                        palette.ink,
                        palette.amberSoft,
                      ),
                    ],
                  }),
                  container({
                    orientation: 'horizontal',
                    width: matchParent(),
                    margins: { bottom: 10 },
                    items: [
                      filterPill('sales_f', 'kinyozi.sales_filter', 'All', 'All', salesQueryAction('sales_q_all')),
                      container({ width: { type: 'fixed', value: 6 } }),
                      filterPill('sales_f', 'kinyozi.sales_filter', 'M-Pesa', 'M-Pesa', salesQueryAction('sales_q_mpesa', 'M-Pesa')),
                      container({ width: { type: 'fixed', value: 6 } }),
                      filterPill('sales_f', 'kinyozi.sales_filter', 'Cash', 'Cash', salesQueryAction('sales_q_cash', 'Cash')),
                      container({ width: { type: 'fixed', value: 6 } }),
                      filterPill('sales_f', 'kinyozi.sales_filter', 'Card', 'Card', salesQueryAction('sales_q_card', 'Card')),
                    ],
                  }),
                  new DivText({
                    text: expression('COMPLETED CUTS (@{toInteger(kinyozi.sales_count)})'),
                    font_size: 11,
                    font_weight: 'bold',
                    text_color: palette.muted,
                    margins: { bottom: 8 },
                  }),
                  listBlock('kinyozi.sales_json', saleRow, 8, 'No settled cuts for this filter'),
                  container({
                    orientation: 'horizontal',
                    width: matchParent(),
                    content_alignment_vertical: 'center',
                    margins: { top: 16, bottom: 8 },
                    items: [
                      new DivText({
                        text: expression('EXPENSES (@{toInteger(kinyozi.expenses_count)})'),
                        font_size: 11,
                        font_weight: 'bold',
                        text_color: palette.muted,
                        width: weighted(1),
                      }),
                      container({
                        width: { type: 'wrap_content' },
                        height: { type: 'fixed', value: 30 },
                        paddings: { left: 12, right: 12 },
                        background: [new DivSolidBackground({ color: palette.card })],
                        border: { corner_radius: 8, stroke: { color: palette.border, width: 1 } },
                        content_alignment_horizontal: 'center',
                        content_alignment_vertical: 'center',
                        actions: [
                          {
                            log_id: 'sales_refresh',
                            url: 'local-db://op/db.query',
                            payload: { ...expensesListQuery(), output: { _json: 'kinyozi.expenses_json', _count: 'kinyozi.expenses_count' } },
                          },
                          setVar('sales_refresh_msg', 'kinyozi.status', 'Sales and expenses refreshed'),
                        ],
                        items: [new DivText({ text: 'Refresh', font_size: 11, font_weight: 'bold', text_color: palette.ink })],
                      }),
                    ],
                  }),
                  listBlock('kinyozi.expenses_json', expenseRow, 8, 'No expenses logged for this shop'),
                  new DivText({
                    text: 'SPEND BY CATEGORY',
                    font_size: 11,
                    font_weight: 'bold',
                    text_color: palette.muted,
                    margins: { top: 14, bottom: 8 },
                  }),
                  listBlock('kinyozi.expense_categories_json', categoryRow, 6, 'Nothing spent yet'),
                ],
              }),
            ],
          }),
          expenseModal,
        ],
      }),
    },
  ],
})
