import {
  BooleanValue,
  DivActionSetVariable,
  DivContainer,
  DivImage,
  DivSolidBackground,
  DivText,
  NumberValue,
  StringValue,
  expression,
  matchParent,
  weighted,
} from '@divkitframework/jsonbuilder'
import { dateAction } from '../../../core/kit/actions.ts'
import { jsonList } from '../../../core/kit/custom.ts'
import {
  barbersListQuery,
  bookableServicesQuery,
  completedSalesQuery,
  expensesByCategoryQuery,
  expensesListQuery,
  onDutyBarbersQuery,
  paymentMethodTotal,
  queueListQuery,
  queueSummaryQuery,
  servicesListQuery,
} from '../queries.ts'

/** Charcoal chrome, amber accent: the barbershop palette, not the terminal's. */
/**
 * A row's date as the operator reads it (`23 Dec 2026`), falling back to the stored ISO for a row
 * written before the label existed. The ISO sibling keeps sorting and the "today" filter honest.
 */
export const rowDayExpr = (field: string): string =>
  `(item.${field}_label != '' ? item.${field}_label : item.${field})`

export const palette = {
  ink: '#111827',
  inkSoft: '#1F2937',
  amber: '#D97706',
  amberSoft: '#FEF3C7',
  page: '#F8FAFC',
  card: '#FFFFFF',
  border: '#E2E8F0',
  text: '#0F172A',
  muted: '#64748B',
  green: '#059669',
  greenSoft: '#DCFCE7',
  red: '#DC2626',
  redSoft: '#FEE2E2',
  blue: '#2563EB',
  blueSoft: '#EFF6FF',
}

export const container = (props: any) => new DivContainer(props as any)

export const setVar = (
  logId: string,
  variable_name: string,
  value: any,
  valueType: 'string' | 'number' | 'boolean' = 'string',
) => ({
  log_id: logId,
  typed: new DivActionSetVariable({
    variable_name,
    value:
      valueType === 'boolean'
        ? new BooleanValue({ value })
        : valueType === 'number'
          ? new NumberValue({ value })
          : new StringValue({ value }),
  }),
})

export function listBlock(dataVar: string, rowCard: any, spacing: number, emptyText: string) {
  const node = jsonList({ dataVar, rowCard, emptyText })
  ;(node.custom_props as Record<string, unknown>).item_spacing = spacing
  return node
}

export function formInput(
  id: string,
  textVar: string,
  hint: string,
  keyboardType = 'single_line_text',
  widthSpec: any = matchParent(),
  onBlur?: any[],
): any {
  return {
    type: 'input',
    id,
    text_variable: textVar,
    hint_text: hint,
    hint_color: '#94A3B8',
    text_color: palette.text,
    font_size: 14,
    keyboard_type: keyboardType,
    native_interface: { color: '#00000000' },
    width: widthSpec,
    paddings: { top: 10, bottom: 10, left: 12, right: 12 },
    background: [{ type: 'solid', color: palette.page }],
    border: { corner_radius: 10, stroke: { color: '#CBD5E1', width: 1 } },
    ...(onBlur ? { focus: { on_blur: onBlur } } : {}),
  }
}

export const icon = (name: string, color: any, size = 18, margins?: any) =>
  new DivImage({
    image_url: `icons://native/${name}`,
    tint_color: color,
    width: { type: 'fixed', value: size },
    height: { type: 'fixed', value: size },
    ...(margins ? { margins } : {}),
  } as any)

export function headerBar(title: any, subtitleExpr: any, rightContent?: any) {
  return container({
    orientation: 'horizontal',
    width: matchParent(),
    paddings: { top: 26, bottom: 14, left: 14, right: 14 },
    background: [new DivSolidBackground({ color: palette.ink })],
    content_alignment_vertical: 'center',
    items: [
      container({
        orientation: 'vertical',
        width: weighted(1),
        margins: { right: 8 },
        items: [
          new DivText({ text: title, font_size: 19, font_weight: 'bold', text_color: '#FFFFFF', max_lines: 1 }),
          new DivText({ text: subtitleExpr, font_size: 12, text_color: '#FCD34D', margins: { top: 2 }, max_lines: 1 }),
        ],
      }),
      ...(rightContent ? [rightContent] : []),
    ],
  })
}

export function kpiCard(
  label: string,
  valueExpr: any,
  labelColor = palette.muted,
  valueColor = palette.text,
  borderColor = palette.border,
) {
  return container({
    orientation: 'vertical',
    width: weighted(1),
    background: [new DivSolidBackground({ color: palette.card })],
    border: { corner_radius: 12, stroke: { color: borderColor, width: 1 } },
    paddings: { top: 10, bottom: 10, left: 12, right: 12 },
    items: [
      new DivText({ text: label, font_size: 10, font_weight: 'bold', text_color: labelColor, max_lines: 1 }),
      new DivText({
        text: valueExpr,
        font_size: 16,
        font_weight: 'bold',
        text_color: valueColor,
        margins: { top: 3 },
        max_lines: 1,
      }),
    ],
  })
}

export function filterPill(logPrefix: string, varName: string, label: string, value: string, queryAction?: any) {
  return container({
    width: weighted(1),
    height: { type: 'fixed', value: 34 },
    border: {
      corner_radius: 8,
      stroke: { color: expression(`@{${varName} == '${value}' ? '${palette.ink}' : '${palette.border}'}`), width: 1 },
    },
    background: [{ type: 'solid', color: expression(`@{${varName} == '${value}' ? '${palette.ink}' : '${palette.card}'}`) }],
    content_alignment_horizontal: 'center',
    content_alignment_vertical: 'center',
    actions: [setVar(`${logPrefix}_${value}`, varName, value), ...(queryAction ? [queryAction] : [])],
    items: [
      new DivText({
        text: label,
        font_size: 11,
        font_weight: 'bold',
        width: matchParent(),
        text_color: expression(`@{${varName} == '${value}' ? '#FFFFFF' : '${palette.muted}'}`),
        text_alignment_horizontal: 'center',
        max_lines: 1,
      }),
    ],
  })
}

