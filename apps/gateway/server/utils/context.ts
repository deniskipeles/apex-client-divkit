import { workspaceKeyFrom } from '@apex/workspace-bin'
import { ApexKitClient } from './apexkit'
import { readEnv, type GatewayEnv } from './env'
import { ApexKitRepository } from './repo'
import type { GatewayContext } from './service'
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
    env: { apexkitUrl: env.apexkitUrl, adminToken: env.adminToken },
  }
}

let current: GatewayContext | undefined

export function gatewayContext(): GatewayContext {
  current ??= buildContext(readEnv())
  return current
}

/** Test seam: inject a context (or clear it) without touching the environment. */
export function setGatewayContext(next: GatewayContext | undefined): void {
  current = next
}
