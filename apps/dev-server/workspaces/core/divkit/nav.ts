import { DivCustom, DivState, expression as divExpression, SafeDivExpression } from '@divkitframework/jsonbuilder'
import type { DivNode } from '../kit/div.ts'

/**
 * Two navigation primitives, on purpose:
 *
 * - `nav` is the custom `sdui_nav` div. It owns a real push/pop history, so a
 *   single card document can hold several pages and `nav://push|pop|replace|reset`
 *   switches between them. Native `DivState` cannot express a stack.
 * - `state` is the native `DivState` node. It switches one active child through
 *   `state_id_variable` (or `default_state_id`), which is enough for simple tabs.
 */

export interface NavPage {
  /** Page id the `nav://…?id=` actions target. */
  id: string
  /** Raw page body. */
  div: DivNode
}

/** A footer tab pinned by `sdui_nav`; its id must also be one of the pages. */
export interface NavTab {
  id: string
  label: string
  icon: string
  actions?: DivNode[]
}

/**
 * jsonbuilder classes keep optional props as own keys set to `undefined`. The
 * authoring validator walks `Object.keys`, so normalise to the exact JSON shape
 * the generator writes.
 *
 * Two escape-proofing rules keep a card's expressions alive through the final
 * `divCard` serialization (`Card.toJSON` → `escapeCard`):
 *
 * 1. `SafeDivExpression` instances pass through untouched — `escapeCard` only
 *    escapes *plain* strings, so flattening an expression into a string (what a
 *    JSON round-trip does) would make the next `divCard` write `\@{…}` — dead
 *    text on device and in the preview.
 * 2. A plain string that carries `@{…}` is promoted to a `SafeDivExpression`.
 *    DivKit evaluates `@{…}` in strings anyway (that is how `json_list` row
 *    cards and payload placeholders work), so this preserves the intended
 *    semantics instead of freezing the text.
 */
const isSafeExpr = (value: unknown): value is SafeDivExpression =>
  value instanceof SafeDivExpression

const plainValue = (value: unknown): unknown => {
  if (value === undefined) return undefined
  if (value === null) return null
  if (isSafeExpr(value)) return value
  if (typeof value === 'string') {
    return value.includes('@{') ? divExpression(value) : value
  }
  if (typeof value === 'number' || typeof value === 'boolean') return value
  if (Array.isArray(value)) return value.map((item) => plainValue(item) ?? null)
  const out: Record<string, unknown> = {}
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    if (child === undefined) continue
    out[key] = plainValue(child)
  }
  return out
}

const plain = (node: unknown): DivNode => plainValue(node) as DivNode

/**
 * Escape-proof deep clone for a whole card body — same rules as `plain`, exported
 * for `divKitCard` so every card document (not just `nav`/`state` nodes) survives
 * `divCard`'s `escapeCard` with its expressions intact.
 */
export const escapeProof = plainValue

/**
 * Footer chrome. Every value is optional: with none set the bar takes the page's own surface and
 * a palette that contrasts with it, which is what a card that does not care about chrome wants.
 */
export interface NavStyle {
  /** Bar surface. Defaults to the page background. */
  background_color?: string
  tab_active_color?: string
  tab_inactive_color?: string
  tab_indicator_color?: string
  /** Bar elevation in dp. */
  tab_bar_elevation?: number
  /** Tab label size in sp. */
  tab_label_size?: number
}

export interface NavOptions {
  /** Page shown first. Must be one of `cards`. */
  initial: string
  cards: NavPage[]
  /** Footer navigation tabs. Omitted for a plain push/pop stack. */
  tabs?: NavTab[]
  /** Footer colours and metrics, straight from the card. */
  style?: NavStyle
  id?: string
}

export const nav = (opts: NavOptions): DivNode => {
  if (opts.cards.length === 0) throw new Error('nav: at least one page is required')
  const ids = opts.cards.map((page) => page.id)
  if (new Set(ids).size !== ids.length) throw new Error('nav: duplicate page ids')
  if (!ids.includes(opts.initial)) throw new Error(`nav: initial page "${opts.initial}" is not in cards`)
  for (const tab of opts.tabs ?? []) {
    if (!ids.includes(tab.id)) throw new Error(`nav: tab "${tab.id}" is not in cards`)
  }

  const node = new DivCustom({
    custom_type: 'sdui_nav',
    width: { type: 'match_parent' },
    height: { type: 'match_parent' },
    custom_props: {
      initial: opts.initial,
      cards: opts.cards,
      ...(opts.tabs ? { tabs: opts.tabs } : {}),
      ...(opts.style ?? {}),
    },
  } as any)
  if (opts.id) (node as unknown as { id: string }).id = opts.id
  return plain(node)
}

export interface StatePage {
  /** State id written into `state_id_variable`. */
  id: string
  div: DivNode
}

export interface StateOptions {
  id?: string
  /** Variable whose string value selects the active state. */
  stateIdVariable?: string
  /** State shown when the variable is empty/unknown. Defaults to the first state. */
  defaultStateId?: string
  states: StatePage[]
}

export const state = (opts: StateOptions): DivNode => {
  if (opts.states.length === 0) throw new Error('state: at least one state is required')
  const ids = opts.states.map((entry) => entry.id)
  if (new Set(ids).size !== ids.length) throw new Error('state: duplicate state ids')
  const defaultStateId = opts.defaultStateId ?? ids[0]
  if (!ids.includes(defaultStateId)) throw new Error(`state: default "${defaultStateId}" is not a state id`)

  const node = new DivState({
    ...(opts.stateIdVariable ? { state_id_variable: opts.stateIdVariable } : {}),
    default_state_id: defaultStateId,
    states: opts.states.map((entry) => ({ state_id: entry.id, div: entry.div as never })),
  })
  if (opts.id) (node as unknown as { id: string }).id = opts.id
  return plain(node)
}
