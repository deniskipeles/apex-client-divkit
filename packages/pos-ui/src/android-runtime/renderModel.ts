import { extractActions, flattenAction, toRenderActions, type RenderAction } from './actions.ts'
import { isChartType, parseChart, type ChartSpec } from './chart.ts'
import { evalExpr } from './expression.ts'
import { isValidVariableName } from './scope.ts'
import {
  display,
  parseRows,
  toNumber,
  type DivValue,
  type DivVars,
  type RowContext,
} from './values.ts'

/**
 * Pure render tree of the Android SDUI renderer.
 *
 * `DivKitMultiplatform.RenderDivNode` is a Compose function, so the preview
 * cannot call it; this module is the same dispatch expressed as data. It is the
 * artifact a conformance fixture compares: types, resolved props, children and
 * the actions each node carries. Anything this function drops is dropped on the
 * device too — an unknown type renders nothing, it does not get a placeholder.
 */

export type Visibility = 'visible' | 'invisible' | 'gone'

export interface Spacing {
  left: number
  top: number
  right: number
  bottom: number
}

export type SizeSpec =
  | { type: 'fixed'; value: number }
  | { type: 'match_parent' }
  | { type: 'wrap_content' }
  | { type: 'weighted'; weight: number }

export interface BoxStyle {
  background?: string
  border?: { color: string; width: number; radius: number }
  radius: number
  padding?: Spacing
  margin?: Spacing
  width?: SizeSpec
  height?: SizeSpec
  weight?: number
  /** DivKit `content_alignment_horizontal`, resolved for CSS (`flex-start` / `center` / `flex-end`). */
  alignHorizontal?: 'flex-start' | 'center' | 'flex-end'
  /** DivKit `content_alignment_vertical`, resolved for CSS. */
  alignVertical?: 'flex-start' | 'center' | 'flex-end'
  /** DivKit `alignment_horizontal` — the node's own placement inside an `overlap` parent. */
  selfHorizontal?: 'start' | 'center' | 'end' | 'stretch'
  /** DivKit `alignment_vertical` — the node's own placement inside an `overlap` parent. */
  selfVertical?: 'start' | 'center' | 'end' | 'stretch'
}

interface NodeBase {
  key: string
  id?: string
  visibility: Visibility
  box: BoxStyle
  actions: RenderAction[]
}

export interface NothingNode extends NodeBase {
  kind: 'nothing'
  type: string
}

export interface ContainerNode extends NodeBase {
  kind: 'container'
  layout: 'vertical' | 'horizontal' | 'overlap'
  spacing: number
  children: RenderNode[]
}

export interface GalleryNode extends NodeBase {
  kind: 'gallery'
  /** DivGallery scroll axis; `horizontal` is the DivKit default. */
  layout: 'vertical' | 'horizontal'
  spacing: number
  children: RenderNode[]
}

export interface GridNode extends NodeBase {
  kind: 'grid'
  columnCount: number
  spacing: number
  children: RenderNode[]
}

export interface TextNode extends NodeBase {
  kind: 'text'
  text: string
  fontSize: number
  fontWeight: 'light' | 'regular' | 'medium' | 'bold'
  color: string
  align: 'left' | 'center' | 'right'
  monospace: boolean
  maxLines?: number
  /** DivKit `line_height` in dp; the device falls back to the font's own metrics. */
  lineHeight?: number
}

export interface ButtonNode extends NodeBase {
  kind: 'button'
  text: string
  subtitle?: string
  background: string
  textColor: string
  radius: number
  icon?: string
  align: 'left' | 'center'
  fontSize: number
}

export interface InputNode extends NodeBase {
  kind: 'input'
  variable: string
  hint: string
  value: string
}

export interface SeparatorNode extends NodeBase {
  kind: 'separator'
  color: string
  thickness: number
  orientation: 'horizontal' | 'vertical'
}

export interface ImageNode extends NodeBase {
  kind: 'image'
  source: string
  bitmap: boolean
  /** DivKit `scale`: `fill` stretches, `fit` contains, `crop` covers. */
  scale: string
  placeholderColor?: string
  size: number
  tint?: string
  align: 'left' | 'center' | 'right'
  contentDescription?: string
}

