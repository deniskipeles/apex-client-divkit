import {
  BooleanValue,
  DivActionSetVariable,
  DivContainer,
  DivImage,
  DivSolidBackground,
  DivText,
  IntegerValue,
  NumberValue,
  StringValue,
  expression,
  fixed,
  matchParent,
  weighted,
  wrapContent,
} from '@divkitframework/jsonbuilder'
import { jsonList } from '../../../core/kit/custom.ts'
import { DATE_TIME_LABEL_FORMAT, dateAction } from '../../../core/kit/actions.ts'
import {
  expenseCategoryTotal,
  expensesListQuery,
  topRoutesQuery,
  tripMethodTotal,
  tripsListQuery,
} from '../queries.ts'

/** The rider card's palette: one green accent, amber for cash, red for costs. */
export const C = {
  page: '#F4F6F5',
  surface: '#FFFFFF',
  surfaceAlt: '#F8FAFC',
  line: '#E2E8F0',
  ink: '#0F172A',
  body: '#334155',
  muted: '#64748B',
  faint: '#94A3B8',
  primary: '#059669',
  primaryDeep: '#064E3B',
  primaryVivid: '#10B981',
  tint: '#ECFDF5',
  onTint: '#047857',
  amber: '#D97706',
  amberSoft: '#FFFBEB',
  amberLine: '#FDE68A',
  amberInk: '#B45309',
  danger: '#DC2626',
  dangerTint: '#FEE2E2',
  disabled: '#CBD5E1',
  track: '#E2E8F0',
  chipBg: '#F1F5F4',
  headerSub: '#A7F3D0',
}

/** Whole KES per day. */
export const TARGET = 1500

export const solid = (color: any) => new DivSolidBackground({ color })
export const box = (props: any) => new DivContainer(props as any)
export const txt = (props: any) => new DivText(props as any)

/** `icons://native/<name>` through the bundled vector catalog, tinted. */
export const icon = (name: string, color: any, size = 18, margins?: any) =>
  new DivImage({
    image_url: `icons://native/${name}`,
    tint_color: color,
    width: fixed(size),
    height: fixed(size),
    ...(margins ? { margins } : {}),
  } as any)

/**
 * DivKit 33.13 typed `set_variable`. Uses the jsonbuilder typed value classes so the emitted
 * `value.type` (`string` / `number` / `integer` / `boolean`) matches the declared variable
 * type — a mismatch makes Android's `set_variable` handler silently drop the action.
 */
export const setVar = (
  logId: string,
  variable_name: string,
  value: any,
  valueType: 'string' | 'number' | 'integer' | 'boolean' = 'string',
) => ({
  log_id: logId,
  typed: new DivActionSetVariable({
    variable_name,
    value:
      valueType === 'boolean'
        ? new BooleanValue({ value })
        : valueType === 'number'
          ? new NumberValue({ value })
          : valueType === 'integer'
            ? new IntegerValue({ value })
            : new StringValue({ value }),
  }),
})

/** `user.today` (ISO) is what every "today" query filters on; run it before the reads. */
export const todayAction = (): ReturnType<typeof dateAction> =>
  dateAction('now', { format: 'yyyy-MM-dd', out: 'user.today' })

export const earnTodayExpr = '(toInteger(user.cash_today) + toInteger(user.mpesa_today))'
export const tripCountExpr = '(toInteger(user.cash_count) + toInteger(user.mpesa_count))'
export const expTotalExpr =
  '(toInteger(user.exp_fuel) + toInteger(user.exp_oil) + toInteger(user.exp_repair) + toInteger(user.exp_other))'
export const netTodayExpr = `(${earnTodayExpr} - ${expTotalExpr})`
export const targetHitExpr = `(${earnTodayExpr} >= ${TARGET})`
export const pctExpr = `(${targetHitExpr} ? 100 : toInteger(${earnTodayExpr} * 100 / ${TARGET}))`

export const kes = (expr: string) => `@{'KES ' + toString(toInteger(${expr}))}`

/** The calendar day a row belongs to, written at insert so a "today" filter is an equality. */
export const todayExpr = "@{format_date(now(), 'yyyy-MM-dd')}"

/** What a logged trip or expense shows for its timestamp. */
export const stampExpr = `@{format_date(now(), '${DATE_TIME_LABEL_FORMAT}')}`

/**
 * A route's last-used stamp: `yyyy-MM-dd HH:mm:ss`, which sorts correctly as text — the display
 * label does not — and reads as "2026-12-28 09:41" if a card ever shows it.
 */
export const lastUsedExpr = "@{format_date(now(), 'yyyy-MM-dd HH:mm:ss')}"

/** A `json_list` over `dataVar`; the row card reads `@{item.<field>}`. */
export function listBlock(dataVar: string, rowCard: any, spacing: number, emptyText: string) {
  const node = jsonList({ dataVar, rowCard, emptyText })
  ;(node.custom_props as Record<string, unknown>).item_spacing = spacing
  return node
}

/** A surface card: rounded, hairline stroke, 16 dp padding. */
export function card(opts: {
  items: any[]
  bg?: any
  stroke?: any
  noStroke?: boolean
  radius?: number
  paddings?: any
  margins?: any
}) {
  const border: any = { corner_radius: opts.radius ?? 18 }
  if (!opts.noStroke) border.stroke = { color: opts.stroke ?? C.line, width: 1 }
  return box({
    orientation: 'vertical',
    width: matchParent(),
    background: [solid(opts.bg ?? C.surface)],
    border,
    paddings: opts.paddings ?? { left: 16, right: 16, top: 16, bottom: 16 },
    ...(opts.margins ? { margins: opts.margins } : {}),
    items: opts.items,
  })
}

