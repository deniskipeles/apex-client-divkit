#!/usr/bin/env node
/**
 * Uploads a workspace bundle to the gateway and, unless told otherwise, publishes it.
 *
 *   node apps/gateway/v1/scripts/publish.mjs \
 *     --app owner-pos \
 *     --bundle http://localhost:3000/api/workspaces/owner-pos/index.json \
 *     --version 1.4.0 --verify
 *
 * `--bundle` accepts a URL (the dev-server's `/index.json` is exactly the document the gateway
 * stores) or a local file. `--version` defaults to `manifest.version` in the bundle.
 * Environment: GATEWAY_URL (the edge function base, `<apexkit>/api/v1/run/gateway`) and
 * GATEWAY_ADMIN_TOKEN.
 */
import { readFile } from 'node:fs/promises'

const args = process.argv.slice(2)
const flag = (name, fallback) => {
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
  console.error('usage: publish.mjs --app <uid> --bundle <url|file> [--version v] [--verify] [--notes text]')
  process.exit(2)
}

const text = /^https?:\/\//.test(String(bundleSource))
  ? await (await fetch(String(bundleSource))).text()
  : await readFile(String(bundleSource), 'utf8')

let manifest = {}
try {
  manifest = JSON.parse(text)?.manifest ?? {}
} catch (cause) {
  console.error(`bundle is not JSON: ${cause.message}`)
  process.exit(2)
}

const parsed = JSON.parse(text)
const metaVersion = parsed?.meta?.version
const derived =
  (typeof parsed?.manifest?.version === 'string' && parsed.manifest.version) ||
  (typeof parsed?.version === 'string' && parsed.version) ||
  (metaVersion && typeof metaVersion.major === 'number'
    ? `${metaVersion.major}.${metaVersion.minor ?? 0}.${metaVersion.patch ?? 0}`
    : '')

const uid = String(app === true || app === undefined ? manifest.id ?? parsed?.meta?.slug ?? '' : app)
const version = String(flag('version', derived))
if (!uid || !version) {
  console.error('app uid and version are required (pass --app/--version when the bundle lacks them)')
  process.exit(2)
}

const admin = (path, init = {}) =>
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
  body: text,
})
if (!response.ok) await fail(response, `upload ${version}`)
const schema = await response.json()
console.log(`uploaded ${uid} ${schema.version} (${schema.size} bytes, sha256 ${schema.sha256.slice(0, 12)})`)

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