export interface JsonListNode extends NodeBase {
  kind: 'json_list'
  dataVar: string
  emptyText: string
  itemSpacing: number
  rows: RenderNode[]
}

export type DateInputMode = 'date' | 'time' | 'datetime'

export interface DateInputNode extends NodeBase {
  kind: 'date_input'
  variable: string
  mode: DateInputMode
  format: string
  label?: string
  placeholder: string
  minDate?: string
  maxDate?: string
  onChange: RenderAction[]
  /** Authored colours; the block falls back to the card surface when a card sets none. */
  textColor?: string
  placeholderColor?: string
  backgroundColor?: string
  borderColor?: string
}

export interface SearchInputNode extends NodeBase {
  kind: 'search_input'
  variable: string
  placeholder: string
  debounceMs: number
  onSearch: RenderAction[]
  textColor?: string
  placeholderColor?: string
  backgroundColor?: string
  borderColor?: string
  onClear: RenderAction[]
}

export interface StateNode extends NodeBase {
  kind: 'state'
  /** Variable whose string value selects `stateId`, when declared. */
  stateVariable?: string
  stateId: string
  child: RenderNode
}

export interface NavPage {
  id: string
  node: RenderNode
}

export interface NavTab {
  id: string
  label: string
  icon: string
  actions: RenderAction[]
}

export interface NavNode extends NodeBase {
  kind: 'nav'
  initial: string
  pages: NavPage[]
  tabs: NavTab[]
  /** Chrome the card authors in `custom_props`; the device falls back to the page's own surface. */
  surface?: string
  activeColor?: string
  inactiveColor?: string
  indicatorColor?: string
  elevation?: number
  labelSize?: number
}

export interface ChartNode extends NodeBase {
  kind: 'chart'
  spec: ChartSpec
}

export interface BlockNode extends NodeBase {
  kind: 'block'
  block: BlockProps
}

export type BlockProps =
  | { type: 'sticky_footer'; body: RenderNode[]; footer: RenderNode[] }
  | { type: 'segmented' | 'bottom_tabs'; items: SegmentItem[]; activeValue: string }
  | { type: 'progress_ring'; fraction: number; label: string; caption: string }
  | { type: 'text_field'; label: string; variable: string; placeholder: string }
  | { type: 'scan_chips'; chunks: string[]; expected: number }
  | { type: 'qr_controls'; index: number; count: number; prev: RenderAction[]; next: RenderAction[] }
  | { type: 'fab'; label: string; actions: RenderAction[] }
  | { type: 'toast'; text: string }
  | {
      type: 'form_modal' | 'bottom_sheet'
      visible: boolean
      title: string
      body: RenderNode[]
      primaryLabel?: string
      primaryActions: RenderAction[]
      secondaryLabel?: string
      secondaryActions: RenderAction[]
      dismissActions: RenderAction[]
    }
  | { type: 'camera_viewfinder'; hint: string }
  | { type: 'inline_banner'; text: string; tone: string }

export interface SegmentItem {
  value: string
  label: string
  icon?: string
  actions: RenderAction[]
}

export type RenderNode =
  | NothingNode
  | ContainerNode
  | GalleryNode
  | GridNode
  | TextNode
  | ButtonNode
  | InputNode
  | SeparatorNode
  | ImageNode
  | JsonListNode
  | DateInputNode
  | SearchInputNode
  | StateNode
  | NavNode
  | ChartNode
  | BlockNode

const BLOCK_TYPES = new Set([
  'sticky_footer',
  'segmented',
  'bottom_tabs',
  'progress_ring',
  'text_field',
  'scan_chips',
  'qr_controls',
  'fab',
  'toast',
  'form_modal',
  'bottom_sheet',
  'camera_viewfinder',
  'inline_banner',
])

/** One card document → its first state's div. */
export function cardRoot(card: unknown): Record<string, unknown> | null {
  if (!card || typeof card !== 'object') return null
  const root = card as Record<string, unknown>
  const cardObj = (root.card as Record<string, unknown>) ?? root
  const states = cardObj.states
  if (Array.isArray(states) && states.length > 0) {
    const first = states[0] as Record<string, unknown>
    const div = first?.div
    if (div && typeof div === 'object') return div as Record<string, unknown>
  }
  const div = cardObj.div
  return div && typeof div === 'object' ? (div as Record<string, unknown>) : cardObj
}

