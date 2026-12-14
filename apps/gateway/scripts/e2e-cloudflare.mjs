/**
 * End-to-end against the Cloudflare build: `pnpm build:cf`, `pnpm preview:cf`, then
 *   node scripts/e2e-cloudflare.mjs
 *
 * It registers a user, approves their request as the ApexKit admin, publishes a bundle,
 * decrypts the worker-sealed APXW with Node's crypto, and exercises expiry/revocation — the
 * same work the handset does, so a missing Web API or a Node-only import shows up here.
 */
import { createDecipheriv } from 'node:crypto'
import { gunzipSync } from 'node:zlib'

const BASE = process.env.BASE ?? 'http://127.0.0.1:8788'
const KEY = Buffer.from(
  process.env.APEX_WORKSPACE_KEY ??
    '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
  'hex',
)
let cookie = ''
const checks = []
const check = (name, ok, extra = '') => {
  checks.push({ name, ok })
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ` — ${extra}` : ''}`)
}

async function call(path, init = {}) {
  const headers = { ...(init.headers ?? {}) }
  if (cookie) headers.cookie = cookie
  if (init.body && !(init.body instanceof FormData)) headers['content-type'] = 'application/json'
  const response = await fetch(`${BASE}${path}`, { ...init, headers })
  const setCookie = response.headers.get('set-cookie')
  if (setCookie) cookie = setCookie.split(';')[0]
  const text = await response.text()
  let body = text
  try { body = text ? JSON.parse(text) : null } catch {}
  return { status: response.status, body, headers: response.headers }
}

const stamp = Date.now().toString(36)
const email = `e2e-${stamp}@example.com`

// --- auth ------------------------------------------------------------------------------------
let r = await call('/api/auth/me')
check('anonymous /me is empty', r.status === 200 && r.body.user === null)

r = await call('/api/auth/register', { method: 'POST', body: JSON.stringify({ email, password: 'correct-horse-9', name: 'E2E', company: 'Test' }) })
check('register creates an ApexKit user', r.status === 200 && r.body.user.email === email, JSON.stringify(r.body).slice(0, 120))

r = await call('/api/auth/me')
check('session cookie authenticates', r.body.user?.email === email)

r = await call('/api/me/requests', { method: 'POST', body: JSON.stringify({ name: 'Cloudflare POS', slug: `cf-pos-${stamp}`, description: 'deployed on pages', platform: 'android' }) })
const requestId = r.body.id
check('user can raise a request', r.status === 201 && r.body.status === 'pending')

r = await call('/api/me/complaints', { method: 'POST', body: JSON.stringify({ subject: 'QR fails', message: 'scanning the share link does nothing', severity: 'high' }) })
check('user can raise a complaint', r.status === 201 && r.body.status === 'open')

// --- admin -----------------------------------------------------------------------------------
cookie = ''
r = await call('/api/auth/login', { method: 'POST', body: JSON.stringify({ email: 'admin@apexkit.io', password: 'password' }) })
check('ApexKit admin signs in as gateway admin', r.status === 200 && r.body.user.role === 'admin', JSON.stringify(r.body).slice(0, 120))

r = await call('/api/admin/requests')
const pending = r.body.requests.find((entry) => entry.id === requestId)
check('admin sees the request', Boolean(pending))

r = await call(`/api/admin/requests/${requestId}/decide`, { method: 'POST', body: JSON.stringify({ status: 'approved', note: 'provisioned', expiresAt: '2030-01-01' }) })
const slug = r.body.app?.uid
check('approval provisions the app with an owner + expiry', r.status === 200 && r.body.app.ownerEmail === email && Boolean(r.body.app.expiresAt), JSON.stringify(r.body.app ?? r.body).slice(0, 160))

r = await call('/api/admin/complaints')
const complaintId = r.body.complaints[0]?.id
check('admin sees the complaint', Boolean(complaintId))
r = await call(`/api/admin/complaints/${complaintId}`, { method: 'PATCH', body: JSON.stringify({ status: 'resolved', note: 'fixed in 1.2.0' }) })
check('admin can resolve a complaint', r.body.complaint.status === 'resolved')

// --- publish ---------------------------------------------------------------------------------
const bundle = {
  manifest: { id: `cf_pos_${stamp}`, version: '1.0.0', name: 'Cloudflare POS' },
  cards: { hub: { type: 'container', items: [] } },
}
const form = new FormData()
form.append('file', new Blob([JSON.stringify(bundle)], { type: 'application/json' }), 'bundle.json')
form.append('version', '1.0.0')
r = await call(`/api/apps/${slug}/schemas`, { method: 'POST', body: form })
const schemaId = r.body.id
check('admin uploads a bundle', r.status === 201 && Boolean(schemaId), JSON.stringify(r.body).slice(0, 120))

r = await call(`/api/apps/${slug}/schemas/${schemaId}/verify`, { method: 'POST' })
check('verify publishes the version', r.status === 200 && r.body.app.status === 'active')

// --- delivery --------------------------------------------------------------------------------
r = await call(`/api/workspaces/${slug}/index.json`)
check('index.json serves the plaintext bundle', r.status === 200 && r.body.manifest.id === `cf_pos_${stamp}`)

const binResponse = await fetch(`${BASE}/api/workspaces/${slug}/workspace.bin`)
const blob = Buffer.from(await binResponse.arrayBuffer())
check('workspace.bin is APXW', blob.subarray(0, 4).toString('ascii') === 'APXW' && blob[4] === 1)
const body = blob.subarray(17)
const decipher = createDecipheriv('aes-256-gcm', KEY, blob.subarray(5, 17))
decipher.setAuthTag(body.subarray(body.length - 16))
const plain = gunzipSync(Buffer.concat([decipher.update(body.subarray(0, body.length - 16)), decipher.final()])).toString('utf8')
check('Node/Java decrypts the worker-sealed bin', JSON.parse(plain).manifest.id === `cf_pos_${stamp}`)

// --- licence enforcement ---------------------------------------------------------------------
r = await call(`/api/apps/${slug}/license`, { method: 'PATCH', body: JSON.stringify({ expiresAt: '2020-01-01' }) })
check('admin can expire a workspace', r.status === 200 && r.body.app.status === 'expired')

r = await call(`/api/workspaces/${slug}/index.json`)
check('expired workspace answers 410', r.status === 410)
r = await call('/api/workspaces')
check('catalogue hides expired workspaces', !r.body.workspaces.some((entry) => entry.slug === slug))

r = await call(`/api/apps/${slug}/license`, { method: 'PATCH', body: JSON.stringify({ expiresAt: null, revoked: true }) })
r = await call(`/api/workspaces/${slug}/index.json`)
check('revoked workspace answers 403', r.status === 403)

r = await call(`/api/apps/${slug}/license`, { method: 'PATCH', body: JSON.stringify({ revoked: false }) })
r = await call(`/api/workspaces/${slug}/index.json`)
check('restored workspace serves again', r.status === 200)

// --- ownership -------------------------------------------------------------------------------
cookie = ''
r = await call('/api/auth/login', { method: 'POST', body: JSON.stringify({ email, password: 'correct-horse-9' }) })
r = await call('/api/me/workspaces')
check('owner sees the provisioned workspace', r.body.workspaces.some((entry) => entry.uid === slug))
r = await call('/api/me/overview')
check('overview summarises the account', r.body.summary.workspaces >= 1 && r.body.summary.role === 'client')

const failed = checks.filter((entry) => !entry.ok)
console.log(`\n${checks.length - failed.length}/${checks.length} checks passed`)
process.exit(failed.length === 0 ? 0 : 1)
