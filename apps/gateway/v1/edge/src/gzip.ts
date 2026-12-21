/**
 * gzip for the sandbox.
 *
 * `node:zlib` is blocked and there is no `CompressionStream`, but `$zip` writes a real zip
 * whose single entry is raw deflate. A gzip member is a header, that same deflate stream, a
 * CRC32 and the input length — so the container the handsets expect comes back byte-for-byte
 * without recompressing anything.
 */
import { encoder, toBase64, fromBase64, type Bytes } from './platform'

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let index = 0; index < 256; index += 1) {
    let value = index
    for (let bit = 0; bit < 8; bit += 1) {
      value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1
    }
    table[index] = value >>> 0
  }
  return table
})()

export function crc32(bytes: Bytes): number {
  let crc = 0xffffffff
  for (let index = 0; index < bytes.length; index += 1) {
    crc = CRC_TABLE[(crc ^ bytes[index]) & 0xff] ^ (crc >>> 8)
  }
  return (crc ^ 0xffffffff) >>> 0
}

interface ZipEntry {
  method: number
  data: Bytes
}

/** Reads the first local file header of a zip produced by `$zip.create`. */
export function readFirstEntry(zip: Bytes): ZipEntry {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength)
  if (view.getUint32(0, true) !== 0x04034b50) throw new Error('not a zip archive')
  const method = view.getUint16(8, true)
  const compressedSize = view.getUint32(18, true)
  const nameLength = view.getUint16(26, true)
  const extraLength = view.getUint16(28, true)
  const start = 30 + nameLength + extraLength
  return { method, data: zip.subarray(start, start + compressedSize) }
}

/** A valid deflate stream that stores its input verbatim, for when `$zip` does not compress. */
function storedBlocks(bytes: Bytes): Bytes {
  const blocks: Bytes[] = []
  let offset = 0
  while (offset < bytes.length || bytes.length === 0) {
    const size = Math.min(0xffff, bytes.length - offset)
    const last = offset + size >= bytes.length
    const header = new Uint8Array(5)
    header[0] = last ? 1 : 0
    header[1] = size & 0xff
    header[2] = (size >>> 8) & 0xff
    header[3] = ~size & 0xff
    header[4] = (~size >>> 8) & 0xff
    blocks.push(header, bytes.subarray(offset, offset + size))
    offset += size
    if (bytes.length === 0) break
  }
  return concat(blocks)
}

function concat(parts: Bytes[]): Bytes {
  const total = parts.reduce((sum, part) => sum + part.length, 0)
  const out = new Uint8Array(total)
  let offset = 0
  for (const part of parts) {
    out.set(part, offset)
    offset += part.length
  }
  return out
}

function wrapGzip(deflate: Bytes, plain: Bytes): Bytes {
  const out = new Uint8Array(10 + deflate.length + 8)
  out.set([0x1f, 0x8b, 0x08, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0xff], 0)
  out.set(deflate, 10)
  const view = new DataView(out.buffer)
  view.setUint32(10 + deflate.length, crc32(plain), true)
  view.setUint32(10 + deflate.length + 4, plain.length >>> 0, true)
  return out
}

/** gzip of a UTF-8 string, using `$zip`'s deflate when it compressed the entry. */
export async function gzipText(text: string): Promise<Bytes> {
  const plain = encoder.encode(text)
  let deflate: Bytes
  try {
    const archive = await $zip.create({ 'payload.json': text }, `gzip-${plain.length}.zip`)
    const entry = readFirstEntry(fromBase64(archive))
    deflate = entry.method === 8 ? entry.data : storedBlocks(plain)
  } catch {
    deflate = storedBlocks(plain)
  }
  return wrapGzip(deflate, plain)
}

/** Exposed for tests that need the exact bytes without a sandbox. */
export { wrapGzip, storedBlocks, toBase64 }