export function buildCardModel(card: unknown, vars: DivVars): RenderNode | null {
  const root = cardRoot(card)
  if (!root) return null
  const node = buildNode(root, vars, {}, '0')
  return node.kind === 'nothing' ? null : node
}

const DEFAULT_DATE_FORMAT: Record<DateInputMode, string> = {
  date: 'yyyy-MM-dd',
  time: 'HH:mm',
  datetime: 'yyyy-MM-dd HH:mm',
}

function inputProps(node: Record<string, unknown>): Record<string, unknown> {
  const props = node.custom_props
  return props && typeof props === 'object' && !Array.isArray(props) ? (props as Record<string, unknown>) : node
}

/**
 * `on_change` / `on_search` / `on_clear` accept a lone action object, an array, or the kit's
 * `{actions: […]}` wrapper — the device's `actionListOf` unwraps all three, and a typed action
 * is flattened the same way `extractActions` does it. Leaving the wrapper intact handed the
 * chain an object with no `type`/`url`, so the prop was silently inert.
 */
function actionsFrom(raw: unknown, row: RowContext): RenderAction[] {
  const list = Array.isArray(raw) ? raw : raw && typeof raw === 'object' ? [raw] : []
  const out: RenderAction[] = []
  for (const item of list) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue
    const record = item as Record<string, unknown>
    const nested = Array.isArray(record.actions) || (!!record.action && typeof record.action === 'object')
    if (nested) {
      for (const node of extractActions(record)) out.push({ node, row })
    } else {
      out.push({ node: flattenAction(record), row })
    }
  }
  return out
}

function dateInputProps(node: Record<string, unknown>, row: RowContext) {
  const props = inputProps(node)
  const rawMode = str(props.mode)?.toLowerCase()
  const mode: DateInputMode = rawMode === 'time' || rawMode === 'datetime' ? rawMode : 'date'
  return {
    variable: str(props.variable) ?? '',
    mode,
    format: str(props.format) ?? DEFAULT_DATE_FORMAT[mode],
    label: str(props.label) ?? undefined,
    placeholder: str(props.placeholder) ?? (mode === 'time' ? 'Select time' : 'Select date'),
    minDate: str(props.min_date) ?? undefined,
    maxDate: str(props.max_date) ?? undefined,
    onChange: actionsFrom(props.on_change ?? props.onChange, row),
    ...inputColors(props),
  }
}

function searchInputProps(node: Record<string, unknown>, row: RowContext) {
  const props = inputProps(node)
  return {
    variable: str(props.variable) ?? '',
    placeholder: str(props.placeholder) ?? 'Search...',
    debounceMs: Math.max(0, toNumber(props.debounce_ms ?? props.debounceMs) || 0),
    onSearch: actionsFrom(props.on_search ?? props.onSearch, row),
    onClear: actionsFrom(props.on_clear ?? props.onClear, row),
    ...inputColors(props),
  }
}

function inputColors(props: Record<string, unknown>) {
  return {
    textColor: str(props.text_color) ?? undefined,
    placeholderColor: str(props.placeholder_color) ?? undefined,
    backgroundColor: str(props.background_color) ?? undefined,
    borderColor: str(props.border_color) ?? undefined,
  }
}

