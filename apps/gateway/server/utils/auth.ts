import { createError } from 'h3'
import { ApexKitError } from './apexkit'
import type { GatewayContext } from './service'
import type { SessionUser } from './session'
import type { UserRecord } from './types'

const EMAIL_PATTERN = /^[^@\s]+@[^@\s]+\.[^@\s]+$/

export function normaliseEmail(value: unknown): string {
  const email = String(value ?? '').trim().toLowerCase()
  if (!EMAIL_PATTERN.test(email)) throw createError({ statusCode: 422, statusMessage: 'a valid email is required' })
  return email
}

export function assertPassword(value: unknown): string {
  const password = String(value ?? '')
  if (password.length < 8) {
    throw createError({ statusCode: 422, statusMessage: 'password must be at least 8 characters' })
  }
  return password
}

/** `GATEWAY_ADMIN_EMAILS` wins; an ApexKit admin (the ops account) is an admin here too. */
export function roleFor(ctx: GatewayContext, email: string, apexRole?: string): 'admin' | 'client' {
  if (ctx.env?.adminEmails?.includes(email.toLowerCase())) return 'admin'
  if ((apexRole ?? '').toLowerCase() === 'admin') return 'admin'
  return 'client'
}

export function sessionUserFrom(ctx: GatewayContext, user: UserRecord): SessionUser {
  const name = typeof user.metadata?.name === 'string' ? String(user.metadata.name) : undefined
  return { id: user.id, email: user.email, name, role: roleFor(ctx, user.email, user.role) }
}

export async function registerAccount(
  ctx: GatewayContext,
  input: { email?: unknown; password?: unknown; name?: unknown; company?: unknown },
): Promise<{ user: SessionUser }> {
  const email = normaliseEmail(input.email)
  const password = assertPassword(input.password)
  const name = String(input.name ?? '').trim()
  const company = String(input.company ?? '').trim()

  const existing = await ctx.repo.listUsers()
  if (existing.some((user) => user.email.toLowerCase() === email)) {
    throw createError({ statusCode: 409, statusMessage: 'an account with that email already exists' })
  }

  try {
    const user = await ctx.repo.createUser({
      email,
      password,
      role: 'client',
      metadata: { name, company, createdAt: ctx.now().toISOString() },
    })
    return { user: sessionUserFrom(ctx, user) }
  } catch (cause) {
    if (cause instanceof ApexKitError) {
      throw createError({ statusCode: 409, statusMessage: 'that email is already registered with ApexKit' })
    }
    throw cause
  }
}

export async function authenticate(
  ctx: GatewayContext,
  input: { email?: unknown; password?: unknown },
): Promise<SessionUser> {
  const email = normaliseEmail(input.email)
  const password = String(input.password ?? '')
  if (!password) throw createError({ statusCode: 422, statusMessage: 'password is required' })
  try {
    const user = await ctx.repo.loginUser(email, password)
    return sessionUserFrom(ctx, user)
  } catch (cause) {
    if (cause instanceof ApexKitError && (cause.status === 401 || cause.status === 400)) {
      throw createError({ statusCode: 401, statusMessage: 'email or password is incorrect' })
    }
    throw cause
  }
}
