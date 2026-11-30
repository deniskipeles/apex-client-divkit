/**
 * `tools://crypto` — stateless Web Crypto primitives.
 *
 * Mirrors `engine/tools/crypto/CryptoEngine.kt` operation for operation so the dev-server and the
 * handset produce the same results from the same card. Everything is a pure function of the
 * payload: no key, session or counter is kept here, which is what lets a workspace own its own
 * protocol state in a collection instead of inheriting one from the engine.
 *
 * X25519 is the single primitive WebCrypto does not expose, so it is implemented inline (RFC 7748).
 */

export type CryptoOutcome =
  | { status: 'ok'; data: Record<string, unknown> }
  | { status: 'failed'; message: string; data: Record<string, unknown> }

const MAX_BYTES = 1_048_576

/** Web Crypto's `BufferSource` requires ArrayBuffer-backed views; keep every helper on that shape. */
type Bytes = Uint8Array<ArrayBuffer>

// --- encodings -------------------------------------------------------------

const utf8 = (text: string): Bytes => new TextEncoder().encode(text)

function decode(text: string, encoding: string): Bytes {
  switch (encoding.toLowerCase()) {
    case '':
    case 'utf8':
    case 'utf-8':
    case 'raw':
    case 'text':
      return utf8(text)
    case 'base64':
    case 'b64':
      return base64Decode(text)
    case 'base64url':
    case 'b64url':
      return base64Decode(text.replace(/-/g, '+').replace(/_/g, '/'))
    case 'hex':
      return hexDecode(text)
    default:
      throw new Error(`unknown encoding '${encoding}' (use utf8, base64, base64url or hex)`)
  }
}

function encode(bytes: Bytes, encoding: string): string {
  switch (encoding.toLowerCase()) {
    case '':
    case 'base64':
    case 'b64':
      return base64Encode(bytes)
    case 'base64url':
    case 'b64url':
      return base64Encode(bytes).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_')
    case 'hex':
      return hexEncode(bytes)
    case 'utf8':
    case 'utf-8':
    case 'raw':
    case 'text':
      return new TextDecoder().decode(bytes)
    default:
      throw new Error(`unknown encoding '${encoding}' (use utf8, base64, base64url or hex)`)
  }
}

function base64Encode(bytes: Bytes): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

function base64Decode(text: string): Bytes {
  const clean = text.replace(/[\s\r\n\t]/g, '')
  const binary = atob(clean)
  const out = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i)
  return out
}

function hexEncode(bytes: Bytes): string {
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')
}

function hexDecode(text: string): Bytes {
  const clean = text.trim().replace(/^0x/, '')
  if (clean.length % 2 !== 0) throw new Error('invalid hex length')
  const out = new Uint8Array(clean.length / 2)
  for (let i = 0; i < out.length; i += 1) {
    const byte = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16)
    if (Number.isNaN(byte)) throw new Error('invalid hex character')
    out[i] = byte
  }
  return out
}

// --- argument helpers ------------------------------------------------------

type Payload = Record<string, unknown>

function arg(payload: Payload, ...keys: string[]): string | null {
  for (const key of keys) {
    const value = payload[key]
    if (typeof value === 'string' && value.length > 0) return value
    if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  }
  return null
}

function intArg(payload: Payload, fallback: number, ...keys: string[]): number {
  const raw = arg(payload, ...keys)
  const parsed = raw === null ? Number.NaN : Number(raw)
  return Number.isFinite(parsed) ? Math.trunc(parsed) : fallback
}

function hashName(raw: string): string {
  switch (raw.toLowerCase().replace(/_/g, '-')) {
    case 'sha-1':
    case 'sha1':
      return 'SHA-1'
    case 'sha-256':
    case 'sha256':
    case 'sha-2':
    case 'sha2':
      return 'SHA-256'
    case 'sha-384':
    case 'sha384':
      return 'SHA-384'
    case 'sha-512':
    case 'sha512':
      return 'SHA-512'
    default:
      throw new Error(`unsupported hash '${raw}' (use SHA-1, SHA-256, SHA-384 or SHA-512)`)
  }
}