function buildNode(
  node: Record<string, unknown>,
  vars: DivVars,
  row: RowContext,
  path: string,
): RenderNode {
  const rawType = typeof node.type === 'string' ? node.type : 'container'
  const customType = str(node.custom_type) ?? rawType
  const visibility = resolveVisibility(node, vars, row)
  const base: NodeBase = {
    key: path,
    id: typeof node.id === 'string' ? node.id : undefined,
    visibility,
    box: boxStyle(node, vars, row),
    actions: toRenderActions(node, row),
  }

  if (visibility === 'gone') return { ...base, kind: 'nothing', type: rawType }

  // `divkit-normalize.mjs` moves a block's visual props into `custom_props` and leaves the
  // actions on the outer node. Dispatch on the effective type for both raw and normalized cards.
  if (customType === 'button') {
    return { ...base, kind: 'button', ...buttonProps(node, vars, row) }
  }
  if (isChartType(customType) || isChartType(rawType)) {
    return { ...base, kind: 'chart', spec: parseChart(node, vars, row) }
  }
  if (customType === 'json_list') {
    return { ...base, kind: 'json_list', ...jsonListProps(node, vars, row, path) }
  }
  if (customType === 'date_input') {
    return { ...base, kind: 'date_input', ...dateInputProps(node, row) }
  }
  if (customType === 'search_input') {
    return { ...base, kind: 'search_input', ...searchInputProps(node, row) }
  }
  if (customType === 'sdui_nav') {
    const props = (node.custom_props as Record<string, unknown>) ?? node
    const rawPages = Array.isArray(props.cards) ? props.cards : []
    const pages = rawPages
      .filter((entry): entry is Record<string, unknown> => !!entry && typeof entry === 'object')
      .map((entry, index) => {
        const id = str(entry.id) ?? `page${index}`
        const div = entry.div as Record<string, unknown> | undefined
        return {
          id,
          node: div ? buildNode(div, vars, row, `${path}/nav${index}`) : { ...base, kind: 'nothing' as const, type: 'container' },
        }
      })
    const rawTabs = Array.isArray(props.tabs) ? props.tabs : []
    const tabs = rawTabs
      .filter((entry): entry is Record<string, unknown> => !!entry && typeof entry === 'object')
      .map((entry) => ({
        id: str(entry.id) ?? '',
        label: str(entry.label) ?? str(entry.id) ?? '',
        icon: str(entry.icon) ?? 'home',
        actions: toRenderActions(entry, row),
      }))
    return {
      ...base,
      kind: 'nav',
      initial: str(props.initial) ?? pages[0]?.id ?? '',
      pages,
      tabs,
      surface: str(props.background_color) ?? undefined,
      activeColor: str(props.tab_active_color) ?? undefined,
      inactiveColor: str(props.tab_inactive_color) ?? undefined,
      indicatorColor: str(props.tab_indicator_color) ?? undefined,
      elevation: int(props.tab_bar_elevation) ?? undefined,
      labelSize: int(props.tab_label_size) ?? undefined,
    }
  }
  if (BLOCK_TYPES.has(customType)) {
    return { ...base, kind: 'block', block: blockProps(customType, node, vars, row, path) }
  }

  switch (rawType) {
    case 'container': {
      const orientation = str(node.orientation) ?? 'vertical'
      return {
        ...base,
        kind: 'container',
        layout: orientation === 'horizontal' ? 'horizontal' : orientation === 'overlap' ? 'overlap' : 'vertical',
        spacing: int(node.item_spacing) ?? 0,
        children: children(node.items, vars, row, path),
      }
    }
    case 'gallery':
      return {
        ...base,
        kind: 'gallery',
        layout: str(node.orientation) === 'vertical' ? 'vertical' : 'horizontal',
        spacing: int(node.item_spacing) ?? 0,
        children: children(node.items, vars, row, path),
      }
    case 'grid':
      return {
        ...base,
        kind: 'grid',
        columnCount: clamp(int(node.column_count) ?? 2, 1, 4),
        spacing: int(node.item_spacing) ?? 0,
        children: children(node.items, vars, row, path),
      }
    case 'text':
      return { ...base, kind: 'text', ...textProps(node, vars, row) }
    case 'input': {
      const variable = str(node.text_variable) ?? 'user.input_text'
      return {
        ...base,
        kind: 'input',
        variable,
        hint: str(node.hint_text) ?? 'Enter value...',
        value: display(vars[variable] ?? ''),
      }
    }
    case 'separator': {
      const delimiter = (node.delimiter_style as Record<string, unknown>) ?? {}
      return {
        ...base,
        kind: 'separator',
        color: evalExpr(str(delimiter.color) ?? '#1E293B', vars, row),
        thickness: int(delimiter.width) ?? 1,
        orientation: str(delimiter.orientation) === 'vertical' ? 'vertical' : 'horizontal',
      }
    }
    case 'image': {
      const source = str(node.image_url) ?? str(node.icon) ?? str((node.custom_props as Record<string, unknown>)?.icon)
      const resolved = source ? evalExpr(source, vars, row) : ''
      if (!resolved) return { ...base, kind: 'nothing', type: rawType }
      return {
        ...base,
        kind: 'image',
        source: resolved,
        bitmap: !/^icons:\/\//.test(resolved),
        scale: str(node.scale) ?? 'fit',
        placeholderColor: str(node.placeholder_color) ?? undefined,
        size: int((node.width as Record<string, unknown>)?.value) ?? int((node.height as Record<string, unknown>)?.value) ?? int(node.size) ?? 24,
        tint: str(node.tint) ?? str(node.tint_color) ?? str(node.text_color) ?? undefined,
        align: alignOf(str(node.alignment_horizontal), ['left', 'start'], ['right', 'end']),
        contentDescription:
          str(node.content_description) ??
          str((node.accessibility as Record<string, unknown> | undefined)?.description) ??
          resolved,
      }
    }
    case 'state': {
      const states = stateEntries(node, vars, row, path, base)
      const variable = str(node.state_id_variable)
      const requested = variable ? display(vars[variable] ?? '') : ''
      const defaultId = str(node.default_state_id) ?? states[0]?.id ?? ''
      const active = states.find((entry) => entry.id === (requested || defaultId)) ?? states[0]
      return {
        ...base,
        kind: 'state',
        stateVariable: variable ?? undefined,
        stateId: active?.id ?? defaultId,
        child: active?.node ?? { ...base, kind: 'nothing', type: rawType },
      }
    }
    default:
      break
  }

  // Unknown type, or a `custom` block Android does not implement (sdui_signature,
  // sdui_numpad, plugin types): the device renders nothing.
  return { ...base, kind: 'nothing', type: rawType }
}

