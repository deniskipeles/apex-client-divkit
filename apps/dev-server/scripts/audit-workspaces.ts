#!/usr/bin/env node
/**
 * Audits the built workspace bundles against the surface the Android engine actually
 * dispatches.
 *
 * The preview is a browser port (`packages/pos-ui/src/android-runtime`) that tolerates
 * things the handset does not: it answers host operations `EngineRegistry` has never had,
 * ignores an unrouted `tools://` operation, and renders a card a `nav://` link cannot reach.
 * A workspace can therefore look finished in the playground and be inert on device, which is
 * how the kiosk shipped 29 preview-only operations.
 *
 * Ground truth is read from the engine sources rather than restated here, so this cannot drift:
 *   - `local-db://op/<name>`      EngineRegistry.kt dispatch labels (canonical + aliases)
 *   - `tools://<id>/<operation>`  NativeToolsSuite.kt tool ids + its alias normalizer, and the
 *                                 operation list of `tests/tools/definitions.ts`
 *   - action schemes              `packages/pos-ui/src/android-runtime/vocabulary.ts`
 *   - `nav://` / `sheet://`       the bundle's own card files, `tool_<file>` aliases and
 *                                 `sdui_nav` pages
 *
 * Usage: node scripts/audit-workspaces.ts [--json] [--only <slug>]
 * Exits 1 when an Android-targeted workspace has an error; a workspace that does not target
 * Android (`android: false`) reports the same findings as warnings.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { URL_SCHEMES } from '../../../packages/pos-ui/src/android-runtime/vocabulary.ts'
import { TOOL_DEFINITIONS } from '../tests/tools/definitions.ts'

const here = dirname(fileURLToPath(import.meta.url))
const appRoot = resolve(here, '..')
const repoRoot = resolve(appRoot, '../..')
const engineRoot = join(repoRoot, 'apps/android/src/main/java')
const bundleRoot = join(appRoot, 'client/public/workspaces')

const args = process.argv.slice(2)
const asJson = args.includes('--json')
const onlyIndex = args.indexOf('--only')
const only = onlyIndex >= 0 ? args[onlyIndex + 1] : null

const UI_SCOPES = new Set(['user', 'item', 'scan', 'sys', 'ar'])

/** Operation names `EngineRegistry` dispatches, canonical first, aliases after. */
function engineOps() {
  const source = readFileSync(join(engineRoot, 'engine/db/EngineRegistry.kt'), 'utf8')
  const ops = new Set()
  for (const line of source.split('\n')) {
    const match = /^\s+"([a-z][a-z0-9._]*)"(?:,\s*"([a-z][a-z0-9._]*)")*\s*->/.exec(line)
    if (!match) continue
    for (const name of line.slice(0, line.indexOf('->')).matchAll(/"([a-z][a-z0-9._]*)"/g)) {
      ops.add(name[1])
    }
  }
  return ops
}

