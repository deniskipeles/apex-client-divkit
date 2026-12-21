/**
 * Who is calling.
 *
 * ApexKit verifies the bearer token before the script runs and hands the result over as
 * `req.auth`, so there is no session store and no cookie to sign: the token is the session, and
 * the dashboard keeps it. `GATEWAY_ADMIN_EMAILS` still promotes an account to gateway admin
 * without changing its ApexKit role.
 */
import { GatewayError } from './errors'
import { constantTimeEqual } from './platform'
import type { GatewayContext } from './service'

export interface SessionUser {
  id: string
  email: string
  name?: string
  role: 'admin' | 'client'
}

interface RequestLike {
  headers: { get(name: string): string | null }
  auth?: { id?: unknown; email?: unknown; role?: unknown } | null
}

export function roleFor(ctx: GatewayContext, email: string, apexRole?: string): 'admin' | 'client' {
  if (ctx.env?.adminEmails?.includes(email.toLowerCase())) return 'admin'
  if ((apexRole ?? '').toLowerCase() === 'admin') return 'admin'
  return 'client'
}

/**
 * `req.auth` in the gateway's shape, or `null` for an anonymous call.
 *
 * ApexKit's token carries its own role, so `GATEWAY_ADMIN_EMAILS` is applied here on every
 * request — promoting only at login would leave the promoted account a client on its next call.
 */
export function sessionUser(req: RequestLike, ctx?: GatewayContext): SessionUser | null {
  const auth = req?.auth
  if (!auth || auth.email === undefined || auth.email === null) return null
  const email = String(auth.email)
  const apexRole = String(auth.role ?? 'user')
  const role: 'admin' | 'client' = ctx ? roleFor(ctx, email, apexRole) : apexRole.toLowerCase() === 'admin' ? 'admin' : 'client'
  return { id: String(auth.id ?? auth.email), email, role }
}

export function bearer(req: RequestLike): string {
  const header = req.headers.get('authorization') ?? ''
  return header.startsWith('Bearer ') ? header.slice(7).trim() : ''
}

/**
 * The admin gate for `/api/apps/**`: the machine token (CI) or an admin account. Returns the
 * admin user, or `null` when the machine token matched.
 */
export function requireAdminAccess(ctx: GatewayContext, req: RequestLike): SessionUser | null {
  const presented = bearer(req)
  const token = ctx.env?.adminToken ?? ''
  if (presented && token && constantTimeEqual(presented, token)) return null
  const user = sessionUser(req, ctx)
  if (user?.role === 'admin') return user
  if (!token && !user) {
    throw new GatewayError(
      503,
      'GATEWAY_ADMIN_TOKEN is not set and nobody is signed in; the admin API is disabled',
    )
  }
  if (presented || user) throw new GatewayError(403, 'administrator access required')
  throw new GatewayError(401, 'admin token or an admin session is required')
}

export function requireUser(req: RequestLike, ctx?: GatewayContext): SessionUser {
  const user = sessionUser(req, ctx)
  if (!user) throw new GatewayError(401, 'sign in to continue')
  return user
}

export function requireAdminUser(ctx: GatewayContext, req: RequestLike): SessionUser {
  const user = requireUser(req, ctx)
  if (user.role !== 'admin') throw new GatewayError(403, 'administrator access required')
  return user
}
