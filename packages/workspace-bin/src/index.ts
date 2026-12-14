import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import { gzipSync, gunzipSync } from 'node:zlib'

/**
 * The prod workspace container, byte-compatible with `engine/workspace/WorkspaceCipher.kt`:
 *
 *   "APXW" | version (1) | nonce (12) | AES-256-GCM(gzip(bundle JSON))
 *
 * Java's `Cipher` emits ciphertext||tag, which is what `getAuthTag()` appends, so a bundle
 * sealed here decrypts on the device and vice versa.
 */
export const MAGIC = 'APXW'
export const VERSION = 1
const NONCE_BYTES = 12
const TAG_BYTES = 16

/** Mirrors `WorkspaceCipher.keyFrom`: 64 hex chars, base64 of 32 bytes, else a SHA-256 passphrase. */
export function workspaceKeyFrom(text: string | null | undefined): Buffer | null {
  const trimmed = (text ?? '').trim()
  if (!trimmed) return null
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) return Buffer.from(trimmed, 'hex')
  if (/^[A-Za-z0-9+/]{43}=$/.test(trimmed)) return Buffer.from(trimmed, 'base64')
  return createHash('sha256').update(trimmed, 'utf8').digest()
}

export function isEncryptedWorkspaceBin(blob: Buffer): boolean {
  return blob.length > 5 && blob.subarray(0, 4).toString('ascii') === MAGIC && blob[4] === VERSION
}

export function encodeWorkspaceBin(json: string, key: Buffer): Buffer {
  if (key.length !== 32) throw new Error(`workspace key must be 32 bytes, was ${key.length}`)
  const nonce = randomBytes(NONCE_BYTES)
  const cipher = createCipheriv('aes-256-gcm', key, nonce, { authTagLength: TAG_BYTES })
  const sealed = Buffer.concat([
    cipher.update(gzipSync(Buffer.from(json, 'utf8'))),
    cipher.final(),
    cipher.getAuthTag(),
  ])
  return Buffer.concat([Buffer.from(MAGIC, 'ascii'), Buffer.from([VERSION]), nonce, sealed])
}

export function decodeWorkspaceBin(blob: Buffer, key: Buffer): string {
  if (!isEncryptedWorkspaceBin(blob)) throw new Error('not an encrypted workspace bundle')
  const nonce = blob.subarray(5, 5 + NONCE_BYTES)
  const body = blob.subarray(5 + NONCE_BYTES)
  const tag = body.subarray(body.length - TAG_BYTES)
  const cipher = createDecipheriv('aes-256-gcm', key, nonce, { authTagLength: TAG_BYTES })
  cipher.setAuthTag(tag)
  const plain = Buffer.concat([cipher.update(body.subarray(0, body.length - TAG_BYTES)), cipher.final()])
  return gunzipSync(plain).toString('utf8')
}
