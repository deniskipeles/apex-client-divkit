/**
 * Accounts: ApexKit owns the user store, the password hash and the token.
 *
 * Registration goes through `$db.users.create` so the gateway, not ApexKit's public-registration
 * flag, decides who may sign up; the token then comes from the server's own login route, which
 * is the same route the dashboard calls for an existing account.
 */
import { GatewayError } from './errors'
import { roleFor, type SessionUser } from './session'
import type { GatewayContext } from './service'
import type { AppRepository } from './types'

export { roleFor }
import type { UserRecord } from './types'

const EMAIL_PATTERN = /^[^@\s]+@[^@\s]+\.[^@\s]+$/

export function normaliseEmail(value: unknown): string {
  const email = String(value ?? '').trim().toLowerCase()
  if (!EMAIL_PATTERN.test(email)) throw new GatewayError(422, 'a valid email is required')
  return email
}

export function assertPassword(value: unknown): string {
  const password = String(value ?? '')
  if (password.length < 8) throw new GatewayError(422, 'password must be at least 8 characters')
  return password
}

export function sessionUserFrom(ctx: GatewayContext, user: UserRecord): SessionUser {
  const name = typeof user.metadata?.name === 'string' ? String(user.metadata.name) : undefined
  return { id: user.id, email: user.email, name, role: roleFor(ctx, user.email, user.role) }
}

export interface Credentials {
  user: SessionUser
  /** ApexKit bearer token; the dashboard keeps it and sends it on every call. */
  token: string
}

export async function registerAccount(
  ctx: GatewayContext,
  input: { email?: unknown; password?: unknown; name?: unknown; company?: unknown },
): Promise<Credentials> {
  const email = normaliseEmail(input.email)
  const password = assertPassword(input.password)
  const name = String(input.name ?? '').trim()
  const company = String(input.company ?? '').trim()

  const existing = await ctx.repo.listUsers().catch(() => [] as UserRecord[])
  if (existing.some((user) => user.email.toLowerCase() === email)) {
    throw new GatewayError(409, 'an account with that email already exists')
  }

  try {
    const user = await ctx.repo.createUser({
      email,
      password,
      role: 'client',
      metadata: { name, company, createdAt: ctx.now().toISOString() },
    })
    const login = await ctx.repo.loginUser(email, password)
    return { user: sessionUserFrom(ctx, user), token: login.token }
  } catch (cause) {
    if (cause instanceof GatewayError) throw cause
    throw new GatewayError(409, 'that email is already registered')
  }
}

export async function authenticate(
  ctx: GatewayContext,
  input: { email?: unknown; password?: unknown },
): Promise<Credentials> {
  const email = normaliseEmail(input.email)
  const password = String(input.password ?? '')
  if (!password) throw new GatewayError(422, 'password is required')
  let login: Awaited<ReturnType<AppRepository['loginUser']>>
  try {
    login = await ctx.repo.loginUser(email, password)
  } catch (error) {
    // Never distinguish "no such account" from "wrong password".
    if (error instanceof GatewayError) throw error
    throw new GatewayError(401, 'email or password is incorrect')
  }
  return { user: sessionUserFrom(ctx, login.user), token: login.token }
}
