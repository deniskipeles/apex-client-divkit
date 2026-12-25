#!/usr/bin/env node
/**
 * End-to-end check of `gateway.ts` against a real ApexKit instance.
 *
 *   node apps/gateway/v2/e2e.mjs                 # starts a scratch ApexKit, deploys, checks
 *   APEXKIT_URL=http://127.0.0.1:8090 node ...   # reuse a running instance (it gets redeployed)
 *
 * The point of the run is the whole promise: a workspace folder zip is scanned, is NOT served while
 * unverified, is served as an APXW bundle once verified — and that bundle decrypts with Node's
 * crypto, i.e. the bytes the handset's `WorkspaceCipher` will accept. Licensing, the request
 * workflow and the signed webhook fan-out are exercised too.
 */
import { spawn, spawnSync } from 'node:child_process'
import { createHmac, randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { decodeWorkspaceBin, workspaceKeyFrom } from '@apex/workspace-bin'
import { strToU8, zipSync } from 'fflate'

const here = dirname(fileURLToPath(import.meta.url))
const repo = join(here, '..', '..', '..')
const apexkitBin = process.env.APEXKIT_BIN ?? join(repo, 'artifacts/apexkit/apexkit')
const port = Number(process.env.APEXKIT_PORT ?? 8092)
const external = process.env.APEXKIT_URL
const origin = (external ?? `http://127.0.0.1:${port}`).replace(/\/+$/, '')
const scriptName = 'gateway'
const gateway = `${origin}/api/v1/run/${scriptName}`
const adminToken = process.env.GATEWAY_ADMIN_TOKEN ?? 'e2e-admin-token'
const keyText = process.env.APEX_WORKSPACE_KEY ?? randomBytes(32).toString('hex')
const key = workspaceKeyFrom(keyText)
if (!key) throw new Error('APEX_WORKSPACE_KEY must be 64 hex, base64 or a passphrase')

const slug = `e2e-${Date.now().toString(36)}`
const manifestId = slug.replace(/-/g, '_')
/** The workspace folder an author uploads — the only shape the gateway publishes. */
const zipFor = (version) =>
  zipSync({
    'e2e/workspace.json': strToU8(JSON.stringify({
      format: 'apex.workspace/1',
      id: manifestId,
      title: 'E2E',
      subtitle: 'gateway v2 e2e',
      version,
      cards: { dir: 'tools', order: ['home'] },
      collections: { dir: 'collections', files: ['inventory.json'] },
    })),
    'e2e/card.json': strToU8(JSON.stringify({ card: { type: 'container', items: [] } })),
    'e2e/tool_catalog.json': strToU8('{"tools":[]}'),
    'e2e/tools/home.json': strToU8(JSON.stringify({ title: 'Home', body: { type: 'container', items: [] } })),
    'e2e/collections/index.json': strToU8('{"collections":["inventory.json"]}'),
    'e2e/collections/inventory.json': strToU8('{"name":"inventory","fields":[]}'),
  })

/** What the packed document must carry, whatever the archive looked like on disk. */
function packedOk(document, version) {
  const parsed = JSON.parse(document)
  return (
    parsed.format === 'apex.workspace.bundle/1' &&
    parsed.origin === 'gateway' &&
    parsed.manifest?.id === manifestId &&
    parsed.manifest?.version === version &&
    (parsed.cards ?? []).map((card) => card.name).join(',') === 'home' &&
    (parsed.collections ?? []).map((collection) => collection.name).join(',') === 'inventory' &&
    Boolean(parsed.hub?.card)
  )
}

let failures = 0
const check = (label, condition, detail = '') => {
  if (condition) console.log(`  ok   ${label}`)
  else {
    failures += 1
    console.error(`  FAIL ${label}${detail ? ` — ${detail}` : ''}`)
  }
}

async function call(path, init = {}, expected = 200) {
  const headers = { ...(init.headers ?? {}) }
  if (!('authorization' in headers)) headers.authorization = `Bearer ${adminToken}`
  const response = await fetch(`${gateway}${path}`, { ...init, headers })
  const body = await response.arrayBuffer()
  const text = new TextDecoder().decode(body)
  if (expected !== undefined && response.status !== expected) {
    throw new Error(`${init.method ?? 'GET'} ${path} → ${response.status}: ${text.slice(0, 300)}`)
  }
  return { status: response.status, text, headers: response.headers, bytes: new Uint8Array(body) }
}

async function waitForServer(url, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url)
      if (response.ok) return
    } catch {
      // not listening yet
    }
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
  throw new Error(`ApexKit did not answer on ${url} within ${timeoutMs}ms`)
}