function stateEntries(
  node: Record<string, unknown>,
  vars: DivVars,
  row: RowContext,
  path: string,
  base: NodeBase,
): Array<{ id: string; node: RenderNode }> {
  const raw = Array.isArray(node.states) ? node.states : []
  return raw
    .filter((entry): entry is Record<string, unknown> => !!entry && typeof entry === 'object')
    .map((entry, index) => {
      const id = str(entry.state_id) ?? String(index)
      const div = entry.div as Record<string, unknown> | undefined
      return {
        id,
        node: div ? buildNode(div, vars, row, `${path}/state${index}`) : { ...base, kind: 'nothing' as const, type: 'state' },
      }
    })
}

function jsonListProps(
  node: Record<string, unknown>,
  vars: DivVars,
  row: RowContext,
  path: string,
): Omit<JsonListNode, keyof NodeBase | 'kind'> {
  const props = (node.custom_props as Record<string, unknown>) ?? node
  const dataVar = str(props.data_var) ?? 'user.items'
  const emptyText = str(props.empty_text) ?? 'No records'
  const itemSpacing = int(props.item_spacing) ?? 8
  const rowCard = props.row_card as Record<string, unknown> | undefined
  const rows = parseRows(vars[dataVar])
  return {
    dataVar,
    emptyText,
    itemSpacing,
    rows: rowCard
      ? rows
          .map((item, index) => buildNode(rowCard, vars, item, `${path}/row${index}`))
          .filter((node) => node.visibility !== 'gone')
      : [],
  }
}

function textProps(node: Record<string, unknown>, vars: DivVars, row: RowContext) {
  const weight = str(node.font_weight) ?? 'regular'
  return {
    text: evalExpr(str(node.text) ?? '', vars, row),
    fontSize: int(node.font_size) ?? 14,
    fontWeight: weight === 'bold' ? ('bold' as const) : weight === 'medium' || weight === 'semibold' ? ('medium' as const) : weight === 'light' ? ('light' as const) : ('regular' as const),
    color: evalExpr(str(node.text_color) ?? '#F8FAFC', vars, row),
    align: alignOf(str(node.alignment_horizontal), ['center', 'middle'], ['right', 'end']),
    monospace: str(node.font_family) === 'monospace',
    maxLines: int(node.max_lines) ?? undefined,
    lineHeight: int(node.line_height) ?? undefined,
  }
}

