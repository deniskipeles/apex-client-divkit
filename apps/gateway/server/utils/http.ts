import { createError, getCookie, getHeader, type H3Event } from 'h3'
import { constantTimeEqual } from './runtime'
import { readSessionToken, type SessionUser } from './session'
import type { GatewayContext } from './service'

/**
 * Nitro's `waitUntil` keeps the worker alive for post-response work (webhook fan-out). Falls
 * back to a detached promise so a handler never fails because of a slow receiver.
 */
export function background(event: H3Event, task: Promise<unknown> | undefined): void {
  if (!task) return
  const runner =
    (event as unknown as { waitUntil?: (promise: Promise<unknown>) => void }).waitUntil ??
    (event.context?.cloudflare as { context?: { waitUntil?: (promise: Promise<unknown>) => void } } | undefined)
      ?.context?.waitUntil
  if (typeof runner === 'function') runner.call(event, task.catch(() => undefined))
  else void task.catch(() => undefined)
}

/** Bearer token for CI, or the signed session cookie for a signed-in admin. */
export async function requireAdminAccess(event: H3Event, ctx: GatewayContext): Promise<SessionUser | null> {
  const header = getHeader(event, 'authorization') ?? ''
  const presented = header.startsWith('Bearer ') ? header.slice(7).trim() : ''
  const token = ctx.env?.adminToken ?? ''
  if (presented && token && constantTimeEqual(presented, token)) return null
  const user = await sessionUser(event, ctx)
  if (user?.role === 'admin') return user
  if (!token && !user) {
    throw createError({
      statusCode: 503,
      statusMessage: 'GATEWAY_ADMIN_TOKEN is not set and nobody is signed in; the admin API is disabled',
    })
  }
  if (presented || user) throw createError({ statusCode: 403, statusMessage: 'administrator access required' })
  throw createError({ statusCode: 401, statusMessage: 'admin token or an admin session is required' })
}

/** Kept for routes that only ever take the machine token (publish scripts). */
export function requireAdmin(event: H3Event, adminToken: string): void {
  if (!adminToken) {
    throw createError({
      statusCode: 503,
      statusMessage: 'GATEWAY_ADMIN_TOKEN is not set; the admin API is disabled',
    })
  }
  const header = getHeader(event, 'authorization') ?? ''
  const presented = header.startsWith('Bearer ') ? header.slice(7).trim() : ''
  if (!constantTimeEqual(presented, adminToken)) {
    throw createError({ statusCode: 401, statusMessage: 'admin token required' })
  }
}

export async function sessionUser(event: H3Event, ctx: GatewayContext): Promise<SessionUser | null> {
  const secret = ctx.env?.sessionSecret
  if (!secret) return null
  return readSessionToken(getCookie(event, 'apex_session'), secret)
}

export async function requireUser(event: H3Event, ctx: GatewayContext): Promise<SessionUser> {
  const user = await sessionUser(event, ctx)
  if (!user) throw createError({ statusCode: 401, statusMessage: 'sign in to continue' })
  return user
}

export async function requireAdminUser(event: H3Event, ctx: GatewayContext): Promise<SessionUser> {
  const user = await requireUser(event, ctx)
  if (user.role !== 'admin') throw createError({ statusCode: 403, statusMessage: 'administrator access required' })
  return user
}

/** `https://host[:port]` for share links, honouring proxy headers. */
export function requestOrigin(event: H3Event): string {
  const forwarded = getHeader(event, 'x-forwarded-proto')
  const proto = forwarded ? forwarded.split(',')[0].trim() : 'https'
  const host = getHeader(event, 'x-forwarded-host') ?? getHeader(event, 'host') ?? 'localhost'
  return `${proto}://${host}`
}

export function isSecure(event: H3Event): boolean {
  return requestOrigin(event).startsWith('https://')
}

export function ifNoneMatch(event: H3Event, etag: string): boolean {
  const header = getHeader(event, 'if-none-match')
  return Boolean(header && header.split(',').some((value) => value.trim() === etag))
}
