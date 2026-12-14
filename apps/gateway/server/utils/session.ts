/**
 * Stateless sessions: an HMAC-signed cookie. The worker holds no session store, so a signed
 * payload is what makes "stay signed in" work across isolates — and ApexKit stays the user
 * record of truth (password hashing, accounts) rather than a session table.
 */
import { base64UrlDecode, base64UrlEncode, constantTimeEqual, hmacSha256, sha256Hex } from './runtime'

export const SESSION_COOKIE = 'apex_session'
export const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60

export interface SessionUser {
  id: string
  email: string
  name?: string
  role: 'admin' | 'client'
}

interface SessionPayload extends SessionUser {
  exp: number
}

export function sessionSecret(explicit: string | undefined, adminToken: string): string {
  const trimmed = (explicit ?? '').trim()
  if (trimmed) return trimmed
  // A deployment that only set the admin token still gets unguessable sessions; set
  // SESSION_SECRET to rotate them independently.
  return sha256Hex(`apex-gateway-session:${adminToken || 'unconfigured'}`)
}

export async function createSessionToken(
  user: SessionUser,
  secret: string,
  ttlSeconds = SESSION_TTL_SECONDS,
): Promise<string> {
  const payload: SessionPayload = { ...user, exp: Math.floor(Date.now() / 1000) + ttlSeconds }
  const encoded = base64UrlEncode(JSON.stringify(payload))
  const signature = base64UrlEncode(await hmacSha256(secret, encoded))
  return `${encoded}.${signature}`
}

export async function readSessionToken(token: string | undefined, secret: string): Promise<SessionUser | null> {
  const [encoded, signature] = (token ?? '').split('.')
  if (!encoded || !signature) return null
  const expected = base64UrlEncode(await hmacSha256(secret, encoded))
  if (!constantTimeEqual(signature, expected)) return null
  try {
    const payload = JSON.parse(new TextDecoder().decode(base64UrlDecode(encoded))) as SessionPayload
    if (!payload?.id || !payload.email) return null
    if (typeof payload.exp !== 'number' || payload.exp * 1000 <= Date.now()) return null
    return {
      id: String(payload.id),
      email: String(payload.email),
      name: payload.name,
      role: payload.role === 'admin' ? 'admin' : 'client',
    }
  } catch {
    return null
  }
}

export function sessionCookie(token: string, secure: boolean, maxAge = SESSION_TTL_SECONDS): string {
  return [
    `${SESSION_COOKIE}=${token}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAge}`,
    ...(secure ? ['Secure'] : []),
  ].join('; ')
}

export function clearSessionCookie(secure: boolean): string {
  return [
    `${SESSION_COOKIE}=`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=0',
    ...(secure ? ['Secure'] : []),
  ].join('; ')
}
