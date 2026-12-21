/**
 * The prod workspace container, byte-compatible with `engine/workspace/WorkspaceCipher.kt`:
 *
 *   "APXW" | version (1) | nonce (12) | AES-256-GCM(gzip(bundle JSON))
 *
 * The sandbox has no AES (QuickJS exposes SHA-2/HMAC only), so the cipher is the wasm module
 * in `edge/tools/apexw.c`. `sealer` is injected so tests can seal with Node's crypto and
 * compare containers byte for byte.
 */
import { gzipText } from './gzip'
import { randomHex, fromHex, type Bytes } from './platform'

export const MAGIC = 'APXW'
export const VERSION = 1
const NONCE_BYTES = 12

export type Sealer = (key: Bytes, nonce: Bytes, plaintext: Bytes) => Promise<Bytes>

export function isEncryptedWorkspaceBin(input: Bytes): boolean {
  return (
    input.length > MAGIC.length + 1 + NONCE_BYTES + 16 &&
    input[0] === 0x41 &&
    input[1] === 0x50 &&
    input[2] === 0x58 &&
    input[3] === 0x57
  )
}

/** Seals a bundle document into the container the handset decrypts. */
export async function sealWorkspaceBin(
  json: string,
  key: Bytes,
  sealer: Sealer,
  nonce: Bytes = fromHex(randomHex(NONCE_BYTES)),
): Promise<Bytes> {
  if (key.length !== 32) throw new Error('the workspace key must be 32 bytes')
  const payload = await gzipText(json)
  const sealed = await sealer(key, nonce, payload)
  const out = new Uint8Array(4 + 1 + NONCE_BYTES + sealed.length)
  out.set([0x41, 0x50, 0x58, 0x57, VERSION], 0)
  out.set(nonce, 5)
  out.set(sealed, 5 + NONCE_BYTES)
  return out
}
