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
  matchParent,
  weighted,
} from '@divkitframework/jsonbuilder'
import { jsonList } from '../../../core/kit/custom.ts'
import { profileGetQuery, receiptSummaryQuery, receiptsListQuery } from '../queries.ts'

export const container = (props: any) => new DivContainer(props as any)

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

export function headerBar(title: string, subtitleExpr: any, rightButton: any) {
  return container({
    orientation: 'horizontal',
    width: matchParent(),
    paddings: { top: 26, bottom: 14, left: 14, right: 14 },
    background: [new DivSolidBackground({ color: '#0F172A' })],
    content_alignment_vertical: 'center',
    items: [
      container({
        orientation: 'vertical',
        width: weighted(1),
        margins: { right: 8 },
        items: [
          new DivText({ text: title, font_size: 19, font_weight: 'bold', text_color: '#FFFFFF', max_lines: 1 }),
          new DivText({ text: subtitleExpr, font_size: 12, text_color: '#94A3B8', margins: { top: 2 }, max_lines: 1 }),
        ],
      }),
      rightButton,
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
      new DivText({ text: label, font_size: 10, font_weight: 'bold', text_color: labelColor }),
      new DivText({ text: valueExpr, font_size: 17, font_weight: 'bold', text_color: valueColor, margins: { top: 2 } }),
    ],
  })
}

export function filterPill(logPrefix: string, varName: string, label: string, value: string, queryAction: any) {
  return container({
    width: weighted(1),
    height: { type: 'fixed', value: 34 },
    border: {
      corner_radius: 8,
      stroke: { color: expression(`@{${varName} == '${value}' ? '#0F172A' : '#E2E8F0'}`), width: 1 },
    },
    background: [{ type: 'solid', color: expression(`@{${varName} == '${value}' ? '#0F172A' : '#FFFFFF'}`) }],
    content_alignment_horizontal: 'center',
    content_alignment_vertical: 'center',
    actions: [setVar(`${logPrefix}_${value}`, varName, value), queryAction],
    items: [
      new DivText({
        text: label,
        font_size: 12,
        font_weight: 'bold',
        width: matchParent(),
        text_color: expression(`@{${varName} == '${value}' ? '#FFFFFF' : '#64748B'}`),
        text_alignment_horizontal: 'center',
      }),
    ],
  })
}

export const icon = (name: string, color: any, size = 18, margins?: any) =>
  new DivImage({
    image_url: `icons://native/${name}`,
    tint_color: color,
    width: { type: 'fixed', value: size },
    height: { type: 'fixed', value: size },
    ...(margins ? { margins } : {}),
  } as any)

export const refreshReceiptsActions = (prefix: string) => [
  {
    log_id: `${prefix}_receipts_list`,
    url: 'local-db://op/db.query',
    payload: {
      ...receiptsListQuery(),
      output: { _json: 'cust.receipts_json', _count: 'cust.receipts_count' },
    },
  },
  {
    log_id: `${prefix}_receipts_summary`,
    url: 'local-db://op/db.query',
    payload: {
      ...receiptSummaryQuery(),
      output: { total_spent: 'cust.total_spent', receipt_count: 'cust.receipts_count' },
    },
  },
]

export const refreshProfileAction = (logId: string) => ({
  log_id: logId,
  url: 'local-db://op/db.query',
  payload: {
    ...profileGetQuery(),
    output: {
      id: 'cust.profile_id',
      full_name: 'cust.profile_name',
      phone: 'cust.profile_phone',
      email: 'cust.profile_email',
      loyalty_id: 'cust.profile_loyalty_id',
      city: 'cust.profile_city',
      notes: 'cust.profile_notes',
      updated_at: 'cust.profile_updated_at',
    },
  },
})