/** Creates an ApexKit account through its own sandbox API, as its admin console does. */
async function createApexUser(email, password) {
  const script = `export default async function () {
  const created = await $db.users.create(${JSON.stringify(email)}, ${JSON.stringify(password)}, 'client')
  return new Response(JSON.stringify({ id: created.id, email: created.email }))
}`
  const name = `e2e-create-user-${Date.now().toString(36)}`
  const published = await fetch(`${origin}/api/v1/admin/scripts`, {
    method: 'POST',
    headers: { authorization: `Bearer ${await adminLogin()}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      name,
      description: 'e2e account creation',
      code: script,
      trigger_type: 'manual',
      active: true,
      visibility: 'public',
    }),
  })
  if (!published.ok) throw new Error(`could not publish the account script (${published.status})`)
  const run = await fetch(`${origin}/api/v1/run/${name}`)
  if (!run.ok) throw new Error(`could not create ${email} (${run.status})`)
}

async function login(email, password) {
  const response = await fetch(`${origin}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  })
  if (!response.ok) throw new Error(`ApexKit login for ${email} failed (${response.status})`)
  return (await response.json()).token
}

async function adminLogin() {
  const response = await fetch(`${origin}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'admin@apexkit.io', password: 'password' }),
  })
  if (!response.ok) throw new Error(`ApexKit login failed (${response.status})`)
  return (await response.json()).token
}

let server = null
let dataDir = null

async function startApexKit() {
  dataDir = mkdtempSync(join(tmpdir(), 'apex-gateway-v2-'))
  server = spawn(apexkitBin, ['--port', String(port)], {
    cwd: dataDir,
    env: {
      ...process.env,
      GATEWAY_ADMIN_TOKEN: adminToken,
      APEX_WORKSPACE_KEY: keyText,
      GATEWAY_PUBLIC_URL: gateway,
    },
    stdio: 'ignore',
  })
  await waitForServer(`${origin}/`)
}

function stopApexKit() {
  if (server) server.kill('SIGTERM')
  if (dataDir) rmSync(dataDir, { recursive: true, force: true })
}

/** A local receiver for the webhook fan-out; the gateway runs in root scope, so loopback is fine. */
async function startReceiver() {
  const received = []
  const listener = createServer((request, response) => {
    const chunks = []
    request.on('data', (chunk) => chunks.push(chunk))
    request.on('end', () => {
      received.push({ headers: request.headers, body: Buffer.concat(chunks).toString('utf8') })
      response.writeHead(204).end()
    })
  })
  await new Promise((resolve) => listener.listen(0, '127.0.0.1', resolve))
  return { received, url: `http://127.0.0.1:${listener.address().port}/hook`, close: () => listener.close() }
}

try {
  if (external) {
    await waitForServer(`${origin}/`)
  } else {
    await startApexKit()
  }

  const apexToken = await adminLogin()
  console.log(`deploying ${scriptName} to ${origin}`)
  const deploy = spawnSync(process.execPath, [join(here, 'deploy.mjs')], {
    env: { ...process.env, APEXKIT_URL: origin, APEXKIT_TOKEN: apexToken, GATEWAY_SCRIPT_NAME: scriptName },
    stdio: 'inherit',
  })
  if (deploy.status !== 0) throw new Error('deploy failed')

  // --- public surface -----------------------------------------------------------------------
  const health = JSON.parse((await call('/api/health', {}, 200)).text)
  check('health reports the v2 runtime', health.status === 'ok' && health.version === 'v2', health.runtime)
  check('health lists the four collections', (health.collections ?? []).length === 4)
  check('health sees the workspace key', health.binKeyConfigured === true)

  // ApexKit answers OPTIONS itself (the script never sees it) and reflects the caller's origin,
  // which is what makes the dashboard work from its own origin.
  const preflight = await fetch(`${gateway}/api/workspaces`, {
    method: 'OPTIONS',
    headers: { origin: 'http://localhost:3100', 'access-control-request-method': 'GET' },
  })
  check('a CORS preflight answers 204', preflight.status === 204, String(preflight.status))
  check(
    'the preflight reflects the dashboard origin',
    preflight.headers.get('access-control-allow-origin') === 'http://localhost:3100',
    String(preflight.headers.get('access-control-allow-origin')),
  )

  const anonymous = await fetch(`${gateway}/api/apps`)
  check('the admin API refuses an anonymous caller', anonymous.status === 401 || anonymous.status === 403, String(anonymous.status))

  const emptyCatalogue = JSON.parse((await call('/api/workspaces', {}, 200)).text)
  check('an empty catalogue answers zero', emptyCatalogue.count === 0)

  // --- publishing ---------------------------------------------------------------------------
  const created = await call('/api/apps', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ uid: slug, name: 'E2E workspace', description: 'gateway v2 e2e' }),
  }, 201)
  const app = JSON.parse(created.text)
  check('create app answers a summary', app.uid === slug && app.status === 'draft')

  const duplicate = await call('/api/apps', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ uid: slug, name: 'again' }),
  }, 409)
  check('a duplicate uid is refused', duplicate.status === 409)
  const badManifestId = await call('/api/apps', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ uid: 'e2e-bad-manifest', name: 'bad', manifestId: 'e2e-bad-manifest' }),
  }, 422)
  const badBody = JSON.parse(badManifestId.text)
  check(
    'a manifest id the handset refuses is refused here',
    badManifestId.status === 422 &&
      /must be 2-40 lowercase letters/.test(badBody.message ?? '') &&
      badBody.data?.suggestion === 'e2e_bad_manifest',
  )


  const plainDocument = await call(`/api/apps/${slug}/schemas?version=0.9.9`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ manifest: { id: manifestId }, hub: { card: {} }, cards: [], collections: [] }),
  }, 422)
  check(
    'a single JSON document is refused: the folder zip is the only upload',
    /\.zip/.test(JSON.parse(plainDocument.text).message ?? ''),
    plainDocument.text,
  )

  const upload = await call(`/api/apps/${slug}/schemas?version=1.0.0`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ bundleBase64: Buffer.from(zipFor('1.0.0')).toString('base64') }),
  }, 201)
  const schema = JSON.parse(upload.text)
  check('upload stores the version unverified', schema.version === '1.0.0' && schema.verified === false)
  check('upload records the size', schema.size > 0)

  const unverified = await call(`/api/workspaces/${slug}/index.json`, {}, 404)
  check('an unverified version is not served', unverified.status === 404)
  const catalogueBefore = JSON.parse((await call('/api/workspaces', {}, 200)).text)
  check('an unverified app is absent from the catalogue', catalogueBefore.count === 0)

  const verified = JSON.parse((await call(`/api/apps/${slug}/schemas/${schema.id}/verify`, { method: 'POST' }, 200)).text)
  check('verify publishes the version', verified.app.status === 'active' && verified.app.version === '1.0.0')
  check('verify resolves the manifest id from the bundle', verified.app.manifestId === manifestId)

  const catalogue = JSON.parse((await call('/api/workspaces', {}, 200)).text)
  const entry = (catalogue.workspaces ?? []).find((workspace) => workspace.slug === slug)
  check('the catalogue lists the workspace', Boolean(entry))
  check('the catalogue carries the manifest id', entry?.manifestId === manifestId)
  check('the catalogue points at the gateway mount', (entry?.index ?? '').includes(`/api/v1/run/${scriptName}/`))

  const document = await call(`/api/workspaces/${slug}/index.json`, {}, 200)
  check('a public response carries CORS', document.headers.get('access-control-allow-origin') === '*')
  check('the digest header is exposed to the browser', (document.headers.get('access-control-expose-headers') ?? '').includes('etag'))
  check(
    'index.json serves the packed bundle',
    packedOk(document.text, '1.0.0'),
    document.text.slice(0, 300),
  )
  const plainAccess = JSON.parse(document.text).manifest?.access
  check(
    'index.json carries the licence controls from the app row, not the archive',
    plainAccess?.workspaceUid === slug && typeof plainAccess?.issuedAt === 'string',
    JSON.stringify(plainAccess),
  )
  check('index.json reports the version', document.headers.get('x-apex-version') === '1.0.0')
  const etag = document.headers.get('etag')
  check('index.json carries an ETag', Boolean(etag))
  const cached = await call(`/api/workspaces/${slug}/index.json`, { headers: { 'if-none-match': etag } }, 304)
  check('a matching If-None-Match answers 304', cached.status === 304)

  const bin = await call(`/api/workspaces/${slug}/workspace.bin`, {}, 200)
  check('workspace.bin starts with the APXW magic', new TextDecoder().decode(bin.bytes.subarray(0, 4)) === 'APXW')
  check('workspace.bin is the versioned container', bin.bytes[4] === 1)
  const decrypted = await decodeWorkspaceBin(bin.bytes, key)
  check(
    'workspace.bin decrypts with the workspace key',
    packedOk(decrypted, '1.0.0'),
    decrypted.slice(0, 300),
  )
  const sealed = JSON.parse(decrypted)
  check(
    'workspace.bin carries the licence controls from the app row',
    sealed.manifest?.access?.workspaceUid === slug && typeof sealed.manifest?.access?.issuedAt === 'string',
    JSON.stringify(sealed.manifest?.access),
  )
  check(
    'workspace.bin points updates at this gateway',
    String(sealed.manifest?.urls?.updates?.baseUrl ?? '').endsWith('/api/workspaces') &&
      sealed.manifest?.urls?.updates?.slug === slug,
    JSON.stringify(sealed.manifest?.urls),
  )
  const binEtag = bin.headers.get('etag')
  check('workspace.bin answers its own ETag', Boolean(binEtag) && binEtag !== etag)
  const binCached = await call(`/api/workspaces/${slug}/workspace.bin`, { headers: { 'if-none-match': binEtag } }, 304)
  check('a matching If-None-Match answers 304 for the bin', binCached.status === 304)

  const byManifest = await call(`/api/workspaces/${manifestId}/index.json`, {}, 200)
  check('a slug resolves by manifest id too', byManifest.status === 200)

  const share = JSON.parse((await call(`/api/workspaces/${slug}/share`, {}, 200)).text)
  check('share answers the index URL', share.url.endsWith(`/api/workspaces/${slug}/index.json`))
  check('share renders a QR', String(share.qr ?? '').startsWith('<svg'))
  check(
    'share offers the sealed container for a prod handset',
    share.bin?.url.endsWith(`/api/workspaces/${slug}/workspace.bin`) && share.bin?.sealed === true,
    JSON.stringify(share.bin),
  )
  check('share renders a QR for the container too', String(share.bin?.qr ?? '').startsWith('<svg'))

  // --- multipart upload (the dashboard's path) ----------------------------------------------
  const boundary = `----apex${Date.now()}`
  const multipart = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="version"\r\n\r\n1.0.1\r\n`),
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="notes"\r\n\r\nsecond cut\r\n`),
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="bundle.zip"\r\nContent-Type: application/zip\r\n\r\n`),
    Buffer.from(Buffer.from(zipFor('1.0.1')).toString('base64')),
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ])
  const second = JSON.parse((await call(`/api/apps/${slug}/schemas`, {
    method: 'POST',
    headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
    body: multipart,
  }, 201)).text)
  check('multipart upload takes the version field', second.version === '1.0.1')
  check('multipart upload takes the notes field', second.notes === 'second cut')

  // --- zip upload (the workspace folder, the authoring path) ---------------------------------
  const zipTree = zipSync({
    'owner-pos/workspace.json': strToU8(JSON.stringify({
      format: 'apex.workspace/1',
      id: manifestId,
      title: 'E2E zip',
      version: '1.0.2',
      cards: { dir: 'tools', order: ['home'] },
      collections: { dir: 'collections', files: ['inventory.json'] },
    })),
    'owner-pos/card.json': strToU8(JSON.stringify({ card: { type: 'container', items: [] } })),
    'owner-pos/tool_catalog.json': strToU8('{"tools":[]}'),
    'owner-pos/tools/home.json': strToU8(JSON.stringify({ title: 'Home', body: { type: 'container', items: [] } })),
    'owner-pos/collections/index.json': strToU8('{"collections":["inventory.json"]}'),
    'owner-pos/collections/inventory.json': strToU8('{"name":"inventory","fields":[]}'),
  })
  const zipped = JSON.parse((await call(`/api/apps/${slug}/schemas?version=1.0.2`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ bundleBase64: Buffer.from(zipTree).toString('base64') }),
  }, 201)).text)
  check(
    'a zip upload is scanned for its structure',
    zipped.structure?.root === 'owner-pos' &&
      zipped.structure?.cards?.[0] === 'home' &&
      zipped.structure?.collections?.[0] === 'inventory',
    JSON.stringify(zipped.structure),
  )
  await call(`/api/apps/${slug}/schemas/${zipped.id}/verify`, { method: 'POST' }, 200)
  const zipDocument = JSON.parse((await call(`/api/workspaces/${slug}/index.json`, {}, 200)).text)
  check(
    'the served document is the packed bundle',
    zipDocument.format === 'apex.workspace.bundle/1' &&
      zipDocument.manifest?.id === manifestId &&
      zipDocument.cards?.[0]?.name === 'home',
    JSON.stringify(zipDocument.manifest),
  )

  const scanned = JSON.parse(
    (await call(`/api/apps/${slug}/schemas/${zipped.id}/structure`, {}, 200)).text,
  )
  check(
    'a stored version is re-scanned for its structure',
    scanned.structure?.hub === 'hub' &&
      scanned.structure?.cards?.[0] === 'home' &&
      scanned.structure?.errors?.length === 0,
    JSON.stringify(scanned.structure),
  )
  check(
    'the scan reports the controls the gateway will stamp',
    scanned.access?.workspaceUid === slug && scanned.published === true,
    JSON.stringify(scanned.access),
  )
  check(
    'the scan reports both install links',
    String(scanned.served?.index ?? '').endsWith(`/api/workspaces/${slug}/index.json`) &&
      String(scanned.served?.bin ?? '').endsWith(`/api/workspaces/${slug}/workspace.bin`),
    JSON.stringify(scanned.served),
  )

  const brokenZip = zipSync({ 'owner-pos/card.json': strToU8('{}') })
  const refused = await call(`/api/apps/${slug}/schemas?version=9.9.9`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ bundleBase64: Buffer.from(brokenZip).toString('base64') }),
  }, 422)
  check(
    'a zip with no workspace.json is refused with its issues',
    (JSON.parse(refused.text).data?.issues ?? []).join(' ').includes('workspace.json'),
    refused.text,
  )

  const rawZip = await call(`/api/apps/${slug}/schemas?version=9.9.8`, {
    method: 'POST',
    headers: { 'content-type': 'application/zip' },
    body: zipTree,
  }, 422)
  check(
    'a raw zip is refused with the base64 instruction',
    rawZip.text.includes('base64'),
    rawZip.text,
  )

  // --- webhooks -----------------------------------------------------------------------------
  const receiver = await startReceiver()
  const hook = JSON.parse((await call(`/api/apps/${slug}/webhooks`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ url: receiver.url, events: ['schema.verified'] }),
  }, 201)).text)
  check('a webhook endpoint answers a secret', String(hook.secret ?? '').startsWith('whsec_'))

  await call(`/api/apps/${slug}/schemas/${second.id}/verify`, { method: 'POST' }, 200)
  check('the verified event reached the receiver', receiver.received.length === 1)
  const delivery = receiver.received[0]
  const expected = `sha256=${createHmac('sha256', hook.secret).update(delivery?.body ?? '').digest('hex')}`
  check('the delivery is signed over the exact body', delivery?.headers['x-apex-signature'] === expected)
  const event = JSON.parse(delivery?.body ?? '{}')
  check('the delivery names the event and the app', event.event === 'schema.verified' && event.app?.uid === slug)

  const hooks = JSON.parse((await call(`/api/apps/${slug}/webhooks`, {}, 200)).text)
  check('the delivery log is stored on the app', (hooks.deliveries ?? []).length === 1)
  const ping = JSON.parse((await call(`/api/apps/${slug}/webhooks/${hook.id}/test`, { method: 'POST' }, 200)).text)
  check('the test button delivers a ping', (ping.deliveries ?? []).some((entry) => entry.event === 'ping' && entry.ok))
  receiver.close()

  // --- licensing ----------------------------------------------------------------------------
  const expired = await call(`/api/apps/${slug}/license`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ expiresAt: '2020-01-01' }),
  }, 200)
  check('the licence accepts a past date', JSON.parse(expired.text).app.status === 'expired')
  const expiredDocument = await call(`/api/workspaces/${slug}/index.json`, {}, 410)
  check('an expired workspace answers 410', expiredDocument.status === 410)
  const shortLicence = await call(`/api/apps/${slug}/license`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ expiresAt: '2099-01-01' }),
  }, 200)
  check('the licence takes a future date', JSON.parse(shortLicence.text).app.status === 'active')
  const stampedDocument = JSON.parse((await call(`/api/workspaces/${slug}/index.json`, {}, 200)).text)
  check(
    'the plaintext bundle carries the row expiry, so a dev install honours it too',
    String(stampedDocument.manifest?.access?.expiresAt ?? '').startsWith('2099-01-01'),
    JSON.stringify(stampedDocument.manifest?.access),
  )
  await call(`/api/apps/${slug}/license`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ expiresAt: '2020-01-01' }),
  }, 200)
  const expiredCatalogue = JSON.parse((await call('/api/workspaces', {}, 200)).text)
  check('an expired workspace leaves the catalogue', expiredCatalogue.count === 0)

  await call(`/api/apps/${slug}/license`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ expiresAt: null }),
  }, 200)
  await call(`/api/apps/${slug}/license`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ revoked: true }),
  }, 200)
  const revoked = await call(`/api/workspaces/${slug}/index.json`, {}, 403)
  check('a revoked workspace answers 403', revoked.status === 403)
  await call(`/api/apps/${slug}/license`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ revoked: false }),
  }, 200)
  check('clearing the licence restores the workspace', (await call(`/api/workspaces/${slug}/index.json`, {}, 200)).status === 200)

  // --- accounts, requests and complaints ----------------------------------------------------
  //
  // The gateway has no sign-up of its own: accounts are ApexKit users, created through ApexKit's
  // own admin surface, and the token comes from ApexKit's `/auth/login`.
  const clientEmail = `${slug}@example.com`
  await createApexUser(clientEmail, 'password123')
  const clientToken = await login(clientEmail, 'password123')
  check('ApexKit issues the client token', Boolean(clientToken))
  const asClient = (path, init = {}, expected = 200) =>
    call(path, { ...init, headers: { ...(init.headers ?? {}), authorization: `Bearer ${clientToken}` } }, expected)

  const me = JSON.parse((await asClient('/api/me', {}, 200)).text)
  check('the token identifies the client', me.user?.email === clientEmail)

  const overview = JSON.parse((await asClient('/api/me/overview', {}, 200)).text)
  check('the overview answers counts', typeof overview.summary?.workspaces === 'number')

  const request = JSON.parse((await asClient('/api/me/requests', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: `${slug} requested`, description: 'please provision' }),
  }, 201)).text)
  check('a client can request a workspace', request.request?.status === 'pending')

  // `/api/admin/**` is session-only: the machine token opens `/api/apps/**`, not the admin UI.
  const asAdmin = (path, init = {}, expected = 200) =>
    call(path, { ...init, headers: { ...(init.headers ?? {}), authorization: `Bearer ${apexToken}` } }, expected)

  const pending = JSON.parse((await asAdmin('/api/admin/requests', {}, 200)).text)
  check('the admin sees the pending request', (pending.requests ?? []).some((entry) => entry.id === request.request.id))

  const decided = JSON.parse((await asAdmin(`/api/admin/requests/${request.request.id}/decide`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ status: 'approved', expiresAt: 30 }),
  }, 200)).text)
  check('approval provisions the app', decided.app?.status === 'draft' && Boolean(decided.app?.uid))
  const mine = JSON.parse((await asClient('/api/me/workspaces', {}, 200)).text)
  check('the approved workspace is the client’s', (mine.workspaces ?? []).some((entry) => entry.uid === decided.app.uid))

  const complaint = JSON.parse((await asClient('/api/me/complaints', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ subject: 'E2E complaint', message: 'the terminal ate my shift report' }),
  }, 201)).text)
  check('a client can file a complaint', complaint.complaint?.status === 'open')
  const patched = JSON.parse((await asAdmin(`/api/admin/complaints/${complaint.complaint.id}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ status: 'resolved', note: 'handled in e2e' }),
  }, 200)).text)
  check('an admin can resolve a complaint', patched.complaint?.status === 'resolved')

  // --- developer budgets: what an owner may publish ------------------------------------------
  //
  // The admin owns the terminal and hands a developer licence-days and a workspace count; every
  // licence day is drawn from that budget, so a developer cannot outlive the subscription.
  const devEmail = `dev-${slug}@example.com`
  await createApexUser(devEmail, 'password123')
  const budget = JSON.parse((await asAdmin('/api/admin/developers', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: devEmail, credits: 10, maxWorkspaces: 2, maxLicenceDays: 7 }),
  }, 201)).text)
  check('the admin assigns a developer budget', budget.credits === 10 && budget.maxWorkspaces === 2)

  const devToken = await login(devEmail, 'password123')
  const asDev = (path, init = {}, expected = 200) =>
    call(path, { ...init, headers: { ...(init.headers ?? {}), authorization: `Bearer ${devToken}` } }, expected)

  const devMe = JSON.parse((await asDev('/api/me', {}, 200)).text)
  check('the budget row makes the account a developer', devMe.user?.role === 'developer' && devMe.developer?.credits === 10)

  const devUid = `${slug}-dev`
  const devCreated = await asDev('/api/apps', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ uid: devUid, name: 'Developer workspace', days: 5 }),
  }, 201)
  check('a developer publishes inside the budget', devCreated.status === 201)
  const afterCreate = JSON.parse((await asDev('/api/me', {}, 200)).text)
  check('creating draws licence-days from the budget', afterCreate.developer?.credits === 5 && afterCreate.developer?.usedWorkspaces === 1)

  const tooLong = await asDev('/api/apps', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ uid: `${slug}-long`, name: 'Too long', days: 8 }),
  }, 402)
  check('a licence past the per-workspace cap is refused', tooLong.status === 402)

  const tooDear = await asDev('/api/apps', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ uid: `${slug}-dear`, name: 'Too dear', days: 6 }),
  }, 402)
  check('a licence past the remaining credits is refused', tooDear.status === 402)

  await asDev('/api/apps', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ uid: `${slug}-dev2`, name: 'Second workspace', days: 1 }),
  }, 201)
  const overCount = await asDev('/api/apps', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ uid: `${slug}-dev3`, name: 'Third workspace', days: 1 }),
  }, 402)
  check('the workspace count cap is enforced', overCount.status === 402)

  const devList = JSON.parse((await asDev('/api/apps', {}, 200)).text)
  check(
    'a developer only lists their own workspaces',
    devList.apps.every((app) => app.uid.startsWith(`${slug}-dev`)),
    devList.apps.map((app) => app.uid).join(','),
  )
  const foreign = await asDev(`/api/apps/${slug}`, {}, 404)
  check('a developer cannot read another owner’s workspace', foreign.status === 404)
  const reassign = await asDev(`/api/apps/${devUid}/license`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ownerEmail: 'someone@else.example' }),
  }, 403)
  check('a developer cannot reassign a workspace', reassign.status === 403)

  const extended = JSON.parse((await asDev(`/api/apps/${devUid}/license`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ days: 6 }),
  }, 200)).text)
  const afterExtend = JSON.parse((await asDev('/api/me', {}, 200)).text)
  check('extending a licence charges the difference', afterExtend.developer?.credits === 3 && Boolean(extended.app?.expiresAt))

  const adminList = JSON.parse((await asAdmin('/api/admin/developers', {}, 200)).text)
  const row = (adminList.developers ?? []).find((entry) => entry.email === devEmail)
  check('the admin sees the developer’s usage', row?.usedWorkspaces === 2 && row?.credits === 3)

  // A developer manages the versions and webhooks of a workspace they own: ownership is the gate,
  // not the role. A foreign uid answers 404, never 403.
  const devSchema = JSON.parse((await asDev(`/api/apps/${devUid}/schemas?version=0.1.0`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ bundleBase64: Buffer.from(zipFor('0.1.0')).toString('base64') }),
  }, 201)).text)
  const devDownload = await asDev(`/api/apps/${devUid}/schemas/${devSchema.id}/download`, {}, 200)
  check(
    'a developer downloads their own stored bundle',
    packedOk(devDownload.text, '0.1.0'),
    devDownload.text.slice(0, 300),
  )
  const devHook = JSON.parse((await asDev(`/api/apps/${devUid}/webhooks`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ url: receiver.url, events: ['schema.verified'] }),
  }, 201)).text)
  check('a developer adds a webhook to their own workspace', String(devHook.secret ?? '').startsWith('whsec_'))
  const devPing = JSON.parse((await asDev(`/api/apps/${devUid}/webhooks/${devHook.id}/test`, { method: 'POST' }, 200)).text)
  check('a developer tests their own webhook', (devPing.deliveries ?? []).some((entry) => entry.event === 'ping'))
  await asDev(`/api/apps/${devUid}/webhooks/${devHook.id}`, { method: 'DELETE' }, 200)
  const afterHook = JSON.parse((await asDev(`/api/apps/${devUid}/webhooks`, {}, 200)).text)
  check('a developer removes their own webhook', afterHook.count === 0)

  const devRejected = JSON.parse((await asDev(`/api/apps/${devUid}/schemas/${devSchema.id}/reject`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ reason: 'e2e rejection' }),
  }, 200)).text)
  check('a developer rejects their own version', devRejected.schema?.verified === false)
  await asDev(`/api/apps/${devUid}/schemas/${devSchema.id}`, { method: 'DELETE' }, 200)
  const gone = await asDev(`/api/apps/${devUid}/schemas/${devSchema.id}/download`, {}, 404)
  check('deleting a version takes its stored document with it', gone.status === 404)
  const foreignBundle = await asDev(`/api/apps/${slug}/schemas/${schema.id}/download`, {}, 404)
  check('a developer cannot download another owner’s bundle', foreignBundle.status === 404)

  // The pickers read every ApexKit account, not only the ones that already hold a budget.
  const accounts = await call('/api/admin/users', { headers: { authorization: `Bearer ${apexToken}` } }, 200)
  const listed = JSON.parse(accounts.text)
  check(
    'the admin lists every ApexKit account',
    (listed.users ?? []).some((entry) => entry.email === devEmail) &&
      (listed.users ?? []).some((entry) => entry.email === clientEmail),
    String(listed.count),
  )
  check('the account list carries a role per row', (listed.users ?? []).every((entry) => typeof entry.role === 'string'))
  const machineUsers = await call('/api/admin/users', {}, 401)
  check('the account directory refuses the machine token', machineUsers.status === 401 || machineUsers.status === 403)

  await asAdmin(`/api/admin/developers/${budget.id}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ active: false }),
  }, 200)
  const suspended = await asDev('/api/apps', {}, 403)
  check('a suspended developer loses workspace access', suspended.status === 403)

  // The admin owns every workspace, including the developer's.
  const adminView = JSON.parse((await call(`/api/apps/${devUid}`, {}, 200)).text)
  check('the admin can read a developer’s workspace', adminView.app?.uid === devUid)
  for (const uid of [`${slug}-dev`, `${slug}-dev2`]) await call(`/api/apps/${uid}`, { method: 'DELETE' }, 200)

  // --- teardown -----------------------------------------------------------------------------
  await call(`/api/apps/${slug}`, { method: 'DELETE' }, 200)
  const afterDelete = JSON.parse((await call('/api/workspaces', {}, 200)).text)
  check('a deleted app leaves the catalogue', !(afterDelete.workspaces ?? []).some((workspace) => workspace.slug === slug))

  // Deleting takes the version rows with it, so the uid can be provisioned again from scratch.
  const recreated = await call('/api/apps', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ uid: slug, name: 'E2E workspace' }),
  }, 201)
  check('a deleted uid can be created again', recreated.status === 201)
  const reupload = await call(`/api/apps/${slug}/schemas?version=1.0.0`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ bundleBase64: Buffer.from(zipFor('1.0.0')).toString('base64') }),
  }, 201)
  check('the same version can be uploaded to the new app', reupload.status === 201)
  await call(`/api/apps/${slug}`, { method: 'DELETE' }, 200)
} catch (error) {
  failures += 1
  console.error(`  FAIL ${error instanceof Error ? error.message : String(error)}`)
} finally {
  stopApexKit()
}

if (failures > 0) {
  console.error(`\n${failures} check(s) failed`)
  process.exit(1)
}
console.log('\nall checks passed')
