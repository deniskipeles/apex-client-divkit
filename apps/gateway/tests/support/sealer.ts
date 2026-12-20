import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Sealer } from '../../edge/src/apexw'
import type { Bytes } from '../../edge/src/platform'

const here = dirname(fileURLToPath(import.meta.url))
const wasmPath = join(here, '../../edge/tools/apexw.wasm')

/**
 * The committed wasm cipher, driven from Node.
 *
 * Tests seal with the module the sandbox runs, so the artifact is covered by the suite and the
 * containers it produces are checked against `@apex/workspace-bin`'s decoder.
 */
const ARENA = 8 * 1024 * 1024

interface Exports {
  memory: { buffer: ArrayBuffer }
  seal(ptr: number, length: number): number
  open(ptr: number, length: number): number
}

let exportsPromise: Promise<Exports> | undefined

async function exports(): Promise<Exports> {
  exportsPromise ??= (async () => {
    const { instance } = await WebAssembly.instantiate(readFileSync(wasmPath), {})
    return instance.exports as unknown as Exports
  })()
  return exportsPromise
}

export const wasmSealer: Sealer = async (key: Bytes, nonce: Bytes, plaintext: Bytes) => {
  const cipher = await exports()
  const memory = new Uint8Array(cipher.memory.buffer)
  memory.set(key, ARENA)
  memory.set(nonce, ARENA + 32)
  memory.set(plaintext, ARENA + 44)
  const code = cipher.seal(ARENA, plaintext.length)
  if (code !== 0) throw new Error(`seal failed (${code})`)
  const out = new Uint8Array(cipher.memory.buffer)
  return out.slice(ARENA + 44, ARENA + 44 + plaintext.length + 16)
}

export async function openWithWasm(key: Bytes, nonce: Bytes, sealed: Bytes): Promise<Bytes | null> {
  const cipher = await exports()
  const body = sealed.length - 16
  const memory = new Uint8Array(cipher.memory.buffer)
  memory.set(key, ARENA)
  memory.set(nonce, ARENA + 32)
  memory.set(sealed, ARENA + 44)
  if (cipher.open(ARENA, body) !== 0) return null
  const out = new Uint8Array(cipher.memory.buffer)
  return out.slice(ARENA + 44, ARENA + 44 + body)
}
