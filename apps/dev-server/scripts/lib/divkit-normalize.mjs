import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..')
const contract = JSON.parse(readFileSync(join(repoRoot, 'packages/contract/custom-blocks.json'), 'utf8'))

/** Block names the hosts implement as `DivCustom`; everything else is DivKit's own vocabulary. */
export const CUSTOM_BLOCKS = new Set(contract.blocks)

/**
 * DivKit's `DivBase` fields plus the structural keys this repo's blocks read from the node root.
 * Anything else on a custom block belongs in `custom_props`, the only bag DivKit hands to a
 * `DivCustomBlockFactory`.
 */
const NODE_ROOT_KEYS = new Set([
  'id',
  'type',
  'custom_type',
  'custom_props',
  'visibility',
  'alpha',
  'scale',
  'rotate',
  'transform',
  'width',
  'height',
  'weight',
  'margins',
  'paddings',
  'background',
  'border',
  'actions',
  'action',
  'alignment_horizontal',
  'alignment_vertical',
  'content_alignment_horizontal',
  'content_alignment_vertical',
  'row_span',
  'column_span',
  'extensions',
  'transition_in',
  'transition_out',
  'transition_change',
])

/**
 * Rewrites the block names this repo owns into DivKit's `DivCustom` shape:
 * `{type: "custom", custom_type: <name>, custom_props: {...}, <DivBase fields>}`.
 *
 * Cards are authored as plain JSON, so nothing type-checks them. Normalising at bundle time is
 * what keeps a shipped document valid DivKit however the workspace was written.
 */
export function normalizeDivKitDocument(value) {
  // jsonbuilder builds class instances whose `toJSON` renders expressions as `@{...}`. The
  // bundle is JSON anyway, so resolve them once up front; what follows is plain data.
  return normalizeTree(JSON.parse(JSON.stringify(value)))
}

function normalizeTree(value) {
  if (Array.isArray(value)) return value.map(normalizeTree)
  if (value === null || typeof value !== 'object') return value

  const type = value.type
  const blockName = type === 'custom'
    ? (typeof value.custom_type === 'string' && CUSTOM_BLOCKS.has(value.custom_type) ? value.custom_type : null)
    : (typeof type === 'string' && CUSTOM_BLOCKS.has(type) ? type : null)
  if (blockName) return normalizeCustomBlock(value, blockName)

  const node = {}
  for (const [key, child] of Object.entries(value)) node[key] = normalizeTree(child)
  return normalizeShorthand(node)
}

/**
 * A custom block's own props (`background_color`, `corner_radius`, `width`, …) are its API, not
 * DivKit fields, so the props object is never shorthand-normalized. Its nested card documents
 * (nav pages, `json_list` row cards, sheet bodies) still are.
 */
function normalizeCustomBlock(node, blockName) {
  const root = {}
  const props = {}
  for (const [key, child] of Object.entries(node)) {
    if (key === 'custom_type' || key === 'custom_props') continue
    if (NODE_ROOT_KEYS.has(key)) root[key] = normalizeTree(child)
    else props[key] = normalizeTree(child)
  }

  const declared = node.custom_props
  if (declared && typeof declared === 'object' && !Array.isArray(declared)) {
    for (const [key, child] of Object.entries(declared)) props[key] = normalizeTree(child)
  }

  return normalizeShorthand({
    ...root,
    type: 'custom',
    custom_type: blockName,
    ...(Object.keys(props).length > 0 ? { custom_props: props } : {}),
  })
}

/**
 * Converts the shorthands older generators emit into DivKit 33 properties, so a bundle on disk
 * renders exactly like the device's `DivDocument` normalisation:
 * `background_color` → `background`, `corner_radius` → `border.corner_radius`, and container
 * `item_spacing` → child margins. Block props are already inside `custom_props` at this point.
 */
function normalizeShorthand(node) {
  if (!node || typeof node !== 'object' || Array.isArray(node)) return node

  if (
    typeof node.background_color === 'string' &&
    node.background_color.length > 0 &&
    node.background === undefined
  ) {
    node.background = [{ type: 'solid', color: node.background_color }]
  }

  if (typeof node.corner_radius === 'number' && node.corner_radius >= 0) {
    node.border = { ...(node.border ?? {}) }
    if (node.border.corner_radius === undefined) node.border.corner_radius = node.corner_radius
  }

  if (node.type === 'image') {
    const size = typeof node.size === 'number' ? node.size : Number(node.size)
    if (Number.isFinite(size) && size > 0) {
      if (node.width === undefined) node.width = { type: 'fixed', value: size }
      if (node.height === undefined) node.height = { type: 'fixed', value: size }
    }
    const preview = typeof node.preview_height === 'number' ? node.preview_height : Number(node.preview_height)
    if (Number.isFinite(preview) && preview > 0 && node.height === undefined) {
      node.height = { type: 'fixed', value: preview }
    }
    if (typeof node.tint === 'string' && node.tint && node.tint_color === undefined) {
      node.tint_color = node.tint
    }
  }

  const container = node.type === 'container' && Array.isArray(node.items)
  if (container) {
    const orientation = node.orientation === 'horizontal' ? 'horizontal' : 'vertical'
    const axis = orientation === 'horizontal' ? 'width' : 'height'
    const spacing = typeof node.item_spacing === 'number' && node.item_spacing > 0 ? node.item_spacing : 0
    const edge = orientation === 'horizontal' ? 'left' : 'top'
    node.items = node.items.map((child, index) => {
      if (!child || typeof child !== 'object' || Array.isArray(child)) return child
      let next = child
      const weight = Number(next.weight)
      if (Number.isFinite(weight) && weight > 0 && next[axis] === undefined) {
        next = { ...next, [axis]: { type: 'match_parent', weight } }
      }
      if (index > 0 && spacing > 0) {
        const margins = { ...(next.margins ?? {}) }
        if (margins[edge] === undefined) margins[edge] = spacing
        next = { ...next, margins }
      }
      return next
    })
    // DivKit ignores `item_spacing`; the margins above are the spacing. Dropping it also
    // keeps the browser preview from adding a second gap.
    delete node.item_spacing
  }

  return node
}

/** True for bundle entries that hold a card document. */
export function isCardDocumentPath(path) {
  return path === 'card.json' || /^tools\/[^/]+\.json$/.test(path)
}
