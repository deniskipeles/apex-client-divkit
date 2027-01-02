import type { DivNode, DivSize, DivTextValue } from './div.ts'
import { palette, radius, space, type as ramp } from './tokens.ts'
import { todayInto, type DivAction } from './actions.ts'

/**
 * The Android-native block vocabulary.
 *
 * Every builder here emits the exact JSON `DivKitMultiplatform.kt` / `SduiLayoutBlocks.kt` read:
 * layout blocks keep their props under `custom_props` (Android's `SduiLayoutBlocks.props` prefers
 * it), while `json_list` keeps them at the node root like the hand-authored demo cards.
 *
 * The `sdui_chart` builder lives in `../divkit/chart.ts` (it is a `DivCustom` from
 * `@divkitframework/jsonbuilder`), so this file does not duplicate it.
 */

export interface JsonListOptions {
  id?: string
  dataVar?: string
  /** Alias for `dataVar`. */
  data?: string
  emptyText?: string
  rowCard?: DivNode
  /** Build a two-line row card from these record keys when `rowCard` is absent. */
  titleKey?: string
  subtitleKey?: string
}

export const jsonList = (opts: JsonListOptions): DivNode => {
  const dataVar = opts.dataVar ?? opts.data
  if (!dataVar) throw new Error('jsonList: dataVar (or data) is required')
  const node: DivNode = {
    type: 'custom',
    custom_type: 'json_list',
    custom_props: {
      data_var: dataVar,
      empty_text: opts.emptyText ?? 'No records',
      row_card: opts.rowCard ?? defaultRowCard(opts.titleKey ?? 'label', opts.subtitleKey),
    },
  }
  if (opts.id) node.id = opts.id
  return node
}

/** Minimal record row: the title plus an optional second line. */
const defaultRowCard = (titleKey: string, subtitleKey?: string): DivNode => ({
  type: 'container',
  orientation: 'horizontal',
  item_spacing: space(2),
  paddings: { left: space(3), top: space(2), right: space(3), bottom: space(2) },
  items: [
    {
      type: 'text',
      text: `@{item.${titleKey}}`,
      font_size: ramp.body,
      font_weight: 'bold',
      text_color: palette.text,
    },
    ...(subtitleKey
      ? [
          {
            type: 'text' as const,
            text: `@{item.${subtitleKey}}`,
            font_size: ramp.small,
            text_color: palette.textMuted,
          },
        ]
      : []),
  ],
})

/** Web/desktop custom block: signature pad bound to a variable. */
export const signature = (opts: { variable: string; label?: string; id?: string }): DivNode => {
  const node: DivNode = {
    type: 'custom',
    custom_type: 'sdui_signature',
    custom_props: { variable: opts.variable, label: opts.label ?? 'Sign here' },
  }
  if (opts.id) node.id = opts.id
  return node
}

/** Web/desktop custom block: numeric keypad writing into a variable. */
export const numpad = (opts: { variable: string; label?: string; id?: string }): DivNode => {
  const node: DivNode = {
    type: 'custom',
    custom_type: 'sdui_numpad',
    custom_props: { variable: opts.variable, label: opts.label ?? 'Amount' },
  }
  if (opts.id) node.id = opts.id
  return node
}

export interface StickyFooterOptions {
  body: DivNode[]
  footer: DivNode[]
  id?: string
}

export const stickyFooter = (opts: StickyFooterOptions): DivNode => {
  const node: DivNode = {
    type: 'custom',
    custom_type: 'sticky_footer',
    custom_props: { body: opts.body, footer: opts.footer },
  }
  if (opts.id) node.id = opts.id
  return node
}

export interface SegmentItem {
  value: string
  label?: string
  actions?: DivAction[]
}

export const segmented = (opts: { items: SegmentItem[]; activeValue?: string; id?: string }): DivNode => {
  const node: DivNode = {
    type: 'custom',
    custom_type: 'segmented',
    custom_props: { items: opts.items, active_value: opts.activeValue ?? opts.items[0]?.value ?? '' },
  }
  if (opts.id) node.id = opts.id
  return node
}

