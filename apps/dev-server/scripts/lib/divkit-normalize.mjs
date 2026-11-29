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

  const node = {}
  for (const [key, child] of Object.entries(value)) node[key] = normalizeTree(child)

  const type = node.type
  if (typeof type !== 'string' || !CUSTOM_BLOCKS.has(type)) return node

  const root = {}
  const props = { ...(node.custom_props ?? {}) }
  for (const [key, child] of Object.entries(node)) {
    if (key === 'custom_type' || key === 'custom_props') continue
    if (NODE_ROOT_KEYS.has(key)) root[key] = child
    else props[key] = child
  }

  return {
    ...root,
    type: 'custom',
    custom_type: type,
    ...(Object.keys(props).length > 0 ? { custom_props: props } : {}),
  }
}

/** True for bundle entries that hold a card document. */
export function isCardDocumentPath(path) {
  return path === 'card.json' || /^tools\/[^/]+\.json$/.test(path)
}
