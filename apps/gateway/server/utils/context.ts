import { workspaceKeyFrom } from '@apex/workspace-bin'
import { ApexKitClient } from './apexkit'
import { readEnv, type GatewayEnv } from './env'
import { ApexKitRepository } from './repo'
import type { GatewayContext } from './service'
import { sessionSecret } from './session'
import { platformEnv } from './runtime'
import { WebhookDispatcher } from './webhooks'

export function buildContext(env: GatewayEnv, fetchImpl: typeof fetch = fetch): GatewayContext {
  const client = new ApexKitClient({
    baseUrl: env.apexkitUrl,
    email: env.apexkitEmail,
    password: env.apexkitPassword,
    token: env.apexkitToken,
    fetchImpl,
  })
  return {
    repo: new ApexKitRepository(client),
    webhooks: new WebhookDispatcher({ fetchImpl }),
    key: workspaceKeyFrom(env.workspaceKey),
    publicUrl: env.publicUrl,
    now: () => new Date(),
    env: {
      apexkitUrl: env.apexkitUrl,
      adminToken: env.adminToken,
      sessionSecret: sessionSecret(env.sessionSecret, env.adminToken),
      adminEmails: env.adminEmails,
    },
  }
}

let current: GatewayContext | undefined
let pinned = false
let signature = ''

/**
 * One context per deployment environment. On Cloudflare the bindings arrive per request, so
 * the signature decides whether the memoised context still matches — a change rebuilds it.
 */
export function gatewayContext(event?: unknown): GatewayContext {
  if (pinned && current) return current
  const env = readEnv(platformEnv(event))
  const next = JSON.stringify([
    env.apexkitUrl,
    env.apexkitToken ?? '',
    env.apexkitEmail,
    env.apexkitPassword,
    env.adminToken,
    env.workspaceKey ?? '',
    env.publicUrl ?? '',
    env.sessionSecret ?? '',
    env.adminEmails,
  ])
  if (current && signature === next) return current
  current = buildContext(env)
  signature = next
  return current
}

/** Test seam: inject a context (or clear it) without touching the environment. */
export function setGatewayContext(next: GatewayContext | undefined): void {
  current = next
  pinned = Boolean(next)
  signature = ''
}