const subtle = (): SubtleCrypto => {
  const api = globalThis.crypto?.subtle
  if (!api) throw new Error('Web Crypto is unavailable in this runtime')
  return api
}

// --- X25519 (RFC 7748) -----------------------------------------------------

const P = 2n ** 255n - 19n
const A24 = 121665n

function mod(value: bigint): bigint {
  const reduced = value % P
  return reduced >= 0n ? reduced : reduced + P
}

function modPow(base: bigint, exponent: bigint): bigint {
  let result = 1n
  let b = mod(base)
  let e = exponent
  while (e > 0n) {
    if (e & 1n) result = (result * b) % P
    b = (b * b) % P
    e >>= 1n
  }
  return result
}

function fromLittleEndian(bytes: Bytes): bigint {
  let value = 0n
  for (let i = bytes.length - 1; i >= 0; i -= 1) value = (value << 8n) | BigInt(bytes[i])
  return value
}

function toLittleEndian(value: bigint, length = 32): Bytes {
  const out = new Uint8Array(length)
  let v = value
  for (let i = 0; i < length; i += 1) {
    out[i] = Number(v & 0xffn)
    v >>= 8n
  }
  return out
}

export function x25519(scalar: Bytes, u: Bytes): Bytes {
  if (scalar.length !== 32 || u.length !== 32) throw new Error('X25519 keys must be 32 bytes')
  const k: Bytes = new Uint8Array(scalar)
  k[0] &= 248
  k[31] &= 127
  k[31] |= 64
  const scalarInt = fromLittleEndian(k)
  const uBytes: Bytes = new Uint8Array(u)
  uBytes[31] &= 127
  const x1 = fromLittleEndian(uBytes)

  let x2 = 1n
  let z2 = 0n
  let x3 = x1
  let z3 = 1n
  let swap = 0n

  for (let t = 254n; t >= 0n; t -= 1n) {
    const bit = (scalarInt >> t) & 1n
    if (bit !== swap) {
      ;[x2, x3] = [x3, x2]
      ;[z2, z3] = [z3, z2]
      swap = bit
    }
    const a = mod(x2 + z2)
    const aa = (a * a) % P
    const b = mod(x2 - z2)
    const bb = (b * b) % P
    const e = mod(aa - bb)
    const c = mod(x3 + z3)
    const d = mod(x3 - z3)
    const da = (d * a) % P
    const cb = (c * b) % P
    x3 = (mod(da + cb) ** 2n) % P
    z3 = (x1 * mod(da - cb) ** 2n) % P
    x2 = (aa * bb) % P
    z2 = (e * mod(aa + A24 * e)) % P
  }

  if (swap) {
    ;[x2, x3] = [x3, x2]
    ;[z2, z3] = [z3, z2]
  }
  return toLittleEndian(mod(x2 * modPow(z2, P - 2n)))
}

export function x25519PublicKey(privateKey: Bytes): Bytes {
  const base: Bytes = new Uint8Array(32)
  base[0] = 9
  return x25519(privateKey, base)
}

// --- operations ------------------------------------------------------------

export async function crypto(operation: string, payload: Payload): Promise<CryptoOutcome> {
  const op = (operation || arg(payload, 'op') || 'digest').split('.').pop()!.toLowerCase()
  try {
    return await run(op, payload)
  } catch (error) {
    return {
      status: 'failed',
      message: error instanceof Error ? error.message : String(error),
      data: { status: 'FAILED' },
    }
  }
}

