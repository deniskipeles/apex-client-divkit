import {
  DivContainer,
  DivGallery,
  DivGrid,
  DivImage,
  DivInput,
  DivSeparator,
  DivText,
  expression as divExpression,
  fixed,
  matchParent,
  weighted,
  wrapContent,
} from '@divkitframework/jsonbuilder'
import type { DivExpression, DivSize } from '@divkitframework/jsonbuilder'
import { palette, radius, space, type as ramp } from './tokens.ts'

export { fixed, matchParent, weighted, wrapContent }

/**
 * DivKit expression literal: `@{user.total > 0 ? 'a' : 'b'}`.
 *
 * Returns jsonbuilder's branded `DivExpression` so a value placed in `visibility`, `text` or
 * `value` type-checks against the real DivKit property types instead of being cast away.
 */
export const expression = (body: string): DivExpression =>
  divExpression(body.startsWith('@{') ? body : `@{${body}}`)
export type { DivSize, DivExpression }

/** A literal or a DivKit expression; DivKit resolves both for `text`/`value` fields. */
export type DivTextValue = string | DivExpression

/** Workspace cards are serialized to JSON by the generator; the runtime shape is free-form. */
export type DivNode = any

export interface TextOptions {
  text: DivTextValue
  size?: number
  weight?: 'light' | 'regular' | 'medium' | 'bold'
  color?: string
  align?: 'left' | 'center' | 'right'
  lines?: number
  fontFamily?: 'monospace'
  marginTop?: number
  marginBottom?: number
  width?: DivSize
  id?: string
}

export const text = (opts: TextOptions): DivNode => {
  const props: Record<string, unknown> = {
    text: opts.text,
    font_size: opts.size ?? ramp.body,
    font_weight: opts.weight ?? 'regular',
    text_color: opts.color ?? palette.text,
  }
  if (opts.align) props.text_alignment_horizontal = opts.align
  if (opts.lines) props.max_lines = opts.lines
  if (opts.fontFamily) props.font_family = opts.fontFamily
  if (opts.width) props.width = opts.width
  if (opts.id) props.id = opts.id
  if (opts.marginTop !== undefined || opts.marginBottom !== undefined) {
    props.margins = { top: opts.marginTop ?? 0, bottom: opts.marginBottom ?? 0 }
  }
  return new DivText(props as any)
}

export interface ContainerOptions {
  items: DivNode[]
  orientation?: 'vertical' | 'horizontal' | 'overlap'
  spacing?: number
  padding?: number | { left?: number; top?: number; right?: number; bottom?: number }
  margin?: number | { left?: number; top?: number; right?: number; bottom?: number }
  background?: string
  radius?: number
  stroke?: { color: string; width: number }
  align?: 'start' | 'center' | 'end'
  width?: DivSize
  height?: DivSize
  weight?: number
  id?: string
}

export const container = (opts: ContainerOptions): DivNode => {
  const props: Record<string, unknown> = {
    orientation: opts.orientation ?? 'vertical',
    items: opts.items,
  }
  if (opts.spacing !== undefined) props.item_spacing = opts.spacing
  if (opts.background) props.background = [{ type: 'solid', color: opts.background }]
  if (opts.align) props.content_alignment_horizontal = opts.align
  if (opts.width) props.width = opts.width
  if (opts.height) props.height = opts.height
  if (opts.weight !== undefined) props.weight = opts.weight
  if (opts.id) props.id = opts.id
  const pad = opts.padding
  if (pad !== undefined) {
    props.paddings = typeof pad === 'number'
      ? { left: pad, top: pad, right: pad, bottom: pad }
      : { left: pad.left ?? 0, top: pad.top ?? 0, right: pad.right ?? 0, bottom: pad.bottom ?? 0 }
  }
  const margin = opts.margin
  if (margin !== undefined) {
    props.margins = typeof margin === 'number'
      ? { left: margin, top: margin, right: margin, bottom: margin }
      : { left: margin.left ?? 0, top: margin.top ?? 0, right: margin.right ?? 0, bottom: margin.bottom ?? 0 }
  }
  if (opts.radius !== undefined || opts.stroke) {
    props.border = {
      corner_radius: opts.radius ?? radius.md,
      ...(opts.stroke ? { stroke: { color: opts.stroke.color, width: opts.stroke.width } } : {}),
    }
  }
  return new DivContainer(props as any)
}

/** Card surface: the repeated panel shape of every generated workspace. */
export const card = (items: DivNode[], opts: { padding?: number; id?: string } = {}): DivNode =>
  container({
    items,
    spacing: space(2),
    padding: opts.padding ?? space(3),
    background: palette.surface,
    radius: radius.lg,
    stroke: { color: palette.line, width: 1 },
    ...(opts.id ? { id: opts.id } : {}),
  })

export interface ButtonOptions {
  text: DivTextValue
  subtitle?: string
  actions: DivNode[]
  tone?: 'primary' | 'secondary' | 'danger' | 'ghost'
  width?: DivSize
  height?: number
  size?: number
  /** Icon reference resolved through the bundled Android catalog. */
  icon?: string
  id?: string
  contentDescription?: string
}

