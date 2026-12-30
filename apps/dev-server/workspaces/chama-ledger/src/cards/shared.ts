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
import { jsonList } from '../../../core/kit/custom.ts'

/**
 * A row's date as the operator reads it (`28 Dec 2026`).
 *
 * The label is written with the row (`28 Dec 2026`), while the ISO sibling stays what the
 * database sorts and filters on. Rows created before the label existed still render their date
 * instead of a blank cell.
 */
export const rowDayExpr = (field: string): string =>
  `(item.${field}_label != '' ? item.${field}_label : item.${field})`
import {
  auditLogsListQuery,
  cycleDefaultersQuery,
  cyclesListQuery,
  dashboardSummaryQuery,
  gridCycleColumnQuery,
  gridPaidRowsQuery,
  groupGetQuery,
  loansListQuery,
  membersListQuery,
  transactionsListQuery,
} from '../queries.ts'

/** The contributions grid renders one column per cycle, newest first. */
export const GRID_COLUMNS = 5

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
    text_color: '#0F172A',
    font_size: 14,
    keyboard_type: keyboardType,
    native_interface: { color: '#00000000' },
    width: widthSpec,
    paddings: { top: 10, bottom: 10, left: 12, right: 12 },
    background: [{ type: 'solid', color: '#F8FAFC' }],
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
    background: [new DivSolidBackground({ color: '#064E3B' })],
    content_alignment_vertical: 'center',
    items: [
      container({
        orientation: 'vertical',
        width: weighted(1),
        margins: { right: 8 },
        items: [
          new DivText({ text: title, font_size: 19, font_weight: 'bold', text_color: '#FFFFFF', max_lines: 1 }),
          new DivText({ text: subtitleExpr, font_size: 12, text_color: '#A7F3D0', margins: { top: 2 }, max_lines: 1 }),
        ],
      }),
      ...(rightContent ? [rightContent] : []),
    ],
  })
}

export function kpiCard(
  label: string,
  valueExpr: any,
  labelColor = '#64748B',
  valueColor = '#0F172A',
  borderColor = '#E2E8F0',
) {
  return container({
    orientation: 'vertical',
    width: weighted(1),
    background: [new DivSolidBackground({ color: '#FFFFFF' })],
    border: { corner_radius: 12, stroke: { color: borderColor, width: 1 } },
    paddings: { top: 10, bottom: 10, left: 12, right: 12 },
    items: [
      new DivText({ text: label, font_size: 10, font_weight: 'bold', text_color: labelColor, max_lines: 1 }),
      new DivText({ text: valueExpr, font_size: 16, font_weight: 'bold', text_color: valueColor, margins: { top: 3 }, max_lines: 1 }),
    ],
  })
}

