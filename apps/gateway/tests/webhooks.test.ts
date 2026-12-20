import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { afterEach, describe, expect, it } from 'vitest'
import { WebhookDispatcher, appendDeliveryLog, signWebhook } from '../edge/src/webhooks'
import type { AppRecord } from '../edge/src/types'

const app = (webhooks: AppRecord['webhooks']): AppRecord => ({
  id: 'app-1',
  uid: 'owner-pos',
  name: 'Owner POS',
  description: '',
  version: null,
  schemaId: null,
  verified: false,
  manifestId: 'owner_pos',
  workspaceKey: null,
  ownerId: null,
  ownerEmail: null,
  expiresAt: null,
  revoked: false,
  plan: 'standard',
  webhooks,
  webhookLog: [],
  publishedAt: null,
  createdAt: '',
  updatedAt: '',
})

function listen(handler: (req: IncomingMessage, res: ServerResponse) => void): Promise<{ server: Server; url: string }> {
  return new Promise((resolve) => {
    const server = createServer(handler)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      const port = typeof address === 'object' && address ? address.port : 0
      resolve({ server, url: `http://127.0.0.1:${port}/hook` })
    })
  })
}

const read = (req: IncomingMessage) =>
  new Promise<string>((resolve) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk) => chunks.push(Buffer.from(chunk)))
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
  })

let open: Server | undefined

afterEach(() => {
  open?.close()
  open = undefined
})

describe('webhook delivery', () => {
  it('signs the exact body and reports the event', async () => {
    const received: { headers: IncomingMessage['headers']; body: string }[] = []
    const { server, url } = await listen(async (req, res) => {
      received.push({ headers: req.headers, body: await read(req) })
      res.writeHead(204).end()
    })
    open = server

    const dispatcher = new WebhookDispatcher({ attempts: 1 })
    const deliveries = await dispatcher.dispatch(
      app([{ id: 'wh_1', url, events: ['schema.verified'], secret: 'whsec_test', active: true, createdAt: '' }]),
      'schema.verified',
      { version: '1.2.0' },
    )

    expect(deliveries).toHaveLength(1)
    expect(deliveries[0]).toMatchObject({ ok: true, status: 204, event: 'schema.verified', attempts: 1 })
    expect(received).toHaveLength(1)
    expect(received[0].headers['x-apex-event']).toBe('schema.verified')
    expect(received[0].headers['x-apex-signature']).toBe(await signWebhook('whsec_test', received[0].body))
    expect(JSON.parse(received[0].body)).toMatchObject({
      event: 'schema.verified',
      app: { uid: 'owner-pos', manifestId: 'owner_pos' },
      data: { version: '1.2.0' },
    })
  })

  it('retries a failing receiver and keeps the last attempt', async () => {
    let calls = 0
    const { server, url } = await listen((_req, res) => {
      calls += 1
      res.writeHead(calls < 3 ? 500 : 200).end()
    })
    open = server

    const dispatcher = new WebhookDispatcher({ attempts: 3, backoffMs: 1 })
    const [delivery] = await dispatcher.dispatch(
      app([{ id: 'wh_2', url, events: [], secret: 's', active: true, createdAt: '' }]),
      'schema.uploaded',
      {},
    )
    expect(calls).toBe(3)
    expect(delivery).toMatchObject({ ok: true, status: 200, attempts: 3 })
  })

  it('skips endpoints that do not subscribe to the event', async () => {
    const dispatcher = new WebhookDispatcher({ attempts: 1 })
    const deliveries = await dispatcher.dispatch(
      app([{ id: 'wh_3', url: 'http://127.0.0.1:1/unused', events: ['schema.verified'], secret: 's', active: true, createdAt: '' }]),
      'schema.uploaded',
      {},
    )
    expect(deliveries).toEqual([])
  })

  it('sends no AbortSignal and times out on its own', async () => {
    // The ApexKit sandbox segfaults when an AbortSignal reaches its fetch, so the dispatcher
    // races a timer instead; this pins both halves of that workaround.
    const seen: Array<Record<string, unknown>> = []
    const dispatcher = new WebhookDispatcher({
      attempts: 1,
      timeoutMs: 20,
      fetchImpl: async (_url, init) => {
        seen.push(init ?? {})
        return new Promise<Response>(() => {})
      },
    })
    const [result] = await dispatcher.dispatch(
      app([{ id: 'wh_t', url: 'http://127.0.0.1:1/slow', events: ['ping'], secret: 's', active: true, createdAt: '' }]),
      'ping',
      {},
    )
    expect(seen).toHaveLength(1)
    expect(seen[0]).not.toHaveProperty('signal')
    expect(result.ok).toBe(false)
    expect(result.error).toContain('timeout')
  })

  it('caps the delivery log, newest first', () => {
    const log = Array.from({ length: 25 }, (_, index) => ({
      id: `old-${index}`,
      event: 'ping',
      url: 'http://x',
      ok: true,
      status: 200,
      error: null,
      attempts: 1,
      at: '',
    }))
    const next = appendDeliveryLog(log, [{ ...log[0], id: 'new' }])
    expect(next).toHaveLength(25)
    expect(next[0].id).toBe('new')
  })
})