function buttonProps(node: Record<string, unknown>, vars: DivVars, row: RowContext) {
  const props = (node.custom_props as Record<string, unknown>) ?? node
  const background = evalExpr(str(props.background_color) ?? '#2563EB', vars, row)
  return {
    text: evalExpr(str(props.text) ?? 'Action', vars, row),
    subtitle: props.subtitle === undefined ? undefined : evalExpr(str(props.subtitle) ?? '', vars, row),
    background,
    textColor: evalExpr(str(props.text_color) ?? '#FFFFFF', vars, row),
    radius: int(props.corner_radius) ?? 10,
    icon: str(props.icon) ?? undefined,
    align: ['left', 'start'].includes(str(props.text_alignment_horizontal) ?? '') ? ('left' as const) : ('center' as const),
    fontSize: int(props.font_size) ?? 14,
  }
}

function blockProps(
  type: string,
  node: Record<string, unknown>,
  vars: DivVars,
  row: RowContext,
  path: string,
): BlockProps {
  const props = (node.custom_props as Record<string, unknown>) ?? node
  const text = (key: string, fallback = '') => evalExpr(str(props[key]) ?? fallback, vars, row)

  switch (type) {
    case 'sticky_footer':
      return {
        type: 'sticky_footer',
        body: children(props.body, vars, row, `${path}/body`),
        footer: children(props.footer, vars, row, `${path}/footer`),
      }
    case 'segmented':
    case 'bottom_tabs':
      return {
        type,
        items: segmentItems(props.items, row),
        activeValue: text('active_value'),
      }
    case 'progress_ring':
      return {
        type: 'progress_ring',
        fraction: toNumber(text('value', '0')),
        label: text('label'),
        caption: text('caption'),
      }
    case 'text_field':
      return {
        type: 'text_field',
        label: text('label'),
        variable: text('variable') || text('text_variable', 'user.input_text'),
        placeholder: text('placeholder'),
      }
    case 'scan_chips': {
      const chunksVar = text('chunks_var', 'chunks')
      const chunks = chunkStrings(vars[chunksVar])
      return { type: 'scan_chips', chunks, expected: Math.trunc(toNumber(text('expected', '0'))) }
    }
    case 'qr_controls':
      return {
        type: 'qr_controls',
        index: Math.trunc(toNumber(text('index', '0'))),
        count: Math.trunc(toNumber(text('count', '0'))),
        prev: toRenderActions((props.prev as Record<string, unknown>) ?? {}, row),
        next: toRenderActions((props.next as Record<string, unknown>) ?? {}, row),
      }
    case 'fab':
      return { type: 'fab', label: text('label'), actions: toRenderActions(props, row) }
    case 'toast':
      return { type: 'toast', text: text('text') }
    case 'camera_viewfinder':
      return { type: 'camera_viewfinder', hint: text('hint') }
    case 'inline_banner':
      return { type: 'inline_banner', text: text('text'), tone: text('tone', 'info') }
    case 'form_modal':
    case 'bottom_sheet': {
      const primary = props.primary as Record<string, unknown> | undefined
      const secondary = props.secondary as Record<string, unknown> | undefined
      const dismiss = props.dismiss as Record<string, unknown> | undefined
      return {
        type,
        // Kotlin `flag()`: only the literal "true" is true.
        visible: text('visible', 'false') === 'true',
        title: text('title'),
        body: children(props.body, vars, row, `${path}/body`),
        primaryLabel: text('primary_label') || undefined,
        primaryActions: toRenderActions(primary ?? {}, row),
        secondaryLabel: text('secondary_label') || undefined,
        secondaryActions: toRenderActions(secondary ?? {}, row),
        dismissActions: toRenderActions(dismiss ?? {}, row),
      }
    }
    default:
      return { type: 'toast', text: '' }
  }
}

