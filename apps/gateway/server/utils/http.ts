import { timingSafeEqual } from 'node:crypto'
import { createError, getHeader, type H3Event } from 'h3'

/**
 * Nitro's `waitUntil` keeps the worker alive for post-response work (webhook fan-out). Falls
 * back to a detached promise so a handler never fails because of a slow receiver.
 */
export function background(event: H3Event, task: Promise<unknown> | undefined): void {
  if (!task) return
  const runner = (event as unknown as { waitUntil?: (promise: Promise<unknown>) => void }).waitUntil
  if (typeof runner === 'function') runner.call(event, task.catch(() => undefined))
  else void task.catch(() => undefined)
}

/** Admin routes fail closed: without a configured token nothing is reachable. */
export function requireAdmin(event: H3Event, adminToken: string): void {
  if (!adminToken) {
    throw createError({
      statusCode: 503,
      statusMessage: 'GATEWAY_ADMIN_TOKEN is not set; the admin API is disabled',
    })
  }
  const header = getHeader(event, 'authorization') ?? ''
  const presented = header.startsWith('Bearer ') ? header.slice(7).trim() : ''
  if (!safeEqual(presented, adminToken)) {
    throw createError({ statusCode: 401, statusMessage: 'admin token required' })
  }
}

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a, 'utf8')
  const right = Buffer.from(b, 'utf8')
  return left.length === right.length && timingSafeEqual(left, right)
}

/** `https://host[:port]` for share links, honouring proxy headers. */
export function requestOrigin(event: H3Event): string {
  const forwarded = getHeader(event, 'x-forwarded-proto')
  const proto = forwarded ? forwarded.split(',')[0].trim() : 'http'
  const host = getHeader(event, 'x-forwarded-host') ?? getHeader(event, 'host') ?? 'localhost'
  return `${proto}://${host}`
}

export function ifNoneMatch(event: H3Event, etag: string): boolean {
  const header = getHeader(event, 'if-none-match')
  return Boolean(header && header.split(',').some((value) => value.trim() === etag))
}
