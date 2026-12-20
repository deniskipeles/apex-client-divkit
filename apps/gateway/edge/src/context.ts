/**
 * The per-request context: one `$db`-backed repository, one webhook dispatcher, one cipher.
 *
 * Configuration arrives through `$env` (the only supported route to secrets in the sandbox), so
 * `GATEWAY_ADMIN_TOKEN`, `GATEWAY_ADMIN_EMAILS`, `APEX_WORKSPACE_KEY` and `GATEWAY_PUBLIC_URL`
 * are set on the ApexKit deployment, not in a .env file next to a Node server.
 */
import { workspaceKeyFrom } from './sha256'
import { EdgeRepository } from './store'
import type { GatewayContext } from './service'
import { WebhookDispatcher } from './webhooks'
import type { Sealer } from './apexw'

export interface EdgeSettings {
  baseUrl: string
  adminToken: string
  adminEmails: string[]
  workspaceKey?: string
  publicUrl?: string
}

/** `$env.get` is async in the sandbox; reading it synchronously yields a Promise, not a value. */
async function read(key: string): Promise<string> {
  try {
    const value = await $env.get(key)
    return typeof value === 'string' ? value.trim() : ''
  } catch {
    return ''
  }
}

export async function readSettings(scriptName: string, origin: string): Promise<EdgeSettings> {
  const publicUrl = (await read('GATEWAY_PUBLIC_URL')) || `${origin}/api/v1/run/${scriptName}`
  const adminEmails = await read('GATEWAY_ADMIN_EMAILS')
  return {
    baseUrl: (await read('BASE_URL')) || origin,
    adminToken: await read('GATEWAY_ADMIN_TOKEN'),
    adminEmails: adminEmails
      .split(',')
      .map((email) => email.trim().toLowerCase())
      .filter(Boolean),
    workspaceKey: (await read('APEX_WORKSPACE_KEY')) || undefined,
    publicUrl: publicUrl.replace(/\/+$/, ''),
  }
}

export interface ContextOptions {
  scriptName: string
  origin: string
  sealer: Sealer
  token?: string
  now?: () => Date
  fetchImpl?: typeof fetch
}

export async function createContext(options: ContextOptions): Promise<GatewayContext> {
  const settings = await readSettings(options.scriptName, options.origin)
  return {
    repo: new EdgeRepository({
      baseUrl: settings.baseUrl,
      token: options.token,
      fetchImpl: options.fetchImpl,
    }),
    // One attempt with a short timeout: the handler is the only thing keeping the runtime
    // alive, so a slow receiver must not hold a publish open.
    webhooks: new WebhookDispatcher({ fetchImpl: options.fetchImpl, attempts: 1, timeoutMs: 2500 }),
    key: workspaceKeyFrom(settings.workspaceKey),
    sealer: options.sealer,
    publicUrl: settings.publicUrl,
    now: options.now ?? (() => new Date()),
    env: {
      baseUrl: settings.baseUrl,
      adminToken: settings.adminToken,
      adminEmails: settings.adminEmails,
    },
  }
}
