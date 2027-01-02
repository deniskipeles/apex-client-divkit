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

/** The kit's default pattern per mode; a card may override it, but then it owns the label too. */
const DATE_INPUT_FORMATS: Record<string, string> = {
  date: 'yyyy-MM-dd',
  time: 'HH:mm',
  datetime: 'yyyy-MM-dd HH:mm',
}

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
        const mode = String(props.mode ?? 'date')
        expect(DATE_INPUT_FORMATS[mode], `${path}: mode`).toBeDefined()
        expect(props.format, `${path}: format`).toBe(DATE_INPUT_FORMATS[mode])
        const actions = (props.on_change as { actions?: { url?: string }[] } | undefined)?.actions ?? []
        expect(
          actions.some((action) => String(action.url ?? '').startsWith('date://format')),
          `${path}: on_change formats the picked day through date://`,
        ).toBe(true)
      }
    }
  })
})

describe('a form picks its foreign keys and pairs its date with a shortcut', () => {
  /** Every node with the parent it sits in, descending into a `json_list` row card as well. */
  const withParents = (
    node: unknown,
    parent: Record<string, unknown> | null = null,
    out: { node: Record<string, unknown>; parent: Record<string, unknown> | null }[] = [],
  ) => {
    if (!node || typeof node !== 'object') return out
    if (Array.isArray(node)) {
      node.forEach((child) => withParents(child, parent, out))
      return out
    }
    const record = node as Record<string, unknown>
    out.push({ node: record, parent })
    for (const [key, child] of Object.entries(record)) {
      // A row card is a document DivKit renders, so its typed actions are DivKit's to evaluate
      // and its layout is a layout: audit it like the card around it.
      if (key === 'custom_props' && child && typeof child === 'object') {
        const props = child as Record<string, unknown>
        if (props.row_card) withParents(props.row_card, null, out)
        continue
      }
      withParents(child, record, out)
    }
    return out
  }

  it('never asks an operator to type a record id', () => {
    const offenders: string[] = []
    for (const slug of slugs) {
      for (const { path, document } of cardsOf(slug)) {
        for (const { node, parent } of withParents(document)) {
          if (node.type !== 'input') continue
          const variable = String(node.text_variable ?? '')
          // A record id names a row in another collection; a loyalty card number is a business
          // key the card carries, and stays a text field.
          const recordId = /(member|customer|item|product|route|cycle|barber|service|loan|staff|supplier|owner)_id$/i
          if (recordId.test(variable)) offenders.push(`${path.replace(ROOT, '')}: ${variable}`)
          if (/e\.g\. *mem_\d/i.test(String(node.hint_text ?? ''))) {
            offenders.push(`${path.replace(ROOT, '')}: ${variable} (hint asks for an id)`)
          }
          void parent
        }
      }
    }
    expect(offenders, 'a foreign key is picked from a modal, never typed').toEqual([])
  })

  it('gives every date field three quarters of the row and its shortcut the last quarter', () => {
    const offenders: string[] = []
    for (const slug of slugs) {
      for (const { path, document } of cardsOf(slug)) {
        for (const { node } of withParents(document)) {
          if (node.custom_type !== 'date_input') continue
          const props = node.custom_props as Record<string, unknown>
          if (String(props.mode ?? 'date') !== 'date') continue
          const width = node.width as { type?: string; weight?: number } | undefined
          if (width?.type !== 'weighted' || width.weight !== 3) {
            offenders.push(`${path.replace(ROOT, '')}: ${String(props.variable)} is not weighted 3`)
          }
        }
      }
    }
    expect(offenders, 'a date picker takes 3/4 of a row shared with its shortcut').toEqual([])
  })

  it('writes the field it sits beside when its shortcut says Today', () => {
    // The kinyozi bug: a Today chip wrote the workspace's `kinyozi.today` stamp, so the form's
    // own day and its label stayed empty and the operator saw "No day picked yet".
    const offenders: string[] = []
    for (const slug of slugs) {
      for (const { path, document } of cardsOf(slug)) {
        for (const { node } of withParents(document)) {
          const url = String(node.url ?? '')
          if (!url.startsWith('date://')) continue
          const query = new URLSearchParams(url.slice(url.indexOf('?') + 1))
          const out = query.get('out')
          if (!out || !/(^|\.)\w*_date$|_due$/.test(out)) continue
          const field = out.replace(/_date$|_due$/, '')
          // A shortcut beside a field must name that field; a stamp (`chama.today`) is fine.
          if (!new RegExp(`${field.replace('.', '\\.')}(_date|_due)?$`).test(out)) {
            offenders.push(`${path.replace(ROOT, '')}: ${url}`)
          }
        }
      }
    }
    expect(offenders).toEqual([])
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

/**
 * DivKit evaluates some card strings itself and the app evaluates others.
 *
 * - DivKit's: a typed action's value (`set_variable`) and every `url` — `DivActionHandler` gets
 *   the url already resolved.
 * - The app's: `payload` objects (`resolvePayloadExpressions`) and `custom_props` (Compose
 *   blocks), both through `DivKitExpression.kt` / `expression.ts`, which also accept snake_case
 *   aliases (`format_date`, `now`, `if`, `coalesce`).
 *
 * A card written against the app's aliases therefore works in the preview and dies on the
 * handset: `@{format_date(now(), …)}` in a typed `set_variable` is an unknown function to
 * DivKit, the write never lands, and the field renders blank. This walks the surfaces DivKit
 * owns and fails on any name it does not ship.
 *
 * Names from `com.yandex.div.evaluable.function.GeneratedBuiltinFunctionProvider`
 * (`com.yandex.div:div-evaluable:33.13.0`).
 */
const DIVKIT_FUNCTIONS = new Set([
  'abs', 'acos', 'addMillis', 'alphaBlend', 'argb', 'asin',
  'atan', 'atan2', 'ceil', 'contains', 'containsKey', 'copySign',
  'cos', 'cot', 'decimalFormat', 'decodeUri', 'div', 'encodeRegex',
  'encodeUri', 'floor', 'formatDateAsLocal', 'formatDateAsLocalWithLocale', 'formatDateAsUTC', 'formatDateAsUTCWithLocale',
  'getArray', 'getArrayBoolean', 'getArrayColor', 'getArrayFromArray', 'getArrayFromDict', 'getArrayInteger',
  'getArrayNumber', 'getArrayOptBoolean', 'getArrayOptColor', 'getArrayOptInteger', 'getArrayOptNumber', 'getArrayOptString',
  'getArrayOptUrl', 'getArrayString', 'getArrayUrl', 'getBoolean', 'getBooleanFromArray', 'getBooleanFromDict',
  'getBooleanValue', 'getColor', 'getColorAlpha', 'getColorBlue', 'getColorFromArray', 'getColorFromDict',
  'getColorGreen', 'getColorRed', 'getColorValue', 'getDay', 'getDayOfWeek', 'getDict',
  'getDictBoolean', 'getDictColor', 'getDictFromArray', 'getDictFromDict', 'getDictInteger', 'getDictKeys',
  'getDictNumber', 'getDictOptBoolean', 'getDictOptColor', 'getDictOptInteger', 'getDictOptNumber', 'getDictOptString',
  'getDictOptUrl', 'getDictString', 'getDictUrl', 'getDictValues', 'getHours', 'getInteger',
  'getIntegerFromArray', 'getIntegerFromDict', 'getIntegerValue', 'getIntervalHours', 'getIntervalMinutes', 'getIntervalSeconds',
  'getIntervalTotalDays', 'getIntervalTotalHours', 'getIntervalTotalMinutes', 'getIntervalTotalSeconds', 'getIntervalTotalWeeks', 'getKeys',
  'getMillis', 'getMinutes', 'getMonth', 'getNumber', 'getNumberFromArray', 'getNumberFromDict',
  'getNumberValue', 'getOptArrayFromArray', 'getOptArrayFromDict', 'getOptBooleanFromArray', 'getOptBooleanFromDict', 'getOptColorFromArray',
  'getOptColorFromDict', 'getOptDictFromArray', 'getOptDictFromDict', 'getOptIntegerFromArray', 'getOptIntegerFromDict', 'getOptNumberFromArray',
  'getOptNumberFromDict', 'getOptStringFromArray', 'getOptStringFromDict', 'getOptUrlFromArray', 'getOptUrlFromDict', 'getSeconds',
  'getStoredArrayValue', 'getStoredBooleanValue', 'getStoredColorValue', 'getStoredDictValue', 'getStoredIntegerValue', 'getStoredNumberValue',
  'getStoredStringValue', 'getStoredUrlValue', 'getString', 'getStringFromArray', 'getStringFromDict', 'getStringValue',
  'getTimestamp', 'getUrl', 'getUrlFromArray', 'getUrlFromDict', 'getUrlValue', 'getValues',
  'getYear', 'index', 'isEmpty', 'lastIndex', 'len', 'max',
  'maxInteger', 'maxNumber', 'min', 'minInteger', 'minNumber', 'mod',
  'mul', 'nowLocal', 'padEnd', 'padStart', 'parseUnixTime', 'parseUnixTimeAsLocal',
  'pi', 'replaceAll', 'rgb', 'round', 'setColorAlpha', 'setColorBlue',
  'setColorGreen', 'setColorRed', 'setDay', 'setHours', 'setMillis', 'setMinutes',
  'setMonth', 'setSeconds', 'setYear', 'signum', 'sin', 'sub',
  'substring', 'sum', 'tan', 'testRegex', 'toBoolean', 'toColor',
  'toDegrees', 'toInteger', 'toLowerCase', 'toNumber', 'toRadians', 'toString',
  'toUpperCase', 'toUrl', 'trim', 'trimLeft', 'trimRight',
])

/** DivKit never sees inside these: the app resolves them with its own (more forgiving) table. */
const APP_EVALUATED_KEYS = new Set(['payload', 'custom_props', 'variables'])

const EXPRESSION = /@\{([\s\S]*?)\}/g
const FUNCTION_CALL = /([A-Za-z_][A-Za-z0-9_]*)\s*\(/g

/** A name inside a quoted string is text, not a call: `'No match (cancelled)'`. */
const stripLiterals = (expression: string): string =>
  expression.replace(/'(?:[^'\\]|\\.)*'/g, "''").replace(/"(?:[^"\\]|\\.)*"/g, '""')

const unsupportedCalls = (text: string): string[] => {
  if (!text.includes('@{')) return []
  const names: string[] = []
  for (const body of text.matchAll(EXPRESSION)) {
    for (const call of stripLiterals(body[1]).matchAll(FUNCTION_CALL)) {
      if (!DIVKIT_FUNCTIONS.has(call[1])) names.push(call[1])
    }
  }
  return names
}

const walkDivkitSurfaces = (node: unknown, visit: (text: string) => void): void => {
  if (typeof node === 'string') {
    visit(node)
    return
  }
  if (Array.isArray(node)) {
    node.forEach((child) => walkDivkitSurfaces(child, visit))
    return
  }
  if (!node || typeof node !== 'object') return
  for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
    if (APP_EVALUATED_KEYS.has(key)) continue
    walkDivkitSurfaces(value, visit)
  }
}

describe('DivKit-evaluated expressions only use DivKit functions', () => {
  it('never calls an app-only alias from a typed action or a url', () => {
    const offenders: string[] = []
    for (const slug of slugs) {
      for (const { path, document } of cardsOf(slug)) {
        walkDivkitSurfaces(document, (text) => {
          for (const name of unsupportedCalls(text)) {
            offenders.push(`${path.replace(ROOT, '')}: ${name}() in ${text.slice(0, 80)}`)
          }
        })
      }
    }
    expect(offenders).toEqual([])
  })

  it('keeps the DivKit function table honest', () => {
    for (const name of [
      'nowLocal',
      'formatDateAsLocal',
      'formatDateAsUTC',
      'toString',
      'toInteger',
      'contains',
      'len',
      'round',
      'min',
      'max',
      'getArrayString',
      'substring',
      'trim',
      'toUpperCase',
    ]) {
      expect(DIVKIT_FUNCTIONS.has(name), name).toBe(true)
    }
    // The aliases the app's evaluator adds are not DivKit's, and `if`/`coalesce` do not exist.
    for (const name of ['format_date', 'formatdate', 'now', 'now_local', 'if', 'coalesce', 'length', 'size']) {
      expect(DIVKIT_FUNCTIONS.has(name), name).toBe(false)
    }
  })
})

/**
 * Every modal is a full-screen scrim (`#990F172A`) with one centred panel, and the panel is the
 * only thing that scrolls. Two shapes are legal:
 *
 *   - a short, statically authored form wraps (`wrap_content` panel + `wrap_content` gallery), so
 *     the panel hugs its fields and leaves the scrim's own air above and below it;
 *   - a panel that holds a `json_list` — or one whose author asked for `fill` — fills the scrim
 *     (`match_parent` on the panel and its gallery), so it stops at the scrim's padding and the
 *     gallery scrolls inside it.
 *
 * DivKit never clamps a `wrap_content` child to its parent's height, so a wrapping panel around a
 * list runs past the screen as soon as the query returns more rows than fit — the kinyozi
 * "New Walk-in" sheet was centred on a scrim taller than the screen and clipped at both ends.
 * `scrollPanel()` picks the second shape by itself when the body holds a list; this pins both.
 */
describe('a modal panel hugs a short form and fills the scrim around a list', () => {
  const SCRIM = '#990F172A'
  const heightType = (node: Record<string, unknown> | undefined): string | null => {
    const height = node?.height as { type?: string } | undefined
    return height?.type ?? null
  }
  const holdsList = (node: unknown): boolean => {
    if (!node || typeof node !== 'object') return false
    const candidate = node as { custom_type?: string; items?: unknown[] }
    if (candidate.custom_type === 'json_list') return true
    return Array.isArray(candidate.items) && candidate.items.some(holdsList)
  }

  it('bounds a panel that holds a list and wraps one that does not', () => {
    const offenders: string[] = []
    let bounded = 0
    for (const slug of slugs) {
      for (const { path, document } of cardsOf(slug)) {
        walk(document, (node) => {
          const scrim = (node.background as { color?: string }[] | undefined)?.some((paint) => paint?.color === SCRIM)
          if (!scrim) return
          const where = path.replace(ROOT, '')
          const panel = (node.items as Record<string, unknown>[] | undefined)?.[0]
          const body = (panel?.items as Record<string, unknown>[] | undefined)?.[0]
          if (body?.type !== 'gallery' || body?.orientation !== 'vertical') {
            offenders.push(`${where}: the panel body is not a vertical gallery`)
            return
          }
          if (heightType(panel) === 'match_parent' && heightType(body) === 'match_parent') {
            bounded += 1
            return
          }
          if (heightType(panel) !== 'wrap_content' || heightType(body) !== 'wrap_content') {
            offenders.push(`${where}: the panel and its gallery must both wrap or both fill the scrim`)
            return
          }
          if (holdsList(body)) {
            offenders.push(
              `${where}: a panel holding a json_list must fill the scrim — a wrapping panel runs ` +
                'past the screen when the query returns more rows than fit (pass `fill: true` for a ' +
                'tall form with no list)',
            )
          }
        })
      }
    }
    expect(offenders).toEqual([])
    // Both shapes ship: a rule that quietly turned every panel into one or the other would pass
    // the walk above while losing the design the workspaces are authored to.
    expect(bounded).toBeGreaterThan(0)
  })
})

describe('a ledger reload states the filter it applied', () => {
  const isWholeLedgerRead = (action: Record<string, any> | undefined) =>
    action?.url === 'local-db://op/db.query' &&
    action?.payload?.collection === 'orders' &&
    action?.payload?.output?._count === 'owner.sales_count' &&
    !JSON.stringify(action?.payload?.filter ?? '').includes('payment_method')

  const clearsTheChip = (action: Record<string, any> | undefined) =>
    action?.typed?.type === 'set_variable' &&
    action.typed.variable_name === 'owner.pay_filter' &&
    action.typed.value?.value === 'All'

  /** Every array in the document, because an action chain is a bare JSON array. */
  const chainsOf = (document: unknown): Record<string, any>[][] => {
    const chains: Record<string, any>[][] = []
    const visit = (node: unknown) => {
      if (!node || typeof node !== 'object') return
      if (Array.isArray(node)) {
        chains.push(node as Record<string, any>[])
        node.forEach(visit)
        return
      }
      Object.values(node as Record<string, unknown>).forEach(visit)
    }
    visit(document)
    return chains
  }

  // The chip, the "PAYMENT FILTER" KPI and the list all read `owner.pay_filter`, and it is a
  // workspace variable: it outlives a tab switch and a charge. Reloading the whole ledger while it
  // still said M-Pesa left the M-Pesa chip above every receipt in the shop, with ORDERS MATCHED
  // counting all of them — a filtered view reporting a count no filter produced.
  it('clears the method chip before reloading the whole ledger', () => {
    const offenders: string[] = []
    for (const slug of slugs) {
      for (const { path, document } of cardsOf(slug)) {
        for (const chain of chainsOf(document)) {
          chain.forEach((action, index) => {
            if (!isWholeLedgerRead(action)) return
            if (chain.slice(0, index).some(clearsTheChip)) return
            offenders.push(
              `${path.replace(ROOT, '')} :: ${action.log_id ?? '(no log_id)'} reloads every receipt ` +
                'but no earlier action resets owner.pay_filter',
            )
          })
        }
      }
    }
    expect(offenders).toEqual([])
  })
})