async function run(op: string, payload: Payload): Promise<CryptoOutcome> {
  switch (op) {
    case 'digest':
    case 'hash': {
      const alg = hashName(arg(payload, 'alg', 'hash', 'algorithm') ?? 'SHA-256')
      const data = decode(arg(payload, 'data', 'input', 'text') ?? '', arg(payload, 'encoding', 'input_encoding') ?? 'utf8')
      const out = new Uint8Array(await subtle().digest(alg, data))
      return ok({
        status: 'OK',
        alg,
        hash: encode(out, arg(payload, 'output_encoding') ?? 'hex'),
        bytes: out.length,
      })
    }
    case 'hmac': {
      const hash = hashName(arg(payload, 'hash', 'alg', 'algorithm') ?? 'SHA-256')
      const key = decode(arg(payload, 'key', 'secret') ?? '', arg(payload, 'key_encoding') ?? 'base64')
      const data = decode(arg(payload, 'data', 'input', 'text') ?? '', arg(payload, 'encoding', 'input_encoding') ?? 'utf8')
      const mac = await hmacBytes(hash, key, data)
      return ok({
        status: 'OK',
        alg: `HMAC-${hash}`,
        mac: encode(mac, arg(payload, 'output_encoding') ?? 'hex'),
        bytes: mac.length,
      })
    }
    case 'hkdf': {
      const hash = hashName(arg(payload, 'hash', 'alg', 'algorithm') ?? 'SHA-256')
      const encoding = arg(payload, 'encoding', 'input_encoding') ?? 'utf8'
      const ikm = decode(arg(payload, 'ikm', 'key', 'secret') ?? '', arg(payload, 'key_encoding') ?? encoding)
      const salt = decode(arg(payload, 'salt') ?? '', arg(payload, 'salt_encoding') ?? encoding)
      const info = decode(arg(payload, 'info') ?? '', arg(payload, 'info_encoding') ?? encoding)
      const length = Math.min(Math.max(intArg(payload, 32, 'length', 'bytes'), 1), MAX_BYTES)
      const base = await subtle().importKey('raw', ikm, 'HKDF', false, ['deriveBits'])
      const bits = await subtle().deriveBits(
        { name: 'HKDF', hash, salt: salt.length ? salt : new Uint8Array(0), info },
        base,
        length * 8,
      )
      return ok({
        status: 'OK',
        alg: `HKDF-${hash}`,
        key: encode(new Uint8Array(bits), arg(payload, 'output_encoding') ?? 'hex'),
        length,
      })
    }
    case 'pbkdf2': {
      const hash = hashName(arg(payload, 'hash', 'alg', 'algorithm') ?? 'SHA-256')
      const encoding = arg(payload, 'encoding', 'input_encoding') ?? 'utf8'
      const password = decode(arg(payload, 'password', 'data', 'key') ?? '', arg(payload, 'key_encoding') ?? encoding)
      const salt = decode(arg(payload, 'salt') ?? '', arg(payload, 'salt_encoding') ?? encoding)
      const iterations = Math.min(Math.max(intArg(payload, 100_000, 'iterations'), 1), 10_000_000)
      const length = Math.min(Math.max(intArg(payload, 32, 'length', 'bytes'), 1), MAX_BYTES)
      const base = await subtle().importKey('raw', password, 'PBKDF2', false, ['deriveBits'])
      const bits = await subtle().deriveBits({ name: 'PBKDF2', hash, salt, iterations }, base, length * 8)
      return ok({
        status: 'OK',
        alg: `PBKDF2-${hash}`,
        key: encode(new Uint8Array(bits), arg(payload, 'output_encoding') ?? 'hex'),
        length,
        iterations,
      })
    }
    case 'encrypt':
    case 'decrypt':
      return cipher(op === 'encrypt', payload)
    case 'sign':
    case 'verify':
      return signature(op === 'sign', payload)
    case 'derive_bits':
    case 'derive':
    case 'derivebits':
      return deriveBits(payload)
    case 'generate_key':
    case 'generate-key':
    case 'generatekey':
      return generateKey(payload)
    case 'random':
    case 'get_random_values': {
      const length = Math.min(Math.max(intArg(payload, 32, 'length', 'bytes'), 1), MAX_BYTES)
      const bytes = randomBytes(length)
      return ok({
        status: 'OK',
        bytes: encode(bytes, arg(payload, 'output_encoding') ?? 'base64'),
        hex: hexEncode(bytes),
        length,
      })
    }
    case 'random_uuid':
    case 'uuid':
      return ok({ status: 'OK', uuid: globalThis.crypto.randomUUID() })
    default:
      throw new Error(
        `unsupported crypto operation '${op}' (digest, hmac, hkdf, pbkdf2, encrypt, decrypt, sign, ` +
          'verify, derive_bits, generate_key, random, random_uuid)',
      )
  }
}

