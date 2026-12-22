/**
 * The probe earns its keep only if it separates "the link is dead" from "the key is wrong".
 * Run with `node --test apps/gateway/scripts/probe-workspace-bin.test.mjs` — no dependencies.
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createCipheriv, createHash, randomBytes } from 'node:crypto'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'

const script = fileURLToPath(new URL('./probe-workspace-bin.mjs', import.meta.url))

function run(args) {
  return new Promise((resolve) => {
    execFile(process.execPath, [script, ...args], (error, stdout, stderr) => {
      resolve({ code: error?.code ?? 0, out: `${stdout}${stderr}` })
    })
  })
}

async function seal(manifest, keyText) {
  const key = /^[0-9a-f]{64}$/i.test(keyText)
    ? Buffer.from(keyText, 'hex')
    : createHash('sha256').update(keyText, 'utf8').digest()
  const nonce = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, nonce)
  const plain = gzipSync(Buffer.from(JSON.stringify(manifest)))
  const body = Buffer.concat([cipher.update(plain), cipher.final()])
  const directory = await mkdtemp(join(tmpdir(), 'apex-probe-'))
  const path = join(directory, 'workspace.bin')
  await writeFile(path, Buffer.concat([Buffer.from('APXW'), Buffer.from([1]), nonce, body, cipher.getAuthTag()]))
  return path
}

const bundle = {
  format: 'apex.workspace.bundle/1',
  origin: 'gateway',
  manifest: { format: 'apex.workspace/1', id: 'test_1', title: 'Test One', access: { expiresAt: '2999-01-01T00:00:00Z' } },
  hub: { card: { variables: [] } },
  cards: [{ name: 'a', body: {} }, { name: 'b', body: {} }],
  collections: [{ name: 'items' }],
  icons: {},
}

test('a sealed bundle reports its manifest when the key matches', async () => {
  const path = await seal(bundle, 'a-passphrase')
  const { code, out } = await run(['--file', path, '--key', 'a-passphrase'])
  assert.equal(code, 0, out)
  assert.match(out, /decrypt\s+ok/)
  assert.match(out, /test_1 · Test One/)
  assert.match(out, /2 card\(s\), 1 collection\(s\)/)
  assert.match(out, /verdict\s+accepted — licence valid until 2999-01-01/)
})

test('a different key is named as the reason, not as a broken file', async () => {
  const path = await seal(bundle, 'the-apk-key')
  const { code, out } = await run(['--file', path, '--key', 'the-gateway-key'])
  assert.equal(code, 1, out)
  assert.match(out, /container\s+ok/)
  assert.match(out, /decrypt\s+FAILED/)
  assert.match(out, /gateway sealed this with a different workspace key/)
})

test('a JSON answer is reported as not being a bundle', async () => {
  const path = await seal(bundle, 'k')
  const { code, out } = await run(['--file', path])
  assert.equal(code, 0)
  assert.match(out, /decrypt\s+skipped/)

  const notABundle = await seal(bundle, 'k')
  await writeFile(notABundle, Buffer.from('{"error":"expired"}'))
  const failed = await run(['--file', notABundle])
  assert.equal(failed.code, 1, failed.out)
  assert.match(failed.out, /not an APXW bundle/)
  assert.match(failed.out, /a JSON answer/)
})

test('a pinned licence names the app id it expects', async () => {
  const pinned = { ...bundle, manifest: { ...bundle.manifest, access: { pinnedAppIds: ['app_deadbeef'] } } }
  const path = await seal(pinned, 'k')
  assert.match((await run(['--file', path, '--key', 'k', '--app-id', 'app_deadbeef'])).out, /accepted — licence no expiry, pinned to app_deadbeef/)
  const foreign = await run(['--file', path, '--key', 'k', '--app-id', 'app_0badf00d'])
  assert.match(foreign.out, /Rejected: workspace is pinned to another device \(your App ID: app_0badf00d\)/)
})

test('an expired licence is the phone’s expiry bounce, verbatim', async () => {
  const expired = { ...bundle, manifest: { ...bundle.manifest, access: { expiresAt: '2020-01-31T00:00:00Z' } } }
  const path = await seal(expired, 'k')
  const { code, out } = await run(['--file', path, '--key', 'k'])
  assert.equal(code, 0)
  assert.match(out, /Rejected: workspace key expired on 2020-01-31/)
})

test('a bundle the handset cannot decode is named, not decoded silently', async () => {
  const badId = { ...bundle, manifest: { ...bundle.manifest, id: 'Test One' } }
  const path = await seal(badId, 'k')
  const { out } = await run(['--file', path, '--key', 'k'])
  assert.match(out, /Rejected: not a workspace bundle \(workspace id 'Test One' must be/)

  const noHub = { ...bundle, hub: undefined }
  const second = await seal(noHub, 'k')
  assert.match((await run(['--file', second, '--key', 'k'])).out, /missing hub card/)
})
