#!/usr/bin/env node
/**
 * Loads the built bundle the way ApexKit does and drives it through a few routes.
 *
 * The bundle is the artifact that gets uploaded, so this is the last check before deploy:
 * it imports `edge/dist/gateway.js`, stubs the sandbox globals, and calls the default export
 * with a `Request`. Run it after `pnpm edge:build` (`pnpm build` does).
 */
import { pathToFileURL } from 'node:url'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { strToU8, zipSync } from 'fflate'

const here = dirname(fileURLToPath(import.meta.url))
const entry = pathToFileURL(join(here, '../edge/dist/gateway.js')).href

const rows: ApexRecord[] = []
let sequence = 0
// The bundle reads these off `globalThis`; the sandbox type declares them as bare globals, so
// the stub installs them through an index signature.
const globals = globalThis as unknown as Record<string, unknown>
globals.$env = { get: (name) => ({ APEX_WORKSPACE_KEY: 'a'.repeat(64), GATEWAY_ADMIN_TOKEN: 'smoke' })[name] }
globals.$util = {
  hash: async (text) => text,
  uuid: () => `uuid-${++sequence}`,
  hmac: async (message, key) => `${key}:${message}`,
}
globals.$db = {
  records: {
    async list(_collection, options: ApexQueryOptions = {}) {
      const perPage = options.per_page ?? 30
      const page = options.page ?? 1
      return { items: rows.slice((page - 1) * perPage, page * perPage), total: rows.length }
    },
    async get(_collection: string, id: string | number) {
      return rows.find((row) => row.id === Number(id)) ?? null
    },
    async create(_collection: string, data: Record<string, unknown>) {
      const id = ++sequence
      rows.push({ id, data, created: '2026-12-18 00:00:00', updated: '2026-12-18 00:00:00' })
      return { id }
    },
    async update(_collection: string, id: string | number, data: Record<string, unknown>) {
      const row = rows.find((entry) => entry.id === Number(id))
      if (!row) throw new Error(`no row ${id}`)
      Object.assign(row.data ?? (row.data = {}), data)
      return row
    },
    async delete(_collection: string, id: string | number) {
      const index = rows.findIndex((row) => row.id === Number(id))
      if (index >= 0) rows.splice(index, 1)
      return index >= 0
    },
  },
  users: { async create(email, _password, role) { return { id: ++sequence, email, role } } },
}
const files = new Map()
globals.$files = {
  async save(name: string, base64: string) {
    files.set(name, base64)
    return { id: files.size, filename: name, url: `/api/v1/files/${name}` }
  },
  async read(name: string) {
    return files.get(name)
  },
}
globals.$zip = undefined

const { default: gateway } = await import(entry)

const call = (path, init = {}) =>
  gateway(new Request(`http://127.0.0.1:8090/api/v1/run/gateway${path}`, init))

let failures = 0
const check = (label, ok, detail = '') => {
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${label}${ok ? '' : ` — ${detail}`}`)
  if (!ok) failures += 1
}

const health = await call('/api/health')
const healthBody = await health.json()
check('health answers 200', health.status === 200, String(health.status))
check('health names the edge runtime', healthBody.runtime === 'apexkit-edge', JSON.stringify(healthBody))
check('health reports the workspace key', healthBody.binKeyConfigured === true)

const unauthorised = await call('/api/apps')
check('app list is gated', unauthorised.status === 401, String(unauthorised.status))

const created = await call('/api/apps', {
  method: 'POST',
  headers: { authorization: 'Bearer smoke', 'content-type': 'application/json' },
  body: JSON.stringify({ uid: 'smoke-pos', name: 'Smoke POS' }),
})
check('create app', created.status === 201, `${created.status} ${await created.clone().text()}`)

// A workspace is a tree, so the upload is the folder zip — the only shape the gateway publishes.
const archive = zipSync({
  'smoke-pos/workspace.json': strToU8(JSON.stringify({
    format: 'apex.workspace/1',
    id: 'smoke_pos',
    title: 'Smoke',
    version: '1.0.0',
    cards: { dir: 'tools', order: ['home'] },
    collections: { dir: 'collections', files: [] },
  })),
  'smoke-pos/card.json': strToU8('{"card":{"type":"container","items":[]}}'),
  'smoke-pos/tools/home.json': strToU8('{"title":"Home","body":{"type":"container","items":[]}}'),
  'smoke-pos/collections/index.json': strToU8('{"collections":[]}'),
})

const plainDocument = await call('/api/apps/smoke-pos/schemas?version=0.9.9', {
  method: 'POST',
  headers: { authorization: 'Bearer smoke', 'content-type': 'application/json' },
  body: JSON.stringify({ manifest: { id: 'smoke_pos' }, hub: { card: {} }, cards: [] }),
})
check('a single JSON upload is refused', plainDocument.status === 422, String(plainDocument.status))

const upload = await call('/api/apps/smoke-pos/schemas?version=1.0.0', {
  method: 'POST',
  headers: { authorization: 'Bearer smoke', 'content-type': 'application/json' },
  body: JSON.stringify({ bundleBase64: Buffer.from(archive).toString('base64') }),
})
const schema = await upload.json()
check('upload schema', upload.status === 201, `${upload.status} ${JSON.stringify(schema)}`)

const hidden = await call('/api/workspaces/smoke-pos/index.json')
check('unverified version is hidden', hidden.status === 404, String(hidden.status))

const verify = await call(`/api/apps/smoke-pos/schemas/${schema.id}/verify`, {
  method: 'POST',
  headers: { authorization: 'Bearer smoke' },
})
check('verify schema', verify.status === 200, `${verify.status} ${await verify.clone().text()}`)

const served = await call('/api/workspaces/smoke-pos/index.json')
const servedDocument = await served.json()
check(
  'verified document is the packed bundle',
  servedDocument.format === 'apex.workspace.bundle/1' &&
    servedDocument.manifest?.id === 'smoke_pos' &&
    servedDocument.cards?.[0]?.name === 'home',
  JSON.stringify(servedDocument.manifest),
)

const bin = await call('/api/workspaces/smoke-pos/workspace.bin')
const bytes = new Uint8Array(await bin.arrayBuffer())
check('workspace.bin is an APXW container', bin.status === 200 && String.fromCharCode(...bytes.slice(0, 4)) === 'APXW')

const { decodeWorkspaceBin, workspaceKeyFrom } = await import('@apex/workspace-bin')
const decoded = JSON.parse(await decodeWorkspaceBin(bytes, workspaceKeyFrom('a'.repeat(64))!))
// The gateway stamps licence controls from its own row, so compare around them.
const controls = decoded.manifest?.access ?? {}
check('the handset cipher opens the bundle', Boolean(decoded.manifest?.id), JSON.stringify(controls))
check('the sealed bundle carries the licence controls', Boolean(controls.expiresAt || controls.issuedAt), JSON.stringify(controls))

const share = await (await call('/api/workspaces/smoke-pos/share')).json()
check(
  'share url is absolute under the edge base',
  share.url === 'http://127.0.0.1:8090/api/v1/run/gateway/api/workspaces/smoke-pos/index.json',
  share.url,
)
check('share carries an svg QR', String(share.qr).startsWith('<svg'))

console.log(failures === 0 ? '\nedge bundle smoke test passed' : `\n${failures} check(s) failed`)
process.exit(failures === 0 ? 0 : 1)