function ok(data: Record<string, unknown>): CryptoOutcome {
  return { status: 'ok', data }
}

function randomBytes(length: number): Bytes {
  const bytes = new Uint8Array(length)
  globalThis.crypto.getRandomValues(bytes)
  return bytes
}

async function hmacBytes(hash: string, key: Bytes, data: Bytes): Promise<Bytes> {
  const imported = await subtle().importKey('raw', key, { name: 'HMAC', hash }, false, ['sign'])
  return new Uint8Array(await subtle().sign('HMAC', imported, data))
}

async function cipher(encrypting: boolean, payload: Payload): Promise<CryptoOutcome> {
  const rawAlg = (arg(payload, 'alg', 'algorithm') ?? 'AES-GCM').toUpperCase().replace(/_/g, '-')
  const key = decode(arg(payload, 'key', 'secret') ?? '', arg(payload, 'key_encoding') ?? 'base64')

  if (rawAlg === 'RSA-OAEP') {
    const algorithm = { name: 'RSA-OAEP', hash: 'SHA-256' } as const
    if (encrypting) {
      const publicKey = await subtle().importKey('spki', key, algorithm, false, ['encrypt'])
      const data = decode(arg(payload, 'data', 'input', 'text') ?? '', arg(payload, 'encoding') ?? 'utf8')
      const out = new Uint8Array(await subtle().encrypt(algorithm, publicKey, data))
      return ok({
        status: 'OK',
        alg: 'RSA-OAEP',
        ciphertext: encode(out, arg(payload, 'output_encoding') ?? 'base64'),
        bytes: out.length,
      })
    }
    const privateKey = await subtle().importKey('pkcs8', key, algorithm, false, ['decrypt'])
    const data = decode(arg(payload, 'data', 'ciphertext', 'input') ?? '', arg(payload, 'encoding') ?? 'base64')
    const out = new Uint8Array(await subtle().decrypt(algorithm, privateKey, data))
    return ok({
      status: 'OK',
      alg: 'RSA-OAEP',
      plaintext: encode(out, arg(payload, 'output_encoding') ?? 'utf8'),
      bytes: out.length,
    })
  }

  const alg = rawAlg === 'AES-CBC' ? 'AES-CBC' : rawAlg === 'AES-CTR' ? 'AES-CTR' : 'AES-GCM'
  if (![16, 24, 32].includes(key.length)) {
    throw new Error(`AES key must be 16, 24 or 32 bytes (got ${key.length})`)
  }
  const ivEncoding = arg(payload, 'iv_encoding') ?? 'base64'
  const declaredIv = arg(payload, 'iv', 'nonce')
  const aadText = arg(payload, 'aad', 'additional_data')
  const aad = aadText ? decode(aadText, arg(payload, 'aad_encoding') ?? 'utf8') : undefined
  const tagLength = Math.min(Math.max(intArg(payload, 128, 'tag_length', 'tag_bits'), 96), 128)
  const data = decode(
    arg(payload, 'data', encrypting ? 'plaintext' : 'ciphertext', 'input') ?? '',
    arg(payload, 'encoding') ?? (encrypting ? 'utf8' : 'base64'),
  )

  const algorithm =
    alg === 'AES-GCM'
      ? { name: 'AES-GCM', iv: new Uint8Array(0), additionalData: aad, tagLength }
      : alg === 'AES-CBC'
        ? { name: 'AES-CBC', iv: new Uint8Array(0) }
        : { name: 'AES-CTR', counter: new Uint8Array(0), length: 64 }

  if (encrypting) {
    const iv = declaredIv ? decode(declaredIv, ivEncoding) : randomBytes(alg === 'AES-GCM' ? 12 : 16)
    if (alg === 'AES-GCM') algorithm.iv = iv
    else if (alg === 'AES-CBC') algorithm.iv = iv
    else algorithm.counter = iv
    const cryptoKey = await subtle().importKey('raw', key, alg, false, ['encrypt'])
    const out = new Uint8Array(await subtle().encrypt(algorithm as Algorithm, cryptoKey, data))
    return ok({
      status: 'OK',
      alg,
      ciphertext: encode(out, arg(payload, 'output_encoding') ?? 'base64'),
      iv: encode(iv, arg(payload, 'iv_output_encoding') ?? 'base64'),
      bytes: out.length,
    })
  }

  if (!declaredIv) throw new Error('decrypt needs the iv the ciphertext was produced with')
  const iv = decode(declaredIv, ivEncoding)
  if (alg === 'AES-GCM') algorithm.iv = iv
  else if (alg === 'AES-CBC') algorithm.iv = iv
  else algorithm.counter = iv
  const cryptoKey = await subtle().importKey('raw', key, alg, false, ['decrypt'])
  const out = new Uint8Array(await subtle().decrypt(algorithm as Algorithm, cryptoKey, data))
  return ok({
    status: 'OK',
    alg,
    plaintext: encode(out, arg(payload, 'output_encoding') ?? 'utf8'),
    bytes: out.length,
  })
}

