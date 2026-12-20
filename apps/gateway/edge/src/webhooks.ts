import { hmacSha256Hex, randomHex, uuid, sleep } from './platform'
import type { AppRecord, WebhookDelivery, WebhookEndpoint } from './types'

/** Every event the gateway emits. Subscribers list the subset they want. */
export const WEBHOOK_EVENTS = [
  'app.created',
  'app.updated',
  'app.deleted',
  'schema.uploaded',
  'schema.verified',
  'schema.rejected',
  'schema.deleted',
] as const

export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number]

/** `ping` is only sent by the dashboard's "send test" action, never subscribable. */
export type DeliverableEvent = WebhookEvent | 'ping'

export function isWebhookEvent(value: string): value is WebhookEvent {
  return (WEBHOOK_EVENTS as readonly string[]).includes(value)
}

/** `sha256=<hex>` over the exact request body, so a receiver can verify before parsing. */
export async function signWebhook(secret: string, body: string): Promise<string> {
  return `sha256=${await hmacSha256Hex(secret, body)}`
}

export function newWebhookEndpoint(input: {
  url: string
  events?: string[]
  secret?: string
  now?: Date
}): WebhookEndpoint {
  return {
    id: `wh_${randomHex(8)}`,
    url: input.url,
    events: input.events?.length ? input.events : [...WEBHOOK_EVENTS],
    secret: input.secret?.trim() || `whsec_${randomHex(24)}`,
    active: true,
    createdAt: (input.now ?? new Date()).toISOString(),
  }
}

export interface WebhookDispatcherOptions {
  fetchImpl?: typeof fetch
  /** Total attempts per endpoint, including the first. */
  attempts?: number
  timeoutMs?: number
  backoffMs?: number
  now?: () => Date
}

/**
 * Delivers events to every active endpoint subscribed to them.
 *
 * Delivery is best-effort and never fails the caller: a broken receiver must not stop a
 * schema from being published. The signature header is computed over the exact JSON body so
 * a receiver can reject a forged call, and each delivery is retried with a short backoff.
 */
export class WebhookDispatcher {
  constructor(private readonly options: WebhookDispatcherOptions = {}) {}

  private get fetchImpl(): typeof fetch {
    const impl = this.options.fetchImpl
    return impl ? (input, init) => impl(input, init) : (input, init) => globalThis.fetch(input, init)
  }

  private get now(): Date {
    return (this.options.now ?? (() => new Date()))()
  }

  async dispatch(app: AppRecord, event: DeliverableEvent, data: unknown): Promise<WebhookDelivery[]> {
    const endpoints = (app.webhooks ?? []).filter(
      (endpoint) => endpoint.active && (endpoint.events.length === 0 || endpoint.events.includes(event)),
    )
    if (endpoints.length === 0) return []
    return Promise.all(endpoints.map((endpoint) => this.deliver(endpoint, event, app, data)))
  }

  private async deliver(
    endpoint: WebhookEndpoint,
    event: DeliverableEvent,
    app: AppRecord,
    data: unknown,
  ): Promise<WebhookDelivery> {
    const deliveryId = `evt_${uuid()}`
    const body = JSON.stringify({
      id: deliveryId,
      event,
      createdAt: this.now.toISOString(),
      app: { uid: app.uid, manifestId: app.manifestId, name: app.name },
      data,
    })
    const attempts = Math.max(1, this.options.attempts ?? 3)
    const backoff = this.options.backoffMs ?? 200
    let status: number | null = null
    let error: string | null = null

    const timeoutMs = this.options.timeoutMs ?? 5000
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      try {
        // No `signal`: passing an AbortSignal into the sandbox's fetch segfaults the ApexKit
        // runtime, so the deadline is a race against a timer instead.
        const response = await withTimeout(
          this.fetchImpl(endpoint.url, {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              'user-agent': 'apex-gateway/0.1',
              'x-apex-event': event,
              'x-apex-delivery': deliveryId,
              'x-apex-signature': await signWebhook(endpoint.secret, body),
            },
            body,
          }),
          timeoutMs,
        )
        status = response.status
        error = response.ok ? null : `HTTP ${response.status}`
        if (response.ok) return delivery(deliveryId, event, endpoint.url, true, status, null, attempt, this.now)
      } catch (cause) {
        status = null
        error = cause instanceof Error ? cause.message : String(cause)
      }
      if (attempt < attempts) await sleep(backoff * attempt)
    }
    return delivery(deliveryId, event, endpoint.url, false, status, error, attempts, this.now)
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) => setTimeout(() => reject(new Error(`timeout after ${ms}ms`)), ms)),
  ])
}

function delivery(
  id: string,
  event: string,
  url: string,
  ok: boolean,
  status: number | null,
  error: string | null,
  attempts: number,
  at: Date,
): WebhookDelivery {
  return { id, event, url, ok, status, error, attempts, at: at.toISOString() }
}

/** Newest first, capped so an app record cannot grow without bound. */
export function appendDeliveryLog(
  log: WebhookDelivery[] | undefined,
  entries: WebhookDelivery[],
  limit = 25,
): WebhookDelivery[] {
  if (entries.length === 0) return log ?? []
  return [...entries, ...(log ?? [])].slice(0, limit)
}
