/**
 * The sandbox's primitives, in one place.
 *
 * ApexKit scripts run on QuickJS with an allowlisted slice of Node: SHA-2 and HMAC come from
 * `$util`, randomness from `crypto`, base64 from `atob`/`btoa`. Nothing here touches the host,
 * and nothing assumes `Buffer` or `process.env` exist.
 */
export type Bytes = Uint8Array

export const encoder = new TextEncoder()
export const decoder = new TextDecoder()

export function toBytes(input: string | ArrayBuffer | ArrayBufferView): Bytes {
  if (typeof input === 'string') return encoder.encode(input)
  if (input instanceof Uint8Array) return input
  if (ArrayBuffer.isView(input)) {
    return new Uint8Array(input.buffer as ArrayBuffer, input.byteOffset, input.byteLength)
  }
  return new Uint8Array(input)
}

export function toHex(input: string | ArrayBuffer | ArrayBufferView): string {
  const bytes = toBytes(input)
  let hex = ''
  for (const byte of bytes) hex += byte.toString(16).padStart(2, '0')
  return hex
}

export function fromHex(text: string): Bytes {
  const bytes = new Uint8Array(text.length / 2)
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = Number.parseInt(text.slice(index * 2, index * 2 + 2), 16)
  }
  return bytes
}

/** `atob`/`btoa` only handle byte strings, so base64 is chunked to stay off the call stack. */
export function toBase64(input: string | ArrayBuffer | ArrayBufferView): string {
  const bytes = toBytes(input)
  let binary = ''
  const chunk = 0x8000
  for (let offset = 0; offset < bytes.length; offset += chunk) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunk))
  }
  return btoa(binary)
}

export function fromBase64(text: string): Bytes {
  const binary = atob(text)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
  return bytes
}

/**
 * `$util.hmac` takes (message, key) — the reverse of the usual HMAC signature. Outside the
 * sandbox (Node tests) the same digest comes from WebCrypto.
 */
export async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  if (typeof $util !== 'undefined' && typeof $util?.hmac === 'function') return $util.hmac(message, secret)
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
  ])
  return toHex(new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(message))))
}

export function randomHex(bytes = 8): string {
  return toHex(crypto.getRandomValues(new Uint8Array(bytes)))
}

export function uuid(): string {
  return crypto.randomUUID()
}

export function constantTimeEqual(a: string, b: string): boolean {
  const left = encoder.encode(a)
  const right = encoder.encode(b)
  let diff = left.length ^ right.length
  const length = Math.max(left.length, right.length)
  for (let index = 0; index < length; index += 1) {
    diff |= (left[index] ?? 0) ^ (right[index] ?? 0)
  }
  return diff === 0
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}