/** Deep-green page header with an optional right-hand pill. No back button. */
export function sectionHeader(title: string, badge?: any) {
  return box({
    orientation: 'horizontal',
    width: matchParent(),
    content_alignment_vertical: 'center',
    paddings: { top: 26, bottom: 14, left: 16, right: 16 },
    background: [solid(C.primaryDeep)],
    items: [
      box({
        orientation: 'vertical',
        width: weighted(1),
        items: [
          txt({ text: title, font_size: 20, font_weight: 'bold', text_color: '#FFFFFF', max_lines: 1 }),
        ],
      }),
      ...(badge ? [badge] : []),
    ],
  })
}

export function headerPill(
  textExpr: any,
  iconName?: string,
  bg = '#1AFFFFFF',
  color = '#FFFFFF',
  actions?: any[],
) {
  return box({
    orientation: 'horizontal',
    width: wrapContent(),
    paddings: { left: 10, right: 10, top: 6, bottom: 6 },
    background: [solid(bg)],
    border: { corner_radius: 10 },
    content_alignment_vertical: 'center',
    ...(actions ? { actions } : {}),
    items: [
      ...(iconName ? [icon(iconName, color, 14, { right: 6 })] : []),
      txt({ width: wrapContent(), text: textExpr, font_size: 12, font_weight: 'bold', text_color: color }),
    ],
  })
}

export function formInput(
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
    hint_color: C.faint,
    text_color: C.ink,
    font_size: 14,
    keyboard_type: keyboardType,
    native_interface: { color: '#00000000' },
    width: widthSpec,
    paddings: { top: 10, bottom: 10, left: 12, right: 12 },
    background: [{ type: 'solid', color: C.surfaceAlt }],
    border: { corner_radius: 10, stroke: { color: '#CBD5E1', width: 1 } },
  }
}

/** The Trip page previews this many routes; the rest sit behind its More button. */
export const ROUTE_PREVIEW_LIMIT = 2

/**
 * Refresh the top-routes list. Default limit raised to 20 so a newly added route (which
 * starts at `use_count: 1`) isn't filtered out by the seeded routes ranking above it.
 */
const refreshRoutesAction = (logId: string, limit = 20) => ({
  log_id: logId,
  url: 'local-db://op/db.query',
  payload: {
    ...topRoutesQuery(limit),
    output: { _json: 'user.top_routes_json', _count: 'user.top_routes_count' },
  },
})

/**
 * Both route lists: the two-route preview Trip renders and the ranked list it counts.
 *
 * The preview is a second query rather than a slice of the first because a `json_list` reads
 * one variable and DivKit cannot take the first two rows of another.
 */
export const refreshRouteListsActions = (prefix: string) => [
  {
    log_id: `${prefix}_route_preview`,
    url: 'local-db://op/db.query',
    payload: {
      ...topRoutesQuery(ROUTE_PREVIEW_LIMIT),
      output: { _json: 'user.route_preview_json', _count: 'user.route_preview_count' },
    },
  },
  refreshRoutesAction(`${prefix}_routes`),
]

export const refreshTripsActions = (prefix: string) => [
  todayAction(),
  {
    log_id: `${prefix}_trips_list`,
    url: 'local-db://op/db.query',
    payload: {
      ...tripsListQuery(),
      output: { _json: 'user.trips_json', _count: 'user.trips_count' },
    },
  },
  {
    log_id: `${prefix}_cash_tot`,
    url: 'local-db://op/db.query',
    payload: {
      ...tripMethodTotal('cash'),
      output: { total: 'user.cash_today', trip_count: 'user.cash_count' },
    },
  },
  {
    log_id: `${prefix}_mpesa_tot`,
    url: 'local-db://op/db.query',
    payload: {
      ...tripMethodTotal('mpesa'),
      output: { total: 'user.mpesa_today', trip_count: 'user.mpesa_count' },
    },
  },
]

export const refreshExpensesActions = (prefix: string) => [
  todayAction(),
  {
    log_id: `${prefix}_exp_list`,
    url: 'local-db://op/db.query',
    payload: {
      ...expensesListQuery(),
      output: { _json: 'user.expenses_json', _count: 'user.expenses_count' },
    },
  },
  {
    log_id: `${prefix}_exp_fuel`,
    url: 'local-db://op/db.query',
    payload: { ...expenseCategoryTotal('fuel'), output: { total: 'user.exp_fuel' } },
  },
  {
    log_id: `${prefix}_exp_oil`,
    url: 'local-db://op/db.query',
    payload: { ...expenseCategoryTotal('oil'), output: { total: 'user.exp_oil' } },
  },
  {
    log_id: `${prefix}_exp_repair`,
    url: 'local-db://op/db.query',
    payload: { ...expenseCategoryTotal('repair'), output: { total: 'user.exp_repair' } },
  },
  {
    log_id: `${prefix}_exp_other`,
    url: 'local-db://op/db.query',
    payload: { ...expenseCategoryTotal('other'), output: { total: 'user.exp_other' } },
  },
]