function segmentItems(raw: unknown, row: RowContext): SegmentItem[] {
  if (!Array.isArray(raw)) return []
  return raw
    .filter((item): item is Record<string, unknown> => !!item && typeof item === 'object')
    .map((item) => ({
      value: str(item.value) ?? '',
      label: str(item.label) ?? str(item.value) ?? '',
      icon: str(item.icon) ?? undefined,
      actions: toRenderActions(item, row),
    }))
}

/** `scan_chips` accepts either a string array or `[{ chunk }]` rows. */
function chunkStrings(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value
      .map((item) => (item && typeof item === 'object' ? str((item as Record<string, unknown>).chunk) ?? '' : display(item)))
      .filter((item) => item.length > 0)
  }
  if (typeof value === 'string') {
    const text = value.trim()
    if (text.startsWith('[')) {
      try {
        return chunkStrings(JSON.parse(text))
      } catch {
        return []
      }
    }
  }
  return []
}

function children(raw: unknown, vars: DivVars, row: RowContext, path: string): RenderNode[] {
  if (!Array.isArray(raw)) return []
  const out: RenderNode[] = []
  raw.forEach((child, index) => {
    if (!child || typeof child !== 'object' || Array.isArray(child)) return
    const node = buildNode(child as Record<string, unknown>, vars, row, `${path}/${index}`)
    // `gone` removes the node from layout, so it is not part of the children list.
    if (node.visibility !== 'gone') out.push(node)
  })
  return out
}

function resolveVisibility(node: Record<string, unknown>, vars: DivVars, row: RowContext): Visibility {
  const raw = str(node.visibility)
  if (!raw) return 'visible'
  const resolved = evalExpr(raw, vars, row)
  return resolved === 'gone' || resolved === 'invisible' ? resolved : 'visible'
}

function boxStyle(node: Record<string, unknown>, vars: DivVars, row: RowContext): BoxStyle {
  const backgroundNode = node.background
  const arrayColor = Array.isArray(backgroundNode)
    ? str((backgroundNode[0] as Record<string, unknown>)?.color)
    : undefined
  const rawBackground = str(node.background_color) ?? arrayColor
  const borderNode = (node.border as Record<string, unknown>) ?? undefined
  const stroke = (borderNode?.stroke as Record<string, unknown>) ?? undefined
  const radius = int(borderNode?.corner_radius) ?? int(node.corner_radius) ?? 0

  return {
    background: rawBackground ? evalExpr(rawBackground, vars, row) : undefined,
    border: stroke
      ? {
          color: evalExpr(str(stroke.color) ?? '#000000', vars, row),
          width: int(stroke.width) ?? 1,
          radius,
        }
      : undefined,
    radius,
    padding: spacing(node.paddings),
    margin: spacing(node.margins),
    width: size(node.width),
    height: size(node.height),
    weight: numberOrNull(node.weight) ?? undefined,
    ...contentAlignment(node, vars, row),
    ...alignmentSelf(node, vars, row),
  }
}

/** DivKit `alignment_*` on a node positions that node inside an `overlap` container. */
function alignmentSelf(node: Record<string, unknown>, vars: DivVars, row: RowContext) {
  const horizontal = evalExpr(str(node.alignment_horizontal) ?? '', vars, row)
  const vertical = evalExpr(str(node.alignment_vertical) ?? '', vars, row)
  const selfHorizontal = { left: 'start', start: 'start', center: 'center', right: 'end', end: 'end', stretch: 'stretch' }[
    horizontal.trim()
  ] as 'start' | 'center' | 'end' | 'stretch' | undefined
  const selfVertical = { top: 'start', start: 'start', center: 'center', bottom: 'end', end: 'end', stretch: 'stretch' }[
    vertical.trim()
  ] as 'start' | 'center' | 'end' | 'stretch' | undefined
  return {
    ...(selfHorizontal ? { selfHorizontal } : {}),
    ...(selfVertical ? { selfVertical } : {}),
  }
}