async function signature(signing: boolean, payload: Payload): Promise<CryptoOutcome> {
  const rawAlg = (arg(payload, 'alg', 'algorithm') ?? 'HMAC').toUpperCase().replace(/_/g, '-')
  const encoding = arg(payload, 'encoding') ?? 'utf8'
  const data = decode(arg(payload, 'data', 'input', 'text') ?? '', encoding)
  const keyText = arg(payload, signing ? 'key' : 'key', 'private_key', 'public_key', 'secret')
  if (keyText === null) throw new Error(`${signing ? 'sign' : 'verify'} needs a key`)
  const key = decode(keyText, arg(payload, 'key_encoding') ?? 'base64')

  if (rawAlg === 'HMAC') {
    const hash = hashName(arg(payload, 'hash') ?? 'SHA-256')
    const mac = await hmacBytes(hash, key, data)
    if (signing) {
      return ok({
        status: 'OK',
        alg: 'HMAC',
        signature: encode(mac, arg(payload, 'output_encoding') ?? 'base64'),
        bytes: mac.length,
      })
    }
    const provided = decode(arg(payload, 'signature') ?? '', arg(payload, 'signature_encoding') ?? 'base64')
    const valid = provided.length === mac.length && provided.every((byte, i) => byte === mac[i])
    return ok({ status: valid ? 'VALID' : 'INVALID', valid, alg: 'HMAC' })
  }

  if (rawAlg === 'ED25519') {
    const algorithm = { name: 'Ed25519' } as const
    if (signing) {
      const privateKey = await subtle().importKey('pkcs8', key, algorithm, false, ['sign'])
      const out = new Uint8Array(await subtle().sign(algorithm, privateKey, data))
      return ok({
        status: 'OK',
        alg: 'Ed25519',
        signature: encode(out, arg(payload, 'output_encoding') ?? 'base64'),
        bytes: out.length,
      })
    }
    const publicKey = await subtle().importKey('spki', key, algorithm, false, ['verify'])
    const provided = decode(arg(payload, 'signature') ?? '', arg(payload, 'signature_encoding') ?? 'base64')
    const valid = await subtle().verify(algorithm, publicKey, provided, data)
    return ok({ status: valid ? 'VALID' : 'INVALID', valid, alg: 'Ed25519' })
  }

  if (rawAlg === 'ECDSA-P256') {
    const algorithm = { name: 'ECDSA', namedCurve: 'P-256' } as const
    if (signing) {
      const privateKey = await subtle().importKey('pkcs8', key, algorithm, false, ['sign'])
      const out = new Uint8Array(await subtle().sign({ name: 'ECDSA', hash: 'SHA-256' }, privateKey, data))
      return ok({
        status: 'OK',
        alg: 'ECDSA-P256',
        signature: encode(out, arg(payload, 'output_encoding') ?? 'base64'),
        bytes: out.length,
      })
    }
    const publicKey = await subtle().importKey('spki', key, algorithm, false, ['verify'])
    const provided = decode(arg(payload, 'signature') ?? '', arg(payload, 'signature_encoding') ?? 'base64')
    const valid = await subtle().verify({ name: 'ECDSA', hash: 'SHA-256' }, publicKey, provided, data)
    return ok({ status: valid ? 'VALID' : 'INVALID', valid, alg: 'ECDSA-P256' })
  }

  const pss = rawAlg === 'RSA-PSS'
  const algorithm = pss
    ? ({ name: 'RSA-PSS', hash: 'SHA-256' } as const)
    : ({ name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' } as const)
  if (signing) {
    const privateKey = await subtle().importKey('pkcs8', key, algorithm, false, ['sign'])
    const params = pss ? { name: 'RSA-PSS', saltLength: 32 } : algorithm
    const out = new Uint8Array(await subtle().sign(params, privateKey, data))
    return ok({
      status: 'OK',
      alg: pss ? 'RSA-PSS' : 'RSASSA-PKCS1-V1_5',
      signature: encode(out, arg(payload, 'output_encoding') ?? 'base64'),
      bytes: out.length,
    })
  }
  const publicKey = await subtle().importKey('spki', key, algorithm, false, ['verify'])
  const provided = decode(arg(payload, 'signature') ?? '', arg(payload, 'signature_encoding') ?? 'base64')
  const params = pss ? { name: 'RSA-PSS', saltLength: 32 } : algorithm
  const valid = await subtle().verify(params, publicKey, provided, data)
  return ok({ status: valid ? 'VALID' : 'INVALID', valid, alg: pss ? 'RSA-PSS' : 'RSASSA-PKCS1-V1_5' })
}

async function deriveBits(payload: Payload): Promise<CryptoOutcome> {
  const alg = (arg(payload, 'alg', 'algorithm') ?? 'x25519').toLowerCase()
  const encoding = arg(payload, 'encoding', 'key_encoding') ?? 'base64'
  const privateKey = decode(arg(payload, 'private_key', 'key') ?? '', encoding)
  const peerKey = decode(arg(payload, 'public_key', 'peer_public_key') ?? '', encoding)
  const length = intArg(payload, 32, 'length', 'bytes')

  if (alg === 'x25519' || alg === 'curve25519') {
    const shared = x25519(privateKey, peerKey)
    const size = Math.min(Math.max(length, 1), 32)
    return ok({
      status: 'OK',
      alg: 'X25519',
      bits: encode(shared.slice(0, size), arg(payload, 'output_encoding') ?? 'hex'),
      public_key: encode(x25519PublicKey(privateKey), arg(payload, 'output_encoding') ?? 'hex'),
      length: size,
    })
  }
  if (alg === 'ecdh-p256' || alg === 'p-256' || alg === 'ecdh') {
    const algorithm = { name: 'ECDH', namedCurve: 'P-256' } as const
    const imported = await subtle().importKey('pkcs8', privateKey, algorithm, false, ['deriveBits'])
    const peer = await subtle().importKey('spki', peerKey, algorithm, false, [])
    const size = Math.min(Math.max(length, 1), 32)
    const bits = await subtle().deriveBits({ name: 'ECDH', public: peer }, imported, size * 8)
    return ok({
      status: 'OK',
      alg: 'ECDH-P256',
      bits: encode(new Uint8Array(bits), arg(payload, 'output_encoding') ?? 'hex'),
      length: size,
    })
  }
  throw new Error(`unsupported key agreement '${alg}' (use x25519 or ecdh-p256)`)
}

async function generateKey(payload: Payload): Promise<CryptoOutcome> {
  const alg = (arg(payload, 'alg', 'algorithm') ?? 'AES-256').toUpperCase().replace(/_/g, '-')
  const encoding = arg(payload, 'output_encoding', 'key_encoding') ?? 'base64'

  if (alg.startsWith('AES')) {
    const bits = Number.parseInt(alg.replace('AES-', ''), 10) || 256
    const key = randomBytes(bits / 8)
    return ok({ status: 'OK', type: 'secret', alg: `AES-${bits}`, key: encode(key, encoding), bytes: key.length })
  }
  if (alg === 'HMAC' || alg.startsWith('HMAC-')) {
    const hash = hashName(alg.replace('HMAC-', '') || 'SHA-256')
    const length = Math.min(Math.max(intArg(payload, 32, 'length', 'bytes'), 16), 512)
    return ok({
      status: 'OK',
      type: 'secret',
      alg: `HMAC-${hash}`,
      key: encode(randomBytes(length), encoding),
      bytes: length,
    })
  }
  if (alg === 'ED25519') {
    const pair = await subtle().generateKey({ name: 'Ed25519' }, true, ['sign', 'verify'])
    const privateKey = new Uint8Array(await subtle().exportKey('pkcs8', pair.privateKey))
    const publicKey = new Uint8Array(await subtle().exportKey('spki', pair.publicKey))
    return ok({
      status: 'OK',
      type: 'private',
      alg: 'Ed25519',
      key: encode(privateKey, encoding),
      public_key: encode(publicKey, encoding),
    })
  }
  if (alg === 'X25519') {
    const priv = randomBytes(32)
    return ok({
      status: 'OK',
      type: 'private',
      alg: 'X25519',
      key: encode(priv, encoding),
      public_key: encode(x25519PublicKey(priv), encoding),
    })
  }
  if (alg === 'ECDH-P256' || alg === 'P-256') {
    const pair = await subtle().generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])
    const privateKey = new Uint8Array(await subtle().exportKey('pkcs8', pair.privateKey))
    const publicKey = new Uint8Array(await subtle().exportKey('spki', pair.publicKey))
    return ok({
      status: 'OK',
      type: 'private',
      alg: 'ECDH-P256',
      key: encode(privateKey, encoding),
      public_key: encode(publicKey, encoding),
    })
  }
  if (alg.startsWith('RSA')) {
    const bits = Math.min(Math.max(Number.parseInt(alg.replace('RSA-', ''), 10) || 2048, 2048), 4096)
    const pair = await subtle().generateKey(
      { name: 'RSASSA-PKCS1-v1_5', modulusLength: bits, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
      true,
      ['sign', 'verify'],
    )
    const privateKey = new Uint8Array(await subtle().exportKey('pkcs8', pair.privateKey))
    const publicKey = new Uint8Array(await subtle().exportKey('spki', pair.publicKey))
    return ok({
      status: 'OK',
      type: 'private',
      alg: `RSA-${bits}`,
      key: encode(privateKey, encoding),
      public_key: encode(publicKey, encoding),
    })
  }
  throw new Error(`unsupported key algorithm '${alg}' (AES-128/192/256, HMAC, Ed25519, X25519, ECDH-P256, RSA-2048)`)
}