export const statusBadge = (textExpr: any, bgExpr: any, fgExpr: any) =>
  container({
    width: { type: 'wrap_content' },
    border: { corner_radius: 6 },
    paddings: { left: 8, right: 8, top: 3, bottom: 3 },
    background: [{ type: 'solid', color: bgExpr }],
    items: [
      new DivText({
        text: textExpr,
        font_size: 10,
        font_weight: 'bold',
        width: { type: 'wrap_content' },
        text_color: fgExpr,
      }),
    ],
  })

export const sectionLabel = (text: string, margins: any = { top: 14, bottom: 6 }) =>
  new DivText({ text, font_size: 10, font_weight: 'bold', text_color: palette.muted, margins })

/** Saves at the top of every refresh: the KPI filter and the "today" stamp both read the clock. */
export const todayAction = (logId: string) => ({
  ...dateAction('now', { format: 'yyyy-MM-dd', out: 'kinyozi.today' }),
  log_id: logId,
})

const queryAction = (logId: string, payload: Record<string, unknown>, output: Record<string, string>) => ({
  log_id: logId,
  url: 'local-db://op/db.query',
  payload: { ...payload, output },
})

/**
 * Everything every tab reads. A tab switch, a save or a settled cut all end with this set, so the
 * queue, the catalog, the settled tiles and the expenses never disagree on screen.
 */
export const refreshAllActionSet = (prefix: string) => [
  todayAction(`${prefix}_today`),
  queryAction(`${prefix}_summary`, queueSummaryQuery(), {
    waiting_count: 'kinyozi.waiting_count',
    in_chair_count: 'kinyozi.in_chair_count',
    completed_count: 'kinyozi.completed_count',
    completed_total: 'kinyozi.completed_total',
    today_total: 'kinyozi.today_total',
    today_count: 'kinyozi.today_count',
    available_barbers: 'kinyozi.available_barbers',
  }),
  queryAction(`${prefix}_queue`, queueListQuery(), {
    _json: 'kinyozi.queue_json',
    _count: 'kinyozi.queue_count',
  }),
  queryAction(`${prefix}_services`, servicesListQuery(), {
    _json: 'kinyozi.services_json',
    _count: 'kinyozi.services_count',
  }),
  queryAction(`${prefix}_bookable`, bookableServicesQuery(), { _json: 'kinyozi.bookable_services_json' }),
  queryAction(`${prefix}_on_duty`, onDutyBarbersQuery(), { _json: 'kinyozi.on_duty_barbers_json' }),
  queryAction(`${prefix}_barbers`, barbersListQuery(), {
    _json: 'kinyozi.barbers_json',
    _count: 'kinyozi.barbers_count',
  }),
  queryAction(`${prefix}_sales`, completedSalesQuery(), {
    _json: 'kinyozi.sales_json',
    _count: 'kinyozi.sales_count',
  }),
  queryAction(`${prefix}_mpesa`, paymentMethodTotal('M-Pesa'), {
    total: 'kinyozi.total_mpesa',
    ticket_count: 'kinyozi.count_mpesa',
  }),
  queryAction(`${prefix}_cash`, paymentMethodTotal('Cash'), {
    total: 'kinyozi.total_cash',
    ticket_count: 'kinyozi.count_cash',
  }),
  queryAction(`${prefix}_card`, paymentMethodTotal('Card'), {
    total: 'kinyozi.total_card',
    ticket_count: 'kinyozi.count_card',
  }),
  queryAction(`${prefix}_expenses`, expensesListQuery(), {
    _json: 'kinyozi.expenses_json',
    _count: 'kinyozi.expenses_count',
  }),
  queryAction(`${prefix}_expense_categories`, expensesByCategoryQuery(), {
    _json: 'kinyozi.expense_categories_json',
  }),
]

/** The settled tiles only: a completed cut does not touch the catalog or the roster. */
export const refreshSettledActionSet = (prefix: string) => [
  queryAction(`${prefix}_summary`, queueSummaryQuery(), {
    waiting_count: 'kinyozi.waiting_count',
    in_chair_count: 'kinyozi.in_chair_count',
    completed_count: 'kinyozi.completed_count',
    completed_total: 'kinyozi.completed_total',
    today_total: 'kinyozi.today_total',
    today_count: 'kinyozi.today_count',
    available_barbers: 'kinyozi.available_barbers',
  }),
  queryAction(`${prefix}_queue`, queueListQuery(), {
    _json: 'kinyozi.queue_json',
    _count: 'kinyozi.queue_count',
  }),
  queryAction(`${prefix}_sales`, completedSalesQuery(), {
    _json: 'kinyozi.sales_json',
    _count: 'kinyozi.sales_count',
  }),
  queryAction(`${prefix}_mpesa`, paymentMethodTotal('M-Pesa'), {
    total: 'kinyozi.total_mpesa',
    ticket_count: 'kinyozi.count_mpesa',
  }),
  queryAction(`${prefix}_cash`, paymentMethodTotal('Cash'), {
    total: 'kinyozi.total_cash',
    ticket_count: 'kinyozi.count_cash',
  }),
  queryAction(`${prefix}_card`, paymentMethodTotal('Card'), {
    total: 'kinyozi.total_card',
    ticket_count: 'kinyozi.count_card',
  }),
]