/** Kotlin `RenderDivNode` maps `content_alignment_*` onto the container cross/main axes. */
function contentAlignment(node: Record<string, unknown>, vars: DivVars, row: RowContext) {
  const horizontal = evalExpr(str(node.content_alignment_horizontal) ?? '', vars, row)
  const vertical = evalExpr(str(node.content_alignment_vertical) ?? '', vars, row)
  const alignHorizontal = { left: 'flex-start', center: 'center', right: 'flex-end' }[horizontal.trim()] as
    | 'flex-start'
    | 'center'
    | 'flex-end'
    | undefined
  const alignVertical = { top: 'flex-start', center: 'center', bottom: 'flex-end', start: 'flex-start', end: 'flex-end' }[vertical.trim()] as
    | 'flex-start'
    | 'center'
    | 'flex-end'
    | undefined
  return {
    ...(alignHorizontal ? { alignHorizontal } : {}),
    ...(alignVertical ? { alignVertical } : {}),
  }
}

function spacing(raw: unknown): Spacing | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const obj = raw as Record<string, unknown>
  return {
    left: int(obj.left) ?? 0,
    top: int(obj.top) ?? 0,
    right: int(obj.right) ?? 0,
    bottom: int(obj.bottom) ?? 0,
  }
}

function size(raw: unknown): SizeSpec | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const obj = raw as Record<string, unknown>
  const type = str(obj.type)
  if (type === 'fixed') return { type: 'fixed', value: int(obj.value) ?? 0 }
  if (type === 'weighted') return { type: 'weighted', weight: numberOrNull(obj.weight) ?? 1 }
  if (type === 'match_parent') {
    const weight = numberOrNull(obj.weight)
    return weight && weight > 0 ? { type: 'weighted', weight } : { type: 'match_parent' }
  }
  if (type === 'wrap_content') return { type: 'wrap_content' }
  return undefined
}

/** Card variable declarations, coerced like the device's initial-variable batch. */
/**
 * The stacking hint for one child of an `overlap` container.
 *
 * DivKit draws an `overlap` parent's children in order, so the last one is on top — which is what
 * a card relies on when it mounts its modal layers beside the page. A CSS grid stack does not give
 * that for free: a *positioned* descendant (every `input`/`search_input` wrapper is
 * `position: relative`) paints above its non-positioned siblings whatever the DOM order, so a
 * card's search field drew on top of the modal panel it had just opened. A z-index on each stacked
 * child makes that child a stacking context, which traps those descendants inside it and leaves
 * the order to the child's own index.
 */
export const stackStyle = (index: number) => ({ gridArea: 'stack', zIndex: index + 1 })

export function seedVariables(card: unknown, vars: DivVars): DivVars {
  const root = (card as Record<string, unknown>)?.card as Record<string, unknown> | undefined
  const declarations = root?.variables
  if (!Array.isArray(declarations)) return vars
  const next = { ...vars }
  for (const declaration of declarations) {
    if (!declaration || typeof declaration !== 'object') continue
    const obj = declaration as Record<string, unknown>
    const name = str(obj.name)
    if (!name || !isValidVariableName(name) || name in next) continue
    next[name] = coerceDeclared(obj.type, obj.value)
  }
  return next
}

function coerceDeclared(type: unknown, value: unknown): DivValue {
  switch (str(type) ?? 'string') {
    case 'integer':
      return Math.trunc(toNumber(value))
    case 'number':
      return toNumber(value)
    case 'boolean':
      return value === true || value === 'true'
    case 'array':
      return Array.isArray(value) ? value.map((item) => (item && typeof item === 'object' ? JSON.stringify(item) : display(item))) : []
    case 'dict':
    case 'object':
      return value && typeof value === 'object' && !Array.isArray(value) ? (value as DivVars) : {}
    default:
      return typeof value === 'string' ? value : display(value)
  }
}

function alignOf(
  raw: string | null,
  [centerA, centerB]: [string, string],
  [rightA, rightB]: [string, string],
): 'left' | 'center' | 'right' {
  if (raw === centerA || raw === centerB) return 'center'
  if (raw === rightA || raw === rightB) return 'right'
  return 'left'
}

function str(value: unknown): string | null {
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  return null
}

function int(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.trunc(value)
  if (typeof value === 'string' && /^-?\d+$/.test(value.trim())) return Number(value)
  return null
}

function numberOrNull(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) return Number(value)
  return null
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}
