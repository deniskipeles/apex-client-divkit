import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { gzipSync, gunzipSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import {
  decodeWorkspaceBin,
  encodeWorkspaceBin,
  isEncryptedWorkspaceBin,
  sha256Hex,
  toHex,
  workspaceKeyFrom,
} from '@apex/workspace-bin'

const KEY_TEXT = 'a'.repeat(64)
const key = workspaceKeyFrom(KEY_TEXT)!

/** The Node/Java side of the container, written independently of the package under test. */
function nodeSeal(json: string, secret: Uint8Array) {
  const nonce = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', secret, nonce, { authTagLength: 16 })
  const sealed = Buffer.concat([cipher.update(gzipSync(Buffer.from(json, 'utf8'))), cipher.final(), cipher.getAuthTag()])
  return Buffer.concat([Buffer.from('APXW', 'ascii'), Buffer.from([1]), nonce, sealed])
}

function nodeOpen(blob: Uint8Array, secret: Uint8Array) {
  const body = Buffer.from(blob.subarray(17))
  const decipher = createDecipheriv('aes-256-gcm', secret, Buffer.from(blob.subarray(5, 17)), { authTagLength: 16 })
  decipher.setAuthTag(body.subarray(body.length - 16))
  return gunzipSync(Buffer.concat([decipher.update(body.subarray(0, body.length - 16)), decipher.final()])).toString('utf8')
}

describe('APXW container compatibility', () => {
  it('seals a container the Java/Node cipher opens', async () => {
    const json = JSON.stringify({ manifest: { id: 'compat' }, pad: 'x'.repeat(4096) })
    const sealed = await encodeWorkspaceBin(json, key)
    expect(isEncryptedWorkspaceBin(sealed)).toBe(true)
    expect(toHex(sealed.subarray(0, 5))).toBe('4150585701')
    expect(nodeOpen(sealed, key)).toBe(json)
  })

  it('opens a container the Java/Node cipher sealed', async () => {
    const json = JSON.stringify({ manifest: { id: 'java' }, n: 42 })
    expect(await decodeWorkspaceBin(nodeSeal(json, key), key)).toBe(json)
  })

  it('rejects a wrong key and a truncated body', async () => {
    const sealed = await encodeWorkspaceBin('{"a":1}', key)
    await expect(decodeWorkspaceBin(sealed, workspaceKeyFrom('b'.repeat(64))!)).rejects.toThrow()
    await expect(decodeWorkspaceBin(sealed.subarray(0, 20), key)).rejects.toThrow()
    expect(isEncryptedWorkspaceBin(new Uint8Array([1, 2, 3]))).toBe(false)
  })

  it('mirrors WorkspaceCipher.keyFrom and the sha256 helper', async () => {
    const { createHash } = await import('node:crypto')
    const hex = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'
    expect(toHex(workspaceKeyFrom(hex)!)).toBe(hex)
    expect(toHex(workspaceKeyFrom('short passphrase')!)).toBe(
      createHash('sha256').update('short passphrase', 'utf8').digest('hex'),
    )
    expect(sha256Hex('abc')).toBe(createHash('sha256').update('abc').digest('hex'))
  })
})