export const bottomTabs = (opts: { items: SegmentItem[]; activeValue?: string; id?: string }): DivNode => {
  const node: DivNode = {
    type: 'custom',
    custom_type: 'bottom_tabs',
    custom_props: { items: opts.items, active_value: opts.activeValue ?? opts.items[0]?.value ?? '' },
  }
  if (opts.id) node.id = opts.id
  return node
}

export const progressRing = (opts: {
  value: string | number
  label?: DivTextValue
  caption?: DivTextValue
  id?: string
}): DivNode => {
  const node: DivNode = {
    type: 'custom',
    custom_type: 'progress_ring',
    custom_props: { value: opts.value, label: opts.label ?? '', caption: opts.caption ?? '' },
  }
  if (opts.id) node.id = opts.id
  return node
}

export const textField = (opts: {
  label: string
  variable: string
  placeholder?: string
  id?: string
}): DivNode => {
  const node: DivNode = {
    type: 'custom',
    custom_type: 'text_field',
    custom_props: { label: opts.label, variable: opts.variable, placeholder: opts.placeholder ?? '' },
  }
  if (opts.id) node.id = opts.id
  return node
}

export type DateInputMode = 'date' | 'time' | 'datetime'

const DEFAULT_DATE_FORMAT: Record<DateInputMode, string> = {
  date: 'yyyy-MM-dd',
  time: 'HH:mm',
  datetime: 'yyyy-MM-dd HH:mm',
}

/**
 * A custom-prop action: a plain DivKit action, or the typed `{log_id, typed}` form `setVar()`
 * emits. A block prop is dispatched by the engine's own chain (not by DivKit), which unwraps
 * `typed` — so a typed action works in `dismiss` exactly as it does on a real node.
 */
export type BlockAction = DivAction | { log_id?: string; typed: unknown }

/** Actions may be authored as one action, an array, or already wrapped for `actionListOf`. */
const actionList = (value: BlockAction | BlockAction[]): { actions: BlockAction[] } =>
  Array.isArray(value) ? { actions: value } : { actions: [value] }

export interface DateInputOptions {
  variable: string
  label?: string
  mode?: DateInputMode
  /** `SimpleDateFormat`/`java.time` pattern; defaults per mode. */
  format?: string
  /** ISO `yyyy-MM-dd` or epoch milliseconds. */
  minDate?: string | number
  maxDate?: string | number
  placeholder?: string
  /** Dispatched after the picker returns a value (`PICKED`, not on cancel). */
  on_change?: DivAction | DivAction[]
  id?: string
  width?: DivNode
  /** Colours the native field, so a dark card does not get a white slab. */
  style?: {
    textColor?: string
    placeholderColor?: string
    backgroundColor?: string
    borderColor?: string
  }
}

/** Native date/time field bound to a variable (`date://pick` on Android). */
export const dateInput = (opts: DateInputOptions): DivNode => {
  if (!opts.variable) throw new Error('dateInput: variable is required')
  const mode = opts.mode ?? 'date'
  const props: Record<string, unknown> = {
    variable: opts.variable,
    mode,
    format: opts.format ?? DEFAULT_DATE_FORMAT[mode],
    placeholder: opts.placeholder ?? (mode === 'time' ? 'Select time' : 'Select date'),
  }
  if (opts.label) props.label = opts.label
  if (opts.minDate !== undefined) props.min_date = opts.minDate
  if (opts.maxDate !== undefined) props.max_date = opts.maxDate
  if (opts.on_change) props.on_change = actionList(opts.on_change)
  if (opts.style?.textColor) props.text_color = opts.style.textColor
  if (opts.style?.placeholderColor) props.placeholder_color = opts.style.placeholderColor
  if (opts.style?.backgroundColor) props.background_color = opts.style.backgroundColor
  if (opts.style?.borderColor) props.border_color = opts.style.borderColor
  const node: DivNode = { type: 'custom', custom_type: 'date_input', custom_props: props }
  if (opts.id) node.id = opts.id
  if (opts.width) node.width = opts.width
  return node
}

