/**
 * The APXW cipher, instantiated from the wasm module in `edge/tools/apexw.c`.
 *
 * The sandbox's `WebAssembly.instantiate` takes the module as base64 (or a `data:` URL), and its
 * memory is a plain `ArrayBuffer` the script writes into. The module declares 16 MiB, so the
 * caller's payload lives at 8 MiB and the 5 MB document limit fits with room to spare.
 */
import { toBase64, fromBase64, type Bytes } from './platform'
import type { Sealer } from './apexw'

const ARENA = 8 * 1024 * 1024
const KEY_OFF = 0
const NONCE_OFF = 32
const DATA_OFF = 44
const TAG_BYTES = 16

interface CipherExports {
  memory: { buffer: ArrayBuffer }
  seal(ptr: number, length: number): number
  open(ptr: number, length: number): number
}

export interface Cipher {
  seal(key: Bytes, nonce: Bytes, plaintext: Bytes): Promise<Bytes>
  open(key: Bytes, nonce: Bytes, sealed: Bytes): Promise<Bytes | null>
}

/** The sandbox's instantiate accepts base64; Node's wants bytes, so both are tried. */
async function instantiate(wasm: string): Promise<CipherExports> {
  let result: unknown
  try {
    result = await WebAssembly.instantiate(wasm, {})
  } catch {
    result = await WebAssembly.instantiate(fromBase64(wasm), {})
  }
  const instance = (result as { instance?: { exports: unknown } }).instance ?? (result as { exports: unknown })
  const exports = (instance as { exports?: unknown }).exports ?? instance
  return exports as CipherExports
}

export function createCipher(exports: CipherExports): Cipher {
  const view = (length: number) => {
    const needed = ARENA + DATA_OFF + length + TAG_BYTES
    if (exports.memory.buffer.byteLength < needed) {
      const grow = (exports.memory as unknown as { grow?: (pages: number) => number }).grow
      if (!grow) throw new Error('the workspace cipher cannot grow its memory')
      grow.call(exports.memory, Math.ceil((needed - exports.memory.buffer.byteLength) / 65536))
    }
    return new Uint8Array(exports.memory.buffer)
  }

  return {
    async seal(key, nonce, plaintext) {
      if (key.length !== 32) throw new Error('the workspace key must be 32 bytes')
      if (nonce.length !== 12) throw new Error('the nonce must be 12 bytes')
      const memory = view(plaintext.length)
      memory.set(key, ARENA + KEY_OFF)
      memory.set(nonce, ARENA + NONCE_OFF)
      memory.set(plaintext, ARENA + DATA_OFF)
      const code = exports.seal(ARENA, plaintext.length)
      if (code !== 0) throw new Error(`workspace seal failed (${code})`)
      const out = new Uint8Array(exports.memory.buffer)
      return out.slice(ARENA + DATA_OFF, ARENA + DATA_OFF + plaintext.length + TAG_BYTES)
    },
    async open(key, nonce, sealed) {
      if (sealed.length < TAG_BYTES) return null
      const body = sealed.length - TAG_BYTES
      const memory = view(sealed.length)
      memory.set(key, ARENA + KEY_OFF)
      memory.set(nonce, ARENA + NONCE_OFF)
      memory.set(sealed, ARENA + DATA_OFF)
      const code = exports.open(ARENA, body)
      if (code !== 0) return null
      const out = new Uint8Array(exports.memory.buffer)
      return out.slice(ARENA + DATA_OFF, ARENA + DATA_OFF + body)
    },
  }
}

let cached: Cipher | undefined

/** One instance per invocation: the runtime is discarded when the handler returns. */
export async function cipherFrom(wasmBase64: string): Promise<Cipher> {
  cached ??= createCipher(await instantiate(wasmBase64))
  return cached
}

export async function sealerFrom(wasmBase64: string): Promise<Sealer> {
  const cipher = await cipherFrom(wasmBase64)
  return (key, nonce, plaintext) => cipher.seal(key, nonce, plaintext)
}

export { toBase64, fromBase64 }