/**
 * A styled action button: a `DivCustom` block so the JSON stays valid DivKit.
 *
 * The actions sit on the DivBase node root, not inside `custom_props` — that is
 * the placement `divkit-normalize.mjs`, the preview render model and its tests
 * all expect (`DivBase.actions` is what DivKit dispatches on tap; the device's
 * button block reads `custom_props.actions` only as a block-level override).
 */
export const button = (opts: ButtonOptions): DivNode => {
  const tone = opts.tone ?? 'primary'
  const bg =
    tone === 'primary' ? palette.primary
    : tone === 'danger' ? palette.danger
    : tone === 'secondary' ? palette.surfaceAlt
    : 'transparent'
  const fg = tone === 'ghost' ? palette.bg : tone === 'secondary' ? palette.text : palette.onPrimary
  const node: DivNode = {
    type: 'custom',
    custom_type: 'button',
    actions: opts.actions,
    custom_props: {
      text: opts.text,
      font_size: opts.size ?? ramp.body,
      font_weight: 'bold',
      text_color: fg,
      background_color: bg,
      corner_radius: radius.md,
      height: fixed(opts.height ?? space(11)),
      width: opts.width ?? matchParent(),
      ...(opts.tone === 'secondary' || opts.tone === 'ghost'
        ? { border: { corner_radius: radius.md, stroke: { color: palette.line, width: 1 } } }
        : {}),
      ...(opts.subtitle ? { subtitle: opts.subtitle } : {}),
      ...(opts.icon ? { icon: opts.icon } : {}),
      ...(opts.contentDescription ? { content_description: opts.contentDescription } : {}),
    },
  }
  if (opts.id) node.id = opts.id
  return node
}

export interface InputOptions {
  textVariable: string
  hint?: string
  id?: string
}

export const input = (opts: InputOptions): DivNode => {
  const props: Record<string, unknown> = {
    text_variable: opts.textVariable,
    text_color: palette.text,
    hint_color: palette.textFaint,
    background: [{ type: 'solid', color: palette.surfaceAlt }],
    border: { corner_radius: radius.md },
    padding: { left: space(3), top: space(2), right: space(3), bottom: space(2) },
  }
  if (opts.hint) props.hint_text = opts.hint
  if (opts.id) props.id = opts.id
  return new DivInput(props as any)
}

export const image = (url: string, opts: { width?: DivSize; height?: DivSize; id?: string } = {}): DivNode => {
  const props: Record<string, unknown> = { image_url: url, scale: 'fit' }
  if (opts.width) props.width = opts.width
  if (opts.height) props.height = opts.height
  if (opts.id) props.id = opts.id
  return new DivImage(props as any)
}

export const separator = (marginTop = space(2), marginBottom = space(2)): DivNode =>
  new DivSeparator({
    delimiter_style: { color: palette.line, orientation: 'horizontal' },
    margins: { top: marginTop, bottom: marginBottom },
  } as any)

/** A `json_list` row count is data, so the height it needs is not knowable at author time. */
const holdsList = (nodes: DivNode[]): boolean =>
  nodes.some((node) => {
    const candidate = node as { custom_type?: string; items?: DivNode[] }
    if (candidate.custom_type === 'json_list') return true
    return Array.isArray(candidate.items) && holdsList(candidate.items)
  })

/**
 * A modal panel: it hugs a short form and fills the scrim when its height is data-driven.
 *
 * DivKit never clamps a `wrap_content` child to the parent's height — a `wrap_content` gallery
 * reports its whole content — so a panel that wraps a `json_list` runs past the scrim as soon as
 * the query returns more rows than fit: the panel ends up centred on a scrim taller than the
 * screen and both ends are clipped. A panel that holds a list (or asks for `fill`) therefore
 * emits `match_parent` on itself and its gallery, so it stops at the scrim's padding — the small
 * gap every modal keeps from the bars — and the gallery scrolls inside it. A short form still
 * wraps, because a panel pinned to the scrim leaves a band under it.
 *
 *   items: [scrollPanel({ background: [solid('#FFFFFF')], items: [...] })]
 */
export const scrollPanel = (props: Record<string, unknown> & { fill?: boolean; items?: DivNode[] }): DivNode => {
  const { items = [], fill, ...rest } = props
  const bounded = fill ?? holdsList(items)
  return new DivContainer({
    ...rest,
    height: bounded ? matchParent() : wrapContent(),
    items: [
      new DivGallery({
        orientation: 'vertical',
        width: matchParent(),
        height: bounded ? matchParent() : wrapContent(),
        items,
      }),
    ],
  } as any)
}

export const gallery = (items: DivNode[], id?: string): DivNode => {
  const props: Record<string, unknown> = { items, orientation: 'horizontal' }
  if (id) props.id = id
  return new DivGallery(props as any)
}

export const grid = (items: DivNode[], columnCount: number, id?: string): DivNode => {
  const props: Record<string, unknown> = { items, column_count: columnCount, orientation: 'horizontal' }
  if (id) props.id = id
  return new DivGrid(props as any)
}
