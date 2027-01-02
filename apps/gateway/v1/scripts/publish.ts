#!/usr/bin/env node
/**
 * Uploads a workspace to the gateway and, unless told otherwise, publishes it.
 *
 *   node apps/gateway/v1/scripts/publish.ts \
 *     --app owner-pos \
 *     --bundle apps/dev-server/client/public/workspaces/owner-pos \
 *     --verify
 *
 * `--bundle` takes the workspace **folder** (it is zipped here), its `.zip`, or a URL serving one.
 * The gateway publishes folders only: it scans the tree, so a missing card or collection is
 * refused instead of shipped as a card that renders nothing.
 * `--version` defaults to the manifest's version. Environment: GATEWAY_URL (the edge function
 * base, `<apexkit>/api/v1/run/gateway`) and GATEWAY_ADMIN_TOKEN.
 */
import { readFile, readdir, stat } from 'node:fs/promises'
import { basename, join, relative, resolve, sep } from 'node:path'
import { unzipSync, zipSync } from 'fflate'

const args = process.argv.slice(2)
const flag = (name: string, fallback?: unknown): unknown => {
  const index = args.indexOf(`--${name}`)
  if (index === -1) return fallback
  const value = args[index + 1]
  return value && !value.startsWith('--') ? value : true
}

const gateway = String(
  flag('gateway', process.env.GATEWAY_URL ?? 'http://127.0.0.1:8090/api/v1/run/gateway'),
).replace(/\/+$/, '')
const token = String(flag('token', process.env.GATEWAY_ADMIN_TOKEN ?? ''))
const bundleSource = flag('bundle')
const app = flag('app')
const verify = flag('verify', false) === true
const notes = String(flag('notes', ''))

if (!token) {
  console.error('GATEWAY_ADMIN_TOKEN (or --token) is required')
  process.exit(2)
}
if (!bundleSource || bundleSource === true) {
  console.error('usage: publish.ts --app <uid> --bundle <dir|zip|url> [--version v] [--verify] [--notes text]')
  process.exit(2)
}

async function readFolder(root) {
  const files = {}
  const walk = async (dir) => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      if (entry.name.startsWith('.')) continue
      const path = join(dir, entry.name)
      if (entry.isDirectory()) await walk(path)
      else if (entry.isFile()) files[relative(root, path).split(sep).join('/')] = new Uint8Array(await readFile(path))
    }
  }
  await walk(root)
  return files
}

async function load(source: string) {
  if (/^https?:\/\//.test(source)) {
    const response = await fetch(source)
    if (!response.ok) throw new Error(`${source} answered ${response.status}`)
    const type = response.headers.get('content-type') ?? ''
    const bytes = new Uint8Array(await response.arrayBuffer())
    const zipped = /zip|octet-stream/.test(type) || (bytes[0] === 0x50 && bytes[1] === 0x4b)
    return { bytes, kind: zipped ? 'zip' : 'document' }
  }
  const info = await stat(source)
  if (info.isDirectory()) {
    const root = resolve(source)
    const prefix = basename(root)
    const files = await readFolder(root)
    return {
      bytes: zipSync(
        Object.fromEntries(
          Object.entries(files).map(([name, bytes]) => [`${prefix}/${name}`, bytes]),
        ) as Record<string, Uint8Array>,
      ),
      kind: 'zip',
    }
  }
  const bytes = new Uint8Array(await readFile(source))
  return { bytes, kind: bytes[0] === 0x50 && bytes[1] === 0x4b ? 'zip' : 'document' }
}

/** The zip's workspace.json — the only upload the gateway accepts. */
function manifestOf({ bytes, kind }) {
  const decode = (data) => new TextDecoder().decode(data)
  if (kind !== 'zip') {
    console.error(
      'a packed .json is not an upload any more: pass the workspace folder (or its .zip), ' +
        'so the gateway can scan workspace.json, card.json, tools/ and collections/',
    )
    process.exit(2)
  }
  let entries
  try {
    entries = unzipSync(bytes)
  } catch (cause) {
    console.error(`bundle is not a readable zip: ${(cause as Error).message}`)
    process.exit(2)
  }
  const name = Object.keys(entries).find((entry) => entry.split('/').pop() === 'workspace.json')
  if (!name) {
    console.error('the zip has no workspace.json — zip the workspace folder itself')
    process.exit(2)
  }
  try {
    return JSON.parse(decode(entries[name])) ?? {}
  } catch (cause) {
    console.error(`workspace.json is not JSON: ${(cause as Error).message}`)
    process.exit(2)
  }
}

const loaded = await load(String(bundleSource))
const document = manifestOf(loaded)
const manifest = document.manifest ?? document
const versionNode = manifest.version
const derived =
  (typeof versionNode === 'string' && versionNode) ||
  (versionNode && typeof versionNode === 'object'
    ? [versionNode.major, versionNode.minor, versionNode.patch].filter((part) => part !== undefined).join('.')
    : '')

const uid = String(app === true || app === undefined ? manifest.id ?? '' : app)
const version = String(flag('version', derived))
if (!uid || !version) {
  console.error('app uid and version are required (pass --app/--version when the manifest lacks them)')
  process.exit(2)
}

const admin = (path: string, init: RequestInit = {}) =>
  fetch(`${gateway}${path}`, {
    ...init,
    headers: { authorization: `Bearer ${token}`, ...(init.headers ?? {}) },
  })

async function fail(response, label) {
  const body = await response.text()
  console.error(`${label} failed (${response.status}): ${body.slice(0, 400)}`)
  process.exit(1)
}

let response = await admin('/api/apps')
if (!response.ok) await fail(response, 'list apps')
const apps = (await response.json()).apps ?? []
if (!apps.some((entry) => entry.uid === uid)) {
  response = await admin('/api/apps', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ uid, name: manifest.title ?? uid, description: manifest.subtitle ?? '' }),
  })
  if (!response.ok) await fail(response, 'create app')
  console.log(`created app ${uid}`)
}

response = await admin(`/api/apps/${uid}/schemas?version=${encodeURIComponent(version)}&notes=${encodeURIComponent(notes)}`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  // Base64, because ApexKit re-encodes a binary request body as UTF-8 and a raw zip would
  // arrive corrupted.
  body: JSON.stringify({ bundleBase64: Buffer.from(loaded.bytes).toString('base64') }),
})
if (!response.ok) await fail(response, `upload ${version}`)
const schema = await response.json()
console.log(`uploaded ${uid} ${schema.version} (${schema.size} bytes, sha256 ${schema.sha256.slice(0, 12)})`)
const scan = schema.structure
if (scan) {
  console.log(
    `  scanned ${scan.files.length} files · ` +
      `${scan.cards.length} cards · ${scan.collections.length} collections` +
      (scan.root ? ` · root ${scan.root}/` : ''),
  )
  for (const warning of scan.warnings ?? []) console.log(`  warning: ${warning}`)
}

if (!verify) {
  console.log(`verify it with: POST /api/apps/${uid}/schemas/${schema.id}/verify`)
  process.exit(0)
}

response = await admin(`/api/apps/${uid}/schemas/${schema.id}/verify`, { method: 'POST' })
if (!response.ok) await fail(response, 'verify')
const published = await response.json()
console.log(`published ${uid} ${published.app.version}`)
const absolute = (path) => (String(path).startsWith('http') ? path : `${gateway}${path}`)
console.log(`  index.json    ${absolute(published.app.urls.index)}`)
console.log(`  workspace.bin ${absolute(published.app.urls.bin)}`)
console.log(`  share         ${absolute(published.app.urls.share)}`)