export interface DateFieldOptions extends Omit<DateInputOptions, 'width'> {
  /** Holds the readable label the picker publishes (`28 Dec 2026`), shown under the row. */
  labelVariable: string
  /** Shown under the row until a day is picked. */
  emptyLabel?: string
  /**
   * The trailing quarter: a one-tap shortcut. Defaults to Today, which writes both the ISO value
   * and its label — the shape every form repeats.
   */
  shortcut?: { label: string; actions: DivAction | DivAction[] }
  /** The shortcut chip's ink, for a card with its own palette. */
  chipColor?: string
  chipBackground?: string
  chipBorder?: string
  hintColor?: string
}

/**
 * A date row: the picker takes three quarters of the width and its shortcut the last quarter.
 *
 * `Today` writes the field's own variable (never a workspace-wide `today` stamp), so the day the
 * operator reads under the row is the day the form will save. The label line stays: a picker
 * button shows ISO only where the OS formats it, and a row that reads `2026-12-28` is unreadable.
 */
export const dateField = (opts: DateFieldOptions): DivNode => {
  const { labelVariable, emptyLabel, shortcut: custom, chipColor, chipBackground, chipBorder, hintColor, ...field } = opts
  const shortcut = custom ?? { label: 'Today', actions: todayInto(opts.variable, labelVariable) }
  // The fallback is an expression string, so a quote in the label would end it early.
  const empty = (emptyLabel ?? 'No day picked yet').replace(/'/g, "\\'")
  const chipActions = Array.isArray(shortcut.actions) ? shortcut.actions : [shortcut.actions]
  return {
    type: 'container',
    orientation: 'vertical',
    width: { type: 'match_parent' },
    items: [
      {
        type: 'container',
        orientation: 'horizontal',
        width: { type: 'match_parent' },
        content_alignment_vertical: 'center',
        items: [
          {
            ...dateInput(field),
            width: { type: 'weighted', weight: 3 },
          },
          {
            type: 'container',
            orientation: 'vertical',
            width: { type: 'weighted', weight: 1 },
            height: { type: 'fixed', value: 44 },
            margins: { left: 8 },
            background: [{ type: 'solid', color: chipBackground ?? '#EFF6FF' }],
            border: { corner_radius: 10, stroke: { color: chipBorder ?? '#BFDBFE', width: 1 } },
            content_alignment_horizontal: 'center',
            content_alignment_vertical: 'center',
            actions: [...chipActions],
            items: [
              {
                type: 'text',
                text: shortcut.label,
                font_size: 12,
                font_weight: 'bold',
                text_color: chipColor ?? '#1D4ED8',
                text_alignment_horizontal: 'center',
              },
            ],
          },
        ],
      },
      {
        type: 'text',
        text: `@{${labelVariable} != '' ? ${labelVariable} : '${empty}'}`,
        font_size: 12,
        text_color: hintColor ?? '#475569',
        margins: { top: 6 },
      },
    ],
  } as DivNode
}

export interface SearchInputOptions {
  variable: string
  placeholder?: string
  /** `0` submits on IME Search only; `> 0` also fires `on_search` after typing settles. */
  debounceMs?: number
  on_search?: DivAction | DivAction[]
  /** Defaults to `on_search` when omitted. */
  on_clear?: DivAction | DivAction[]
  id?: string
  width?: DivNode
}

/** Search field bound to a variable; every keystroke writes the variable. */
export const searchInput = (opts: SearchInputOptions): DivNode => {
  if (!opts.variable) throw new Error('searchInput: variable is required')
  const props: Record<string, unknown> = {
    variable: opts.variable,
    placeholder: opts.placeholder ?? 'Search...',
  }
  if (opts.debounceMs !== undefined) props.debounce_ms = opts.debounceMs
  if (opts.on_search) props.on_search = actionList(opts.on_search)
  if (opts.on_clear) props.on_clear = actionList(opts.on_clear)
  const node: DivNode = { type: 'custom', custom_type: 'search_input', custom_props: props }
  if (opts.id) node.id = opts.id
  if (opts.width) node.width = opts.width
  return node
}

export const scanChips = (opts: { chunksVar?: string; expected: number; id?: string }): DivNode => {
  const node: DivNode = {
    type: 'custom',
    custom_type: 'scan_chips',
    custom_props: { chunks_var: opts.chunksVar ?? 'user.chunks', expected: opts.expected },
  }
  if (opts.id) node.id = opts.id
  return node
}

export const qrControls = (opts: {
  index: string | number
  count: string | number
  prev?: DivAction
  next?: DivAction
  id?: string
}): DivNode => {
  const node: DivNode = {
    type: 'custom',
    custom_type: 'qr_controls',
    custom_props: {
      index: opts.index,
      count: opts.count,
      ...(opts.prev ? { prev: { actions: [opts.prev] } } : {}),
      ...(opts.next ? { next: { actions: [opts.next] } } : {}),
    },
  }
  if (opts.id) node.id = opts.id
  return node
}

export const fab = (opts: { label: string; actions: DivAction[]; id?: string }): DivNode => {
  const node: DivNode = { type: 'custom',
    custom_type: 'fab', custom_props: { label: opts.label, actions: opts.actions } }
  if (opts.id) node.id = opts.id
  return node
}

export const toast = (opts: { text: DivTextValue; id?: string }): DivNode => {
  const node: DivNode = { type: 'custom',
    custom_type: 'toast', custom_props: { text: opts.text } }
  if (opts.id) node.id = opts.id
  return node
}

export const formModal = (opts: {
  visible: boolean | string
  title: string
  body: DivNode[]
  primaryLabel?: string
  primary?: BlockAction | BlockAction[]
  secondaryLabel?: string
  secondary?: BlockAction | BlockAction[]
  id?: string
}): DivNode => {
  const props: Record<string, unknown> = {
    visible: opts.visible,
    title: opts.title,
    body: opts.body,
  }
  if (opts.primaryLabel) props.primary_label = opts.primaryLabel
  if (opts.primary) props.primary = actionList(opts.primary)
  if (opts.secondaryLabel) props.secondary_label = opts.secondaryLabel
  if (opts.secondary) props.secondary = actionList(opts.secondary)
  const node: DivNode = { type: 'custom',
    custom_type: 'form_modal', custom_props: props }
  if (opts.id) node.id = opts.id
  return node
}

export const bottomSheet = (opts: {
  visible: boolean | string
  title: string
  body: DivNode[]
  dismiss?: BlockAction | BlockAction[]
  id?: string
}): DivNode => {
  const props: Record<string, unknown> = { visible: opts.visible, title: opts.title, body: opts.body }
  if (opts.dismiss) props.dismiss = actionList(opts.dismiss)
  const node: DivNode = { type: 'custom',
    custom_type: 'bottom_sheet', custom_props: props }
  if (opts.id) node.id = opts.id
  return node
}

export const cameraViewfinder = (opts: { hint: string; id?: string }): DivNode => {
  const node: DivNode = { type: 'custom',
    custom_type: 'camera_viewfinder', custom_props: { hint: opts.hint } }
  if (opts.id) node.id = opts.id
  return node
}

export const inlineBanner = (opts: {
  text: DivTextValue
  tone?: 'info' | 'success' | 'warn' | 'error'
  id?: string
}): DivNode => {
  const node: DivNode = { type: 'custom',
    custom_type: 'inline_banner', custom_props: { text: opts.text, tone: opts.tone ?? 'info' } }
  if (opts.id) node.id = opts.id
  return node
}

/** Shared "metric tile" used by generated dashboards. */
export const metric = (opts: {
  label: DivTextValue
  value: DivTextValue
  /** Value text colour; a plain hex or a DivKit expression. */
  tone?: DivTextValue
  width?: DivSize
  id?: string
}): DivNode => {
  const node: DivNode = {
    type: 'container',
    orientation: 'vertical',
    item_spacing: space(1),
    paddings: { left: space(3), top: space(2), right: space(3), bottom: space(2) },
    background: [{ type: 'solid', color: palette.surfaceAlt }],
    border: { corner_radius: radius.md, stroke: { color: palette.line, width: 1 } },
    items: [
      { type: 'text', text: opts.label, font_size: ramp.label, font_weight: 'bold', text_color: palette.textMuted },
      { type: 'text', text: opts.value, font_size: ramp.title, font_weight: 'bold', text_color: opts.tone ?? palette.text },
    ],
  }
  if (opts.width) node.width = opts.width
  if (opts.id) node.id = opts.id
  return node
}
