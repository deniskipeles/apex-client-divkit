/**
 * The handful of platform primitives the gateway needs, written against Web APIs so the same
 * code runs on Node (dev, tests) and on Cloudflare Pages (workerd): `node:crypto` and
 * `node:zlib` are not available in the worker bundle.
 */
import { sha256Hex, toBytes, toHex } from '@apex/workspace-bin'

export type EnvSource = Record<string, string | undefined>

/**
 * Cloudflare Pages exposes vars/secrets on `event.context.cloudflare.env`; Node exposes them on
 * `process.env`. Nitro populates neither into the other, so read both.
 */
export function platformEnv(event?: unknown): EnvSource {
  const bindings = (event as { context?: { cloudflare?: { env?: EnvSource } } } | undefined)?.context?.cloudflare?.env
  if (bindings && typeof bindings === 'object') return bindings as EnvSource
  const processEnv = (globalThis as { process?: { env?: EnvSource } }).process?.env
  return processEnv ?? {}
}

export function randomHex(bytes = 8): string {
  return toHex(crypto.getRandomValues(new Uint8Array(bytes)))
}

export function uuid(): string {
  return crypto.randomUUID()
}

/** `Base64url` without Buffer, so it also runs in workerd. */
export function base64UrlEncode(input: string | ArrayBuffer | ArrayBufferView): string {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : toBytes(input)
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function base64UrlDecode(text: string): Uint8Array {
  const padded = text.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(text.length / 4) * 4, '=')
  const binary = atob(padded)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
  return bytes
}

export function decodeBase64UrlText(text: string): string {
  return new TextDecoder().decode(base64UrlDecode(text))
}

export async function hmacSha256(secret: string, message: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message)))
}

export async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  return toHex(await hmacSha256(secret, message))
}

/** Constant-time string compare; lengths leak, contents do not. */
export function constantTimeEqual(a: string, b: string): boolean {
  const left = new TextEncoder().encode(a)
  const right = new TextEncoder().encode(b)
  let diff = left.length ^ right.length
  const length = Math.max(left.length, right.length)
  for (let index = 0; index < length; index += 1) {
    diff |= (left[index] ?? 0) ^ (right[index] ?? 0)
  }
  return diff === 0
}

export { sha256Hex, toHex }
