import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = join(import.meta.dirname, '..', 'client', 'public', 'workspaces')

const walk = (node: unknown, visit: (node: Record<string, unknown>) => void): void => {
  if (!node || typeof node !== 'object') return
  if (Array.isArray(node)) {
    node.forEach((child) => walk(child, visit))
    return
  }
  const record = node as Record<string, unknown>
  visit(record)
  Object.values(record).forEach((child) => walk(child, visit))
}

const jsonFiles = (dir: string): string[] =>
  readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry)
    if (statSync(path).isDirectory()) return entry === 'collections' ? [] : jsonFiles(path)
    return entry.endsWith('.json') ? [path] : []
  })

const slugs = readdirSync(ROOT).filter((entry) => statSync(join(ROOT, entry)).isDirectory())

const cardsOf = (slug: string) =>
  jsonFiles(join(ROOT, slug)).map((path) => ({ path, document: JSON.parse(readFileSync(path, 'utf8')) }))

const nodesOf = (slug: string) => {
  const seen: { path: string; node: Record<string, unknown> }[] = []
  for (const { path, document } of cardsOf(slug)) walk(document, (node) => seen.push({ path, node }))
  return seen
}

describe('search and date fields use the custom blocks', () => {
  it('binds every search variable to a search_input, never a plain input', () => {
    for (const slug of slugs) {
      const nodes = nodesOf(slug)
      const plainSearchInputs = nodes.filter(
        ({ node }) =>
          node.type === 'input' &&
          /(^|\.)\w*search$/i.test(String((node as { text_variable?: string }).text_variable ?? '')),
      )
      expect(plainSearchInputs.map(({ path }) => path), `${slug}: search field is a plain input`).toEqual([])
    }
  })

  it('declares variable and debounce on every search_input', () => {
    for (const slug of slugs) {
      for (const { path, node } of nodesOf(slug)) {
        if (node.custom_type !== 'search_input') continue
        const props = node.custom_props as Record<string, unknown>
        expect(typeof props.variable, `${path}: variable`).toBe('string')
        // A search that only fires on IME Search leaves the list stale while typing.
        expect(props.debounce_ms, `${path}: debounce_ms`).toBeGreaterThan(0)
      }
    }
  })

  it('dismisses a QR sheet the same way its Close button does', () => {
    // Back / scrim / swipe used to be a `div-action://set_variable` URL, which round-trips
    // through the router and left the 600ms carousel running. The dismiss must carry the typed
    // pair (auto-swap off, then closed) so it runs in memory like the Close button.
    // The Z-report sheet is mounted once at the hub root, so both POS and Sales open the same
    // sheet by flipping a variable — the card that owns it is the hub, not the sales page.
    const sheets: Array<{ slug: string; path: string; state: string; auto: string }> = [
      { slug: 'owner-pos', path: 'card.json', state: 'owner.show_z_sheet', auto: 'owner.z_auto_swap' },
      { slug: 'customer-pos', path: 'tools/cust_profile.json', state: 'cust.show_profile_qr_sheet', auto: 'cust.p_auto_swap' },
    ]
    for (const sheet of sheets) {
      const doc = JSON.parse(readFileSync(join(ROOT, sheet.slug, sheet.path), 'utf8')) as Record<string, unknown>
      const actions = findBottomSheet(doc)
      expect(actions, `${sheet.slug}: no bottom_sheet dismiss`).toBeTruthy()
      const names = (actions ?? []).map((a) => (a.typed as Record<string, unknown> | undefined)?.variable_name)
      expect(names, `${sheet.slug}: dismiss actions`).toEqual([sheet.auto, sheet.state])
      for (const action of actions ?? []) {
        expect((action.typed as Record<string, unknown>).type).toBe('set_variable')
        expect(action.url, `${sheet.slug}: dismiss must not use a URL action`).toBeUndefined()
      }
    }
  })

  it('ships date URLs whose @{...} spans are not percent-encoded', () => {
    // `%40%7B…%7D` is not an expression: the engine parses the URL, then evaluates `@{…}` against
    // the live variables. An encoded span reached `DateOps` as literal text and fell back to now().
    for (const slug of slugs) {
      for (const { path, node } of nodesOf(slug)) {
        const url = typeof node.url === 'string' ? node.url : ''
        if (!url.startsWith('date://')) continue
        expect(url.includes('%40%7B'), `${path}: encoded expression in ${url}`).toBe(false)
      }
    }
  })

  it('binds every date entry to a date_input that publishes a readable label', () => {
    for (const slug of slugs) {
      const nodes = nodesOf(slug)
      const plainDateInputs = nodes.filter(
        ({ node }) =>
          node.type === 'input' &&
          /(_date|_due|_join|_start)$/i.test(String((node as { text_variable?: string }).text_variable ?? '')),
      )
      expect(plainDateInputs.map(({ path }) => path), `${slug}: date field is a plain input`).toEqual([])

      for (const { path, node } of nodes) {
        if (node.custom_type !== 'date_input') continue
        const props = node.custom_props as Record<string, unknown>
        expect(props.mode, `${path}: mode`).toBe('date')
        expect(props.format, `${path}: format`).toBe('yyyy-MM-dd')
        const actions = (props.on_change as { actions?: { url?: string }[] } | undefined)?.actions ?? []
        expect(
          actions.some((action) => String(action.url ?? '').startsWith('date://format')),
          `${path}: on_change formats the picked day through date://`,
        ).toBe(true)
      }
    }
  })
})

/** The `dismiss` action list of the first `bottom_sheet` in a card document. */
function findBottomSheet(node: unknown): Array<Record<string, unknown>> | undefined {
  if (Array.isArray(node)) {
    for (const item of node) {
      const hit = findBottomSheet(item)
      if (hit) return hit
    }
    return undefined
  }
  if (!node || typeof node !== 'object') return undefined
  const obj = node as Record<string, unknown>
  if (obj.custom_type === 'bottom_sheet') {
    const props = obj.custom_props as Record<string, unknown> | undefined
    const dismiss = props?.dismiss as { actions?: Array<Record<string, unknown>> } | undefined
    if (dismiss?.actions) return dismiss.actions
  }
  for (const value of Object.values(obj)) {
    const hit = findBottomSheet(value)
    if (hit) return hit
  }
  return undefined
}
