/**
 * The prod workspace container, byte-compatible with `engine/workspace/WorkspaceCipher.kt`:
 *
 *   "APXW" | version (1) | nonce (12) | AES-256-GCM(gzip(bundle JSON))
 *
 * Java's `Cipher` emits ciphertext||tag, which is exactly what WebCrypto returns, so a bundle
 * sealed here decrypts on the device and vice versa.
 *
 * The module is isomorphic — WebCrypto, CompressionStream and a local SHA-256 — so the Node
 * authoring server and the Cloudflare Pages worker seal with the same code.
 */
export const MAGIC = 'APXW'
export const VERSION = 1
const NONCE_BYTES = 12
const TAG_BYTES = 16

const encoder = new TextEncoder()
const decoder = new TextDecoder()

export type Bytes = Uint8Array<ArrayBuffer>

export function toBytes(input: ArrayBuffer | ArrayBufferView): Bytes {
  if (input instanceof Uint8Array) return input as Bytes
  if (ArrayBuffer.isView(input)) {
    return new Uint8Array(input.buffer as ArrayBuffer, input.byteOffset, input.byteLength)
  }
  return new Uint8Array(input)
}

export function toHex(input: ArrayBuffer | ArrayBufferView): string {
  const bytes = toBytes(input)
  let hex = ''
  for (const byte of bytes) hex += byte.toString(16).padStart(2, '0')
  return hex
}

function fromHex(text: string): Bytes {
  const bytes = new Uint8Array(text.length / 2)
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = Number.parseInt(text.slice(index * 2, index * 2 + 2), 16)
  }
  return bytes
}

function fromBase64(text: string): Bytes {
  const binary = atob(text)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
  return bytes
}

// --- SHA-256 (sync, no node:crypto — a passphrase key is hashed in every runtime) --------------

const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
])

const rotr = (value: number, bits: number) => (value >>> bits) | (value << (32 - bits))

export function sha256Bytes(input: ArrayBuffer | ArrayBufferView): Bytes {
  const message = toBytes(input)
  const bitLength = message.length * 8
  const padded = new Uint8Array(Math.ceil((message.length + 9) / 64) * 64)
  padded.set(message)
  padded[message.length] = 0x80
  const view = new DataView(padded.buffer)
  view.setUint32(padded.length - 8, Math.floor(bitLength / 0x100000000))
  view.setUint32(padded.length - 4, bitLength >>> 0)

  const hash = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ])
  const w = new Uint32Array(64)

  for (let offset = 0; offset < padded.length; offset += 64) {
    for (let index = 0; index < 16; index += 1) w[index] = view.getUint32(offset + index * 4)
    for (let index = 16; index < 64; index += 1) {
      const s0 = rotr(w[index - 15], 7) ^ rotr(w[index - 15], 18) ^ (w[index - 15] >>> 3)
      const s1 = rotr(w[index - 2], 17) ^ rotr(w[index - 2], 19) ^ (w[index - 2] >>> 10)
      w[index] = (w[index - 16] + s0 + w[index - 7] + s1) >>> 0
    }

    let [a, b, c, d, e, f, g, h] = hash
    for (let index = 0; index < 64; index += 1) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)
      const ch = (e & f) ^ (~e & g)
      const temp1 = (h + S1 + ch + K[index] + w[index]) >>> 0
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)
      const maj = (a & b) ^ (a & c) ^ (b & c)
      const temp2 = (S0 + maj) >>> 0
      h = g
      g = f
      f = e
      e = (d + temp1) >>> 0
      d = c
      c = b
      b = a
      a = (temp1 + temp2) >>> 0
    }

    hash[0] += a
    hash[1] += b
    hash[2] += c
    hash[3] += d
    hash[4] += e
    hash[5] += f
    hash[6] += g
    hash[7] += h
  }

  const digest = new Uint8Array(32)
  const out = new DataView(digest.buffer)
  hash.forEach((word, index) => out.setUint32(index * 4, word >>> 0))
  return digest
}

export function sha256Hex(input: ArrayBuffer | ArrayBufferView | string): string {
  return toHex(sha256Bytes(typeof input === 'string' ? encoder.encode(input) : input))
}

/** Mirrors `WorkspaceCipher.keyFrom`: 64 hex chars, base64 of 32 bytes, else a SHA-256 passphrase. */
export function workspaceKeyFrom(text: string | null | undefined): Bytes | null {
  const trimmed = (text ?? '').trim()
  if (!trimmed) return null
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) return fromHex(trimmed)
  if (/^[A-Za-z0-9+/]{43}=$/.test(trimmed)) return fromBase64(trimmed)
  return sha256Bytes(encoder.encode(trimmed))
}

export function isEncryptedWorkspaceBin(blob: ArrayBuffer | ArrayBufferView): boolean {
  const bytes = toBytes(blob)
  return (
    bytes.length > 5 + NONCE_BYTES + TAG_BYTES &&
    bytes[0] === 0x41 && // A
    bytes[1] === 0x50 && // P
    bytes[2] === 0x58 && // X
    bytes[3] === 0x57 && // W
    bytes[4] === VERSION
  )
}

async function gzip(bytes: Bytes): Promise<Bytes> {
  const stream = new Blob([bytes.buffer as ArrayBuffer]).stream().pipeThrough(new CompressionStream('gzip'))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

async function gunzip(bytes: Bytes): Promise<Bytes> {
  const stream = new Blob([bytes.buffer as ArrayBuffer]).stream().pipeThrough(new DecompressionStream('gzip'))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

function aesKey(key: Bytes): Promise<CryptoKey> {
  if (key.length !== 32) throw new Error(`workspace key must be 32 bytes, was ${key.length}`)
  return crypto.subtle.importKey('raw', key as unknown as BufferSource, { name: 'AES-GCM' }, false, [
    'encrypt',
    'decrypt',
  ])
}

export async function encodeWorkspaceBin(json: string, key: Bytes): Promise<Bytes> {
  const nonce = crypto.getRandomValues(new Uint8Array(NONCE_BYTES))
  const sealed = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: nonce, tagLength: TAG_BYTES * 8 },
      await aesKey(key),
      await gzip(encoder.encode(json) as Bytes),
    ),
  )
  const out = new Uint8Array(5 + NONCE_BYTES + sealed.length)
  out.set(encoder.encode(MAGIC), 0)
  out[4] = VERSION
  out.set(nonce, 5)
  out.set(sealed, 5 + NONCE_BYTES)
  return out
}

export async function decodeWorkspaceBin(blob: ArrayBuffer | ArrayBufferView, key: Bytes): Promise<string> {
  const bytes = toBytes(blob)
  if (!isEncryptedWorkspaceBin(bytes)) throw new Error('not an encrypted workspace bundle')
  const nonce = bytes.subarray(5, 5 + NONCE_BYTES)
  const body = bytes.subarray(5 + NONCE_BYTES)
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: nonce, tagLength: TAG_BYTES * 8 },
    await aesKey(key),
    body,
  )
  return decoder.decode(await gunzip(new Uint8Array(plain)))
}