export function filterPill(logPrefix: string, varName: string, label: string, value: string, queryAction?: any) {
  return container({
    width: weighted(1),
    height: { type: 'fixed', value: 34 },
    border: {
      corner_radius: 8,
      stroke: { color: expression(`@{${varName} == '${value}' ? '#064E3B' : '#E2E8F0'}`), width: 1 },
    },
    background: [{ type: 'solid', color: expression(`@{${varName} == '${value}' ? '#064E3B' : '#FFFFFF'}`) }],
    content_alignment_horizontal: 'center',
    content_alignment_vertical: 'center',
    actions: [setVar(`${logPrefix}_${value}`, varName, value), ...(queryAction ? [queryAction] : [])],
    items: [
      new DivText({
        text: label,
        font_size: 11,
        font_weight: 'bold',
        width: matchParent(),
        text_color: expression(`@{${varName} == '${value}' ? '#FFFFFF' : '#475569'}`),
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

export const auditAction = (logId: string, action: string, entityType: string, entityIdExpr: string, detailExpr: string) => ({
  log_id: logId,
  url: 'local-db://op/db.insert',
  payload: {
    collection: 'audit_logs',
    data: {
      actor: 'Chair',
      action,
      entity_type: entityType,
      entity_id: entityIdExpr,
      detail: detailExpr,
      timestamp: "@{format_date(now(), 'yyyy-MM-dd HH:mm')}",
    },
  },
})

/** Refreshes the shared derived state across Dashboard, Register, Loans, and Ledger. */
export const refreshAllActionSet = (prefix: string) => [
  {
    log_id: `${prefix}_group`,
    url: 'local-db://op/db.query',
    payload: {
      ...groupGetQuery(),
      output: {
        name: 'chama.group_name',
        currency: 'chama.currency',
        contribution_amount: 'chama.contribution_amount',
        frequency: 'chama.frequency',
        default_interest_rate: 'chama.default_interest_rate',
        rotation_rule: 'chama.rotation_rule',
        require_auth: 'chama.require_auth',
      },
    },
  },
  {
    log_id: `${prefix}_summary`,
    url: 'local-db://op/db.query',
    payload: {
      ...dashboardSummaryQuery('@{chama.active_cycle_id}'),
      output: {
        cash_in: 'chama.cash_in',
        cash_out: 'chama.cash_out',
        cash_balance: 'chama.cash_balance',
        cycle_contributions: 'chama.cycle_contributions',
        cycle_paid_count: 'chama.cycle_paid_count',
        loans_out_outstanding: 'chama.loans_out_outstanding',
        loans_in_outstanding: 'chama.loans_in_outstanding',
        active_members: 'chama.active_members',
        overdue_loans: 'chama.overdue_loans',
        pending_cycles_count: 'chama.pending_cycles_count',
      },
    },
  },
  {
    log_id: `${prefix}_members`,
    url: 'local-db://op/db.query',
    payload: {
      ...membersListQuery(),
      output: { _json: 'chama.members_json', _count: 'chama.members_count' },
    },
  },
  {
    log_id: `${prefix}_cycles`,
    url: 'local-db://op/db.query',
    payload: {
      ...cyclesListQuery(),
      output: { _json: 'chama.cycles_json', _count: 'chama.cycles_count' },
    },
  },
  {
    log_id: `${prefix}_defaulters`,
    url: 'local-db://op/db.query',
    payload: {
      ...cycleDefaultersQuery('@{chama.active_cycle_id}'),
      output: { _json: 'chama.defaulters_json', _count: 'chama.defaulters_count' },
    },
  },
  // The grid's columns are the newest cycles, one column each. A column whose cycle no longer
  // exists clears its id first, so the card hides it instead of showing the previous cycle.
  ...Array.from({ length: GRID_COLUMNS }, (_, index) => {
    const column = index + 1
    return [
      setVar(`${prefix}_grid_c${column}_clear`, `chama.gc${column}_id`, ''),
      {
        log_id: `${prefix}_grid_c${column}`,
        url: 'local-db://op/db.query',
        payload: {
          ...gridCycleColumnQuery(index),
          output: {
            id: `chama.gc${column}_id`,
            label: `chama.gc${column}_label`,
            status: `chama.gc${column}_status`,
          },
        },
      },
    ]
  }).flat(),
  {
    log_id: `${prefix}_grid_paid`,
    url: 'local-db://op/db.query',
    payload: { ...gridPaidRowsQuery(), output: { _json: 'chama.grid_paid_json' } },
  },
  {
    log_id: `${prefix}_loans_out`,
    url: 'local-db://op/db.query',
    payload: { ...loansListQuery('out'), output: { _json: 'chama.loans_out_json', _count: 'chama.loans_out_count' } },
  },
  {
    log_id: `${prefix}_loans_in`,
    url: 'local-db://op/db.query',
    payload: { ...loansListQuery('in'), output: { _json: 'chama.loans_in_json', _count: 'chama.loans_in_count' } },
  },
  {
    log_id: `${prefix}_recent_tx`,
    url: 'local-db://op/db.query',
    payload: { ...transactionsListQuery(undefined, undefined, 8), output: { _json: 'chama.recent_tx_json' } },
  },
  {
    log_id: `${prefix}_all_tx`,
    url: 'local-db://op/db.query',
    payload: { ...transactionsListQuery(), output: { _json: 'chama.tx_json', _count: 'chama.tx_count' } },
  },
  {
    log_id: `${prefix}_audit`,
    url: 'local-db://op/db.query',
    payload: { ...auditLogsListQuery(), output: { _json: 'chama.audit_json', _count: 'chama.audit_count' } },
  },
]