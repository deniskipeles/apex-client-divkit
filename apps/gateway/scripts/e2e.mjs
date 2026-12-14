#!/usr/bin/env node
/**
 * End-to-end check against a running stack (ApexKit + gateway).
 *
 *   APEXKIT_URL=http://127.0.0.1:8090 \
 *   GATEWAY_ADMIN_TOKEN=dev-token \
 *   APEX_WORKSPACE_KEY=<64 hex> \
 *   node apps/gateway/scripts/e2e.mjs
 *
 * Proves the whole promise: a plain JSON upload is stored, is NOT served while unverified,
 * is served as a byte-identical APXW bundle once verified, and fires a signed webhook.
 */
import { createServer } from 'node:http'
import { createHmac } from 'node:crypto'
import { decodeWorkspaceBin, workspaceKeyFrom } from '@apex/workspace-bin'

const gateway = (process.env.GATEWAY_URL ?? 'http://127.0.0.1:3100').replace(/\/+$/, '')
const token = process.env.GATEWAY_ADMIN_TOKEN ?? 'dev-token'
const keyText = process.env.APEX_WORKSPACE_KEY ?? ''
const key = workspaceKeyFrom(keyText)
if (!key) {
  console.error('set APEX_WORKSPACE_KEY so the .bin can be decrypted')
  process.exit(2)
}

const slug = `e2e-${Date.now().toString(36)}`
const bundle = {
  format: 'apex-workspace/1',
  manifest: { id: slug.replace(/-/g, '_'), title: 'E2E', subtitle: 'gateway e2e', version: '1.0.0' },
  hub: { card: { type: 'container', items: [] } },
  cards: [],
  collections: [],
  icons: {},
}
const body = JSON.stringify(bundle)

let failures = 0
const check = (label, condition, detail = '') => {
  if (condition) console.log(`  ok   ${label}`)
  else {
    failures += 1
    console.error(`  FAIL ${label}${detail ? ` — ${detail}` : ''}`)
  }
}

async function call(path, init = {}, expected = 200) {
  const response = await fetch(`${gateway}${path}`, {
    ...init,
    headers: { authorization: `Bearer ${token}`, ...(init.headers ?? {}) },
  })
  const text = await response.text()
  if (expected !== undefined && response.status !== expected) {
    throw new Error(`${init.method ?? 'GET'} ${path} → ${response.status}: ${text.slice(0, 300)}`)
  }
  return { status: response.status, text, headers: response.headers }
}

const received = []
const hook = createServer((req, res) => {
  const chunks = []
  req.on('data', (chunk) => chunks.push(chunk))
  req.on('end', () => {
    received.push({
      event: req.headers['x-apex-event'],
      signature: req.headers['x-apex-signature'],
      body: Buffer.concat(chunks).toString('utf8'),
    })
    res.writeHead(204).end()
  })
})
await new Promise((resolve) => hook.listen(0, '127.0.0.1', resolve))
const hookUrl = `http://127.0.0.1:${hook.address().port}/hook`

try {
  console.log(`gateway ${gateway} · app ${slug}`)
  const health = JSON.parse((await call('/api/health')).text)
  check('health reports apex-kit', health.status === 'ok' && Boolean(health.apexkit))

  await call('/api/apps', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ uid: slug, name: 'E2E workspace', description: 'gateway e2e' }),
  }, 200)

  const hookCreated = JSON.parse(
    (await call(`/api/apps/${slug}/webhooks`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ url: hookUrl }),
    }, 201)).text,
  )

  const schema = JSON.parse(
    (await call(`/api/apps/${slug}/schemas?version=1.0.0&name=e2e`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body,
    }, 201)).text,
  )
  check('upload stores the document', schema.size === Buffer.byteLength(body))
  check('upload records the sha256', schema.sha256.length === 64)

  await call(`/api/workspaces/${slug}/index.json`, {}, 404)
  await call(`/api/workspaces/${slug}/workspace.bin`, {}, 404)
  check('unverified version is not served', true)

  const catalogueBefore = JSON.parse((await call('/api/workspaces/index.json')).text)
  check('catalogue hides unverified apps', !catalogueBefore.workspaces.some((entry) => entry.slug === slug))

  await call(`/api/apps/${slug}/schemas/${schema.id}/verify`, { method: 'POST' }, 200)

  const document = await call(`/api/workspaces/${slug}/index.json`)
  check('index.json returns the uploaded bytes', document.text === body)

  const bin = await fetch(`${gateway}/api/workspaces/${slug}/workspace.bin`)
  const blob = Buffer.from(await bin.arrayBuffer())
  check('workspace.bin is an APXW container', blob.subarray(0, 4).toString('ascii') === 'APXW')
  check('workspace.bin decrypts to the upload', (await decodeWorkspaceBin(blob, key)) === body)

  const catalogueAfter = JSON.parse((await call('/api/workspaces/index.json')).text)
  check(
    'catalogue lists the verified app',
    catalogueAfter.workspaces.some((entry) => entry.slug === slug && entry.version === '1.0.0'),
  )

  const share = JSON.parse((await call(`/api/workspaces/${slug}/share`)).text)
  check('share returns a QR', typeof share.qr === 'string' && share.qr.includes('<svg'))

  await new Promise((resolve) => setTimeout(resolve, 300))
  const verified = received.find((entry) => entry.event === 'schema.verified')
  check('webhook fired for schema.verified', Boolean(verified))
  if (verified) {
    const expected = `sha256=${createHmac('sha256', hookCreated.secret).update(verified.body).digest('hex')}`
    check('webhook signature verifies', verified.signature === expected)
  }

  await call(`/api/apps/${slug}/schemas/${schema.id}/reject`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ reason: 'e2e' }),
  }, 200)
  await call(`/api/workspaces/${slug}/workspace.bin`, {}, 404)
  check('rejecting the published version takes it offline', true)

  await call(`/api/apps/${slug}`, { method: 'DELETE' }, 200)
  console.log(failures === 0 ? '\nall checks passed' : `\n${failures} check(s) failed`)
} catch (cause) {
  failures += 1
  console.error('\nE2E error:', cause instanceof Error ? cause.message : cause)
} finally {
  hook.close()
}
process.exit(failures === 0 ? 0 : 1)
