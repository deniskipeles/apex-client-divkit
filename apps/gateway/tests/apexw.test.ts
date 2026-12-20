import { deflateRawSync, gunzipSync } from 'node:zlib'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { decodeWorkspaceBin, encodeWorkspaceBin, workspaceKeyFrom } from '@apex/workspace-bin'
import { isEncryptedWorkspaceBin, sealWorkspaceBin } from '../edge/src/apexw'
import { gzipText, readFirstEntry, wrapGzip } from '../edge/src/gzip'
import { APEXW_WASM } from '../edge/src/generated/apexw-wasm'
import { toHex } from '../edge/src/platform'
import { openWithWasm, wasmSealer } from './support/sealer'

const here = dirname(fileURLToPath(import.meta.url))
const key = workspaceKeyFrom('a'.repeat(64))!

describe('the committed wasm cipher', () => {
  it('is what the generated base64 module carries', () => {
    const wasm = readFileSync(join(here, '../edge/tools/apexw.wasm'))
    expect(Buffer.from(APEXW_WASM, 'base64').equals(wasm)).toBe(true)
  })

  it('seals containers the handset cipher opens', async () => {
    for (const size of [0, 1, 15, 16, 17, 4096, 200_000]) {
      const json = JSON.stringify({ manifest: { id: 'wasm' }, pad: 'x'.repeat(size) })
      const sealed = await sealWorkspaceBin(json, key, wasmSealer)
      expect(isEncryptedWorkspaceBin(sealed)).toBe(true)
      expect(toHex(sealed.subarray(0, 5))).toBe('4150585701')
      expect(await decodeWorkspaceBin(sealed, key)).toBe(json)
    }
  })

  it('opens containers the handset cipher sealed', async () => {
    const json = JSON.stringify({ manifest: { id: 'java' }, n: 42 })
    const sealed = await encodeWorkspaceBin(json, key)
    const plain = await openWithWasm(key, sealed.subarray(5, 17), sealed.subarray(17))
    expect(plain).not.toBeNull()
    expect(gunzipSync(Buffer.from(plain!)).toString('utf8')).toBe(json)
  })

  it('refuses a tampered tag and a wrong key', async () => {
    const sealed = await sealWorkspaceBin('{"a":1}', key, wasmSealer)
    const tampered = new Uint8Array(sealed)
    tampered[tampered.length - 1] ^= 0x01
    await expect(decodeWorkspaceBin(tampered, key)).rejects.toThrow()
    await expect(
      openWithWasm(workspaceKeyFrom('b'.repeat(64))!, sealed.subarray(5, 17), sealed.subarray(17)),
    ).resolves.toBeNull()
  })
})

describe('gzip for the sandbox', () => {
  it('produces a gzip member the platform decodes', async () => {
    const text = JSON.stringify({ hello: 'zip', n: 1 })
    const compressed = await gzipText(text)
    const stream = new Blob([compressed.buffer as ArrayBuffer]).stream().pipeThrough(new DecompressionStream('gzip'))
    expect(await new Response(stream).text()).toBe(text)
  })

  it('reuses the deflate stream of a zip entry', () => {
    const plain = new TextEncoder().encode('deflate me')
    const deflate = deflateRawSync(plain)
    const name = new TextEncoder().encode('payload.json')
    const header = Buffer.alloc(30)
    header.writeUInt32LE(0x04034b50, 0)
    header.writeUInt16LE(8, 8)
    header.writeUInt32LE(deflate.length, 18)
    header.writeUInt32LE(plain.length, 22)
    header.writeUInt16LE(name.length, 26)
    const zip = new Uint8Array(Buffer.concat([header, name, deflate]))

    const entry = readFirstEntry(zip)
    expect(entry.method).toBe(8)
    expect(gunzipSync(Buffer.from(wrapGzip(entry.data, plain)))).toEqual(Buffer.from(plain))
  })
})