/** `tools://` host id -> canonical tool id, mirroring `NativeToolsSuite.normalizeToolId`. */
function toolIds() {
  const source = readFileSync(join(engineRoot, 'engine/tools/NativeToolsSuite.kt'), 'utf8')
  const aliases = new Map()
  const start = source.indexOf('private fun normalizeToolId')
  if (start < 0) throw new Error('normalizeToolId not found in NativeToolsSuite.kt')
  const end = source.indexOf('else -> raw', start)
  const block = source.slice(start, end)
  // Alias groups wrap across lines, so accumulate until the arrow closes the branch.
  let pending = ''
  for (const line of block.split('\n')) {
    if (!/^\s*"/.test(line)) continue
    pending += ` ${line.trim()}`
    const match = /((?:"[^"]+",?\s*)+)->\s*"([^"]+)"/.exec(pending)
    if (!match) continue
    for (const alias of match[1].matchAll(/"([^"]+)"/g)) aliases.set(alias[1], match[2])
    pending = ''
  }
  return aliases
}

const normAliases = toolIds()
const toolsById = new Map(TOOL_DEFINITIONS.map((tool) => [tool.toolId, tool]))

function resolveTool(raw) {
  const key = raw.toLowerCase()
  const canonical = normAliases.get(key) ?? normAliases.get(raw) ?? raw
  return toolsById.get(canonical) ?? null
}

const URL_RE = /^([a-z][a-z0-9+.-]*):\/\/([^/?#]*)([/]?[^?#]*)?(\?.*)?$/i
const REF_RE = /@\{([^}]*)\}/g
const IDENT_RE = /\b([a-z_][a-z0-9_]*)\.([a-z_][a-z0-9_]*)/g

/**
 * Parameters each local-db op cannot run without, from EngineRegistry's own
 * `error("Missing ...")` guards. Aliased spellings are accepted.
 */
const REQUIRED_ARGS = {
  'db.query': [['from', 'collection', 'table']],
  'records.query': [['from', 'collection', 'table']],
  'db.insert': [['collection', 'table'], ['data', 'values', 'record']],
  'records.create': [['collection', 'table'], ['data', 'values', 'record']],
  'db.update': [['collection', 'table'], ['id'], ['data', 'values', 'record']],
  'records.update': [['collection', 'table'], ['id'], ['data', 'values', 'record']],
  'db.upsert': [['collection', 'table'], ['data', 'values', 'record']],
  'records.upsert': [['collection', 'table'], ['data', 'values', 'record']],
  'db.query_one': [['collection', 'table']],
  'records.get': [['collection', 'table']],
  'db.count': [['collection', 'table']],
  'records.count': [['collection', 'table']],
  'db.delete': [['collection', 'table'], ['id']],
  'records.delete': [['collection', 'table'], ['id']],
  'db.append_child': [['collection', 'table'], ['parent_id'], ['data', 'values', 'record']],
  'db.set_child_qty': [['collection', 'table'], ['id'], ['quantity']],
  // `data` matching the schema's `append.merge_key` removes the same row as an `id`.
  'db.remove_child': [['collection', 'table'], ['id', 'data']],
  'db.commit': [['collection', 'table'], ['id', 'record_id']],
  'lookup.resolve': [['collection', 'table'], ['value', 'raw']],
  'records.resolve': [['collection', 'table'], ['value', 'raw']],
  'doc.pack': [['collection', 'table'], ['id', 'record_id']],
  'doc.chunk': [['collection', 'table'], ['id', 'record_id']],
  'doc.append': [['chunk']],
}

function walk(node, path, visit) {
  visit(node, path)
  if (Array.isArray(node)) {
    node.forEach((child, index) => walk(child, `${path}[${index}]`, visit))
  } else if (node && typeof node === 'object') {
    for (const [key, value] of Object.entries(node)) walk(value, `${path}.${key}`, visit)
  }
}

interface Finding {
  slug: string
  cardId: string
  path: string
  area: string
  level: 'strict' | 'warn'
  message: string
}

/** A bundle is read off disk, so it is JSON: the audit narrows as it walks. */
type Bundle = { manifest: any; hub: any; cards: Record<string, any> }

const isActionPath = (path) => path.endsWith('.action') || /\.actions\[\d+\]$/.test(path)

function readBundle(dir): Bundle {
  const read = (name) => (existsSync(join(dir, name)) ? JSON.parse(readFileSync(join(dir, name), 'utf8')) : null)
  const cards: Record<string, any> = {}
  const toolDir = join(dir, 'tools')
  if (existsSync(toolDir)) {
    for (const entry of readdirSync(toolDir)) {
      if (entry.endsWith('.json')) cards[entry.slice(0, -5)] = JSON.parse(readFileSync(join(toolDir, entry), 'utf8'))
    }
  }
  return { manifest: read('workspace.json'), hub: read('card.json'), cards }
}

/** Every id a `nav://` / `sheet://` action may legitimately push. */
function navigableIds(bundle: Bundle) {
  // Host-registered cards are keyed `tool_<file>` (DemoCardRepository.toolCardId) while an
  // authored hub links them by file name; CardRegistry.card() resolves both spellings.
  const ids = new Set(['card', 'hub'])
  for (const stem of Object.keys(bundle.cards)) {
    ids.add(stem)
    ids.add(`tool_${stem}`)
  }
  const documents = [bundle.hub, ...Object.values(bundle.cards)]
  for (const doc of documents) {
    walk(doc, '', (node) => {
      if (!node || typeof node !== 'object' || Array.isArray(node)) return
      const pages = node.custom_props?.cards
      if (Array.isArray(pages)) {
        for (const page of pages) {
          const id = page && typeof page === 'object' ? page.id ?? page.card_id : null
          if (typeof id === 'string') ids.add(id)
        }
      }
      if (typeof node.id === 'string' && node.type === 'custom') ids.add(node.id)
    })
  }
  return ids
}

function declaredVariables(bundle: Bundle) {
  const root = bundle.hub?.card ?? bundle.hub ?? {}
  const names = new Set<string>()
  for (const entry of root.variables ?? []) {
    if (entry && typeof entry.name === 'string') names.add(entry.name)
  }
  for (const card of Object.values(bundle.cards)) {
    for (const entry of (card.card ?? card).variables ?? []) {
      if (entry && typeof entry.name === 'string') names.add(entry.name)
    }
  }
  return names
}

function auditBundle(slug: string) {
  const dir = join(bundleRoot, slug)
  const bundle = readBundle(dir)
  const manifest = bundle.manifest ?? {}
  const strict = manifest.cards !== undefined || Object.keys(bundle.cards).length > 0
  const findings: Finding[] = []
  const add = (level, cardId, path, area, message) => findings.push({ slug, cardId, path, area, level, message })

  const declared = declaredVariables(bundle)
  const scopes = new Set([...declared].map((name: string) => name.split('.')[0]).filter((scope) => !UI_SCOPES.has(scope)))
  const ops = engineOps()
  const targets = navigableIds(bundle)

  const documents = [['card', bundle.hub], ...Object.entries(bundle.cards)]
  for (const [cardId, document] of documents) {
    if (!document) continue
    walk(document, '', (node, path) => {
      if (!node || typeof node !== 'object' || Array.isArray(node)) return
      if (isActionPath(path)) {
        const url = node.url
        if (typeof url === 'string' && url.includes('://')) checkUrl(cardId, path, node, url)
      }
      if (typeof node === 'string' && node.includes('@{')) checkExpressions(cardId, path, node)
      // `camera_viewfinder` / `scan` blocks dispatch through a raw URL field, not `action.url`.
      for (const key of ['on_scan_op', 'op', 'operation']) {
        const value = node[key]
        if (typeof value === 'string' && /^[a-z]+\.[a-z_]+$/.test(value) && !ops.has(value)) {
          add('strict', cardId, `${path}.${key}`, 'op', `"${value}" is not an EngineRegistry operation`)
        }
      }
    })
  }

  function checkUrl(cardId, path, action, url) {
    const match = URL_RE.exec(url)
    if (!match) {
      add('strict', cardId, path, 'url', `"${url}" is not a dispatcheable URL`)
      return
    }
    const scheme = match[1].toLowerCase()
    const host = match[2]
    const rest = match[3] ?? ''
    const query = match[4] ?? ''

    if (!(URL_SCHEMES as readonly string[]).includes(scheme)) {
      add('strict', cardId, path, 'scheme', `${scheme}:// is not dispatched by EngineRouter`)
      return
    }

    if (scheme === 'local-db') {
      const op = rest.replace(/^\/+/, '').split('?')[0]
      if (!ops.has(op)) {
        add('strict', cardId, path, 'op', `local-db://op/${op} is not an EngineRegistry operation`)
        return
      }
      const payload = action.payload && typeof action.payload === 'object' ? action.payload : {}
      const fromQuery = new Map(
        query
          .replace(/^\?/, '')
          .split('&')
          .filter((pair) => pair.includes('='))
          .map((pair) => {
            const [key, value = ''] = pair.split('=')
            return [decodeURIComponent(key), decodeURIComponent(value)]
          }),
      )
      // A v2 document names its collection inside each query, so the v1 argument list does not
      // apply to it (V2Compiler is detected by presence, not by a `from` key).
      const isV2 = ['select', 'queries', 'unionAll', 'union', 'values', 'recursive'].some(
        (key) => payload[key] !== undefined,
      )
      if (isV2) return
      for (const group of REQUIRED_ARGS[op] ?? []) {
        const supplied = group.some((key) => payload[key] !== undefined || fromQuery.has(key))
        if (!supplied) add('strict', cardId, path, 'args', `${op} needs ${group.join(' or ')}`)
      }
      return
    }

    if (scheme === 'tools') {
      const tool = resolveTool(host)
      if (!tool) {
        add('strict', cardId, path, 'tool', `tools://${host} resolves to no registered tool`)
        return
      }
      const operation = rest.replace(/^\/+/, '').split('?')[0]
      if (operation && !tool.operations.includes(operation)) {
        add(
          'strict',
          cardId,
          path,
          'tool-op',
          `tools://${host}/${operation} — "${operation}" is not one of ${tool.toolId}'s operations (${tool.operations.join(', ')})`,
        )
      }
      return
    }

    if (scheme === 'nav' || scheme === 'sheet') {
      const params = new Map(
        query
          .replace(/^\?/, '')
          .split('&')
          .filter((pair) => pair.includes('='))
          .map((pair) => {
            const [key, value = ''] = pair.split('=')
            return [decodeURIComponent(key), decodeURIComponent(value)]
          }),
      )
      const target = params.get('id') ?? params.get('card_id')
      // Guarded navigation resolves the page id through an expression
      // (`nav://replace?id=@{cond ? 'saved' : 'trip'}`); the query value is the
      // raw `@{…}` text, so only literal targets are checkable here.
      if (target && !target.includes('@{') && !targets.has(target) && !targets.has(`tool_${target}`)) {
        add('strict', cardId, path, 'target', `${scheme}://${host} -> "${target}" matches no card in the bundle`)
      }
    }
  }

  function checkExpressions(cardId, path, text) {
    for (const expr of text.matchAll(REF_RE)) {
      for (const [, scope, name] of expr[1].matchAll(IDENT_RE)) {
        if (!scopes.has(scope)) continue
        if (!declared.has(`${scope}.${name}`)) {
          add('strict', cardId, path, 'var', `${scope}.${name} is read but never declared`)
        }
      }
    }
  }

  return { slug, strict, findings }
}

// ---------------------------------------------------------------------------

if (!existsSync(bundleRoot)) {
  console.error(`audit-workspaces: ${relative(repoRoot, bundleRoot)} does not exist — run \`pnpm workspaces:build\` first`)
  process.exit(1)
}

const slugs = readdirSync(bundleRoot, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .filter((slug) => !only || slug === only)
  .sort()

const reports = slugs.map(auditBundle)
const errors: Finding[] = []
const warnings: Finding[] = []

for (const report of reports) {
  for (const finding of report.findings) {
    ;(finding.level === 'strict' || report.strict ? errors : warnings).push(finding)
  }
}

if (asJson) {
  console.log(JSON.stringify({ reports, errors, warnings }, null, 2))
} else {
  const format = (finding) =>
    `${finding.slug}: ${finding.cardId} ${finding.path || '(root)'} — ${finding.area}: ${finding.message}`
  for (const warning of warnings) console.warn(`warning: ${format(warning)}`)
  for (const error of errors) console.error(`error: ${format(error)}`)
  const clean = reports.filter((report) => report.findings.length === 0).map((report) => report.slug)
  if (clean.length > 0) console.log(`audit-workspaces: clean: ${clean.join(', ')}`)
}

if (errors.length > 0) {
  console.error(
    `audit-workspaces: ${errors.length} device-breaking finding(s) across ${new Set(errors.map((e) => e.slug)).size} workspace(s)`,
  )
  process.exit(1)
}
if (!asJson) console.log(`audit-workspaces: ${reports.length} workspace(s) ok`)
