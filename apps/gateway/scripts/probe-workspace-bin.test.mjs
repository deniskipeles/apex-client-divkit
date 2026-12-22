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
  meta: { manifestId: 'test_1', title: 'Test One' },
  manifest: { id: 'test_1', title: 'Test One', access: { expiresAt: '2999-01-01T00:00:00Z' } },
  cards: { a: {}, b: {} },
  order: ['a', 'b'],
  collections: { 'items.json': {} },
}

test('a sealed bundle reports its manifest when the key matches', async () => {
  const path = await seal(bundle, 'a-passphrase')
  const { code, out } = await run(['--file', path, '--key', 'a-passphrase'])
  assert.equal(code, 0, out)
  assert.match(out, /decrypt\s+ok/)
  assert.match(out, /test_1 · Test One/)
  assert.match(out, /2 card\(s\), 1 collection\(s\)/)
  assert.match(out, /licence\s+expires 2999-01-01/)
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
  const { out } = await run(['--file', path, '--key', 'k', '--app-id', 'app_deadbeef'])
  assert.match(out, /this app id app_deadbeef matches/)
})
