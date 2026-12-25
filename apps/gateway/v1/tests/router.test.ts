import { describe, expect, it } from 'vitest'
import { strToU8, zipSync } from 'fflate'
import { decodeWorkspaceBin, workspaceKeyFrom } from '@apex/workspace-bin'
import { handle, parseMultipart } from '../edge/src/router'
import { WebhookDispatcher } from '../edge/src/webhooks'
import type { GatewayContext } from '../edge/src/service'
import { MemoryRepository } from './support/memoryRepo'
import { wasmSealer } from './support/sealer'

const KEY_TEXT = 'a'.repeat(64)
const TOKEN = 'machine-token'
const ORIGIN = 'http://127.0.0.1:8090'
const BASE = `${ORIGIN}/api/v1/run/gateway`

/** The gateway stamps its own licence controls into the sealed bin, so compare around them. */
const withoutControls = (document: string) => {
  const parsed = JSON.parse(document)
  delete parsed.manifest.access
  delete parsed.manifest.urls
  return parsed
}

/**
 * The workspace folder an author uploads. The gateway publishes zips only, so a fixture is a zip
 * tree and its body is the base64 envelope ApexKit's UTF-8 re-encoding forces on a binary body.
 */
const bundle = (id: string, version: string) => {
  // The handset refuses a dash in manifest.id, so a fixture id normalises like a slug does.
  const manifestId = id.replace(/-/g, '_')
  return zipSync({
    [`${id}/workspace.json`]: strToU8(
      JSON.stringify({
        format: 'apex.workspace/1',
        id: manifestId,
        title: 'Demo',
        subtitle: 'bundle',
        version,
        cards: { dir: 'tools', order: ['home'] },
        collections: { dir: 'collections', files: [] },
      }),
    ),
    [`${id}/card.json`]: strToU8(JSON.stringify({ card: { type: 'container', items: [] } })),
    [`${id}/tools/home.json`]: strToU8(JSON.stringify({ title: 'Home', body: { type: 'container' } })),
    [`${id}/collections/index.json`]: strToU8('{"collections":[]}'),
  })
}

/** The JSON body a dashboard sends: one base64 zip, the version and the notes. */
const envelope = (archive: Uint8Array, version?: string) =>
  new TextEncoder().encode(
    JSON.stringify({
      bundleBase64: Buffer.from(archive).toString('base64'),
      ...(version ? { version } : {}),
    }),
  )

interface RequestOptions {
  body?: unknown
  raw?: Uint8Array
  headers?: Record<string, string>
  auth?: { id: number; email: string; role: string } | null
}

function request(method: string, path: string, options: RequestOptions = {}) {
  const headers = Object.fromEntries(Object.entries(options.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]))
  const raw = options.raw ?? (options.body === undefined ? undefined : new TextEncoder().encode(JSON.stringify(options.body)))
  return {
    method,
    url: `${ORIGIN}${path}`,
    headers: { get: (name: string) => headers[name.toLowerCase()] ?? null },
    auth: options.auth ?? null,
    json: async () => {
      if (!raw) throw new Error('no body')
      return JSON.parse(new TextDecoder().decode(raw))
    },
    text: async () => (raw ? new TextDecoder().decode(raw) : ''),
    arrayBuffer: async () => (raw ? raw.slice().buffer : new ArrayBuffer(0)),
  }
}

function context(): GatewayContext {
  return {
    repo: new MemoryRepository(),
    webhooks: new WebhookDispatcher({ attempts: 1 }),
    key: workspaceKeyFrom(KEY_TEXT),
    sealer: wasmSealer,
    publicUrl: BASE,
    now: () => new Date('2026-12-18T00:00:00.000Z'),
    env: { baseUrl: 'http://127.0.0.1:8090', adminToken: TOKEN, adminEmails: ['ops@apex.dev'] },
  }
}

const admin = { authorization: `Bearer ${TOKEN}` }
const parse = (reply: { body: unknown }) => JSON.parse(String(reply.body))

async function publish(ctx: GatewayContext, uid: string, version = '1.0.0') {
  await handle(ctx, request('POST', '/api/apps', { body: { uid, name: uid }, headers: admin }))
  const upload = await handle(
    ctx,
    request('POST', `/api/apps/${uid}/schemas?version=${version}`, {
      raw: envelope(bundle(uid, version)),
      headers: { ...admin, 'content-type': 'application/json' },
    }),
  )
  return parse(upload) as { id: string }
}

describe('edge router', () => {
  it('answers health without credentials', async () => {
    const reply = await handle(context(), request('GET', '/api/health'))
    expect(reply.status).toBe(200)
    expect(parse(reply)).toMatchObject({ status: 'ok', runtime: 'apexkit-edge', binKeyConfigured: true })
    expect(reply.headers['access-control-allow-origin']).toBe('*')
  })

  it('gates the app surface on the machine token', async () => {
    const ctx = context()
    const anonymous = await handle(ctx, request('GET', '/api/apps'))
    expect(anonymous.status).toBe(401)
    expect(parse(anonymous).statusMessage).toMatch(/admin token/)

    const signedIn = await handle(ctx, request('GET', '/api/apps', { auth: { id: 1, email: 'ops@apex.dev', role: 'user' } }))
    expect(signedIn.status).toBe(200)
  })

  it('serves nothing until the version is verified, then serves the packed bundle', async () => {
    const ctx = context()
    const schema = await publish(ctx, 'owner-pos')

    const hidden = await handle(ctx, request('GET', '/api/workspaces/owner-pos/index.json'))
    expect(hidden.status).toBe(404)

    const verified = await handle(
      ctx,
      request('POST', `/api/apps/owner-pos/schemas/${schema.id}/verify`, { headers: admin }),
    )
    expect(verified.status).toBe(200)

    const document = await handle(ctx, request('GET', '/api/workspaces/owner-pos/index.json'))
    expect(document.status).toBe(200)
    const packed = JSON.parse(String(document.body))
    expect(packed.format).toBe('apex.workspace.bundle/1')
    expect(packed.manifest).toMatchObject({ id: 'owner_pos', version: '1.0.0' })
    expect(packed.cards.map((card: { name: string }) => card.name)).toEqual(['home'])

    const cached = await handle(
      ctx,
      request('GET', '/api/workspaces/owner-pos/index.json', {
        headers: { 'if-none-match': document.headers.etag },
      }),
    )
    expect(cached.status).toBe(304)

    const bin = await handle(ctx, request('GET', '/api/workspaces/owner-pos/workspace.bin'))
    expect(bin.status).toBe(200)
    const decrypted = await decodeWorkspaceBin(bin.body as Uint8Array, workspaceKeyFrom(KEY_TEXT)!)
    const served = withoutControls(decrypted)
    expect(served.manifest).toMatchObject({ id: 'owner_pos', version: '1.0.0' })
    expect(served.cards.map((card: { name: string }) => card.name)).toEqual(['home'])
    const sealed = JSON.parse(decrypted)
    expect(sealed.manifest.access.workspaceUid).toBe('owner-pos')
    expect(sealed.manifest.urls.updates.slug).toBe('owner-pos')
  })

  it('lists only verified workspaces in the catalogue', async () => {
    const ctx = context()
    const schema = await publish(ctx, 'owner-pos')
    await publish(ctx, 'motorbike')
    await handle(ctx, request('POST', `/api/apps/owner-pos/schemas/${schema.id}/verify`, { headers: admin }))

    const catalogue = parse(await handle(ctx, request('GET', '/api/workspaces')))
    expect(catalogue.workspaces.map((entry: { slug: string }) => entry.slug)).toEqual(['owner-pos'])
    expect(catalogue.workspaces[0].index).toBe(`${BASE}/api/workspaces/owner-pos/index.json`)
  })

  it('accepts a multipart upload from the dashboard', async () => {
    const ctx = context()
    await handle(ctx, request('POST', '/api/apps', { body: { uid: 'kiosk', name: 'Kiosk' }, headers: admin }))

    const boundary = 'apex-boundary'
    const parts = [
      `--${boundary}\r\nContent-Disposition: form-data; name="version"\r\n\r\n2.1.0\r\n`,
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="bundle.zip"\r\n`,
      'Content-Type: application/zip\r\n\r\n',
      Buffer.from(bundle('kiosk', '2.1.0')).toString('base64'),
      `\r\n--${boundary}--\r\n`,
    ].join('')

    const reply = await handle(
      ctx,
      request('POST', '/api/apps/kiosk/schemas', {
        raw: new TextEncoder().encode(parts),
        headers: { ...admin, 'content-type': `multipart/form-data; boundary=${boundary}` },
      }),
    )
    expect(reply.status).toBe(201)
    expect(parse(reply)).toMatchObject({ version: '2.1.0', verified: false })
  })

  it('parses multipart parts without the platform form parser', () => {
    const boundary = 'xyz'
    const body = new TextEncoder().encode(
      `--xyz\r\nContent-Disposition: form-data; name="file"; filename="a.json"\r\n\r\n{"a":1}\r\n--xyz--\r\n`,
    )
    const parts = parseMultipart(body, `multipart/form-data; boundary=${boundary}`)
    expect(parts).toHaveLength(1)
    expect(parts[0]).toMatchObject({ name: 'file', filename: 'a.json' })
    expect(new TextDecoder().decode(parts[0].data)).toBe('{"a":1}')
  })

  it('returns the share document with absolute URLs', async () => {
    const ctx = context()
    const schema = await publish(ctx, 'owner-pos')
    await handle(ctx, request('POST', `/api/apps/owner-pos/schemas/${schema.id}/verify`, { headers: admin }))

    const share = parse(await handle(ctx, request('GET', '/api/workspaces/owner-pos/share')))
    expect(share.url).toBe(`${BASE}/api/workspaces/owner-pos/index.json`)
    expect(String(share.qr)).toMatch(/^<svg/)
  })

  it('signs in through the ApexKit account and reports it back', async () => {
    const ctx = context()
    await ctx.repo.createUser({
      email: 'ops@apex.dev',
      password: 'correct-horse',
      role: 'client',
      metadata: { name: 'Ops' },
    })

    const login = await handle(ctx, request('POST', '/api/auth/login', { body: { email: 'ops@apex.dev', password: 'correct-horse' } }))
    expect(login.status).toBe(200)
    const session = parse(login)
    expect(session.user).toMatchObject({ email: 'ops@apex.dev', role: 'admin' })
    expect(session.token).toMatch(/^token-/)

    const wrong = await handle(ctx, request('POST', '/api/auth/login', { body: { email: 'ops@apex.dev', password: 'nope' } }))
    expect(wrong.status).toBe(401)

    const me = await handle(ctx, request('GET', '/api/auth/me', { auth: { id: 1, email: 'ops@apex.dev', role: 'admin' } }))
    expect(parse(me).user).toMatchObject({ email: 'ops@apex.dev', role: 'admin' })
  })

  it('answers a preflight and an unknown route without a stack trace', async () => {
    const ctx = context()
    const preflight = await handle(ctx, request('OPTIONS', '/api/apps'))
    expect(preflight.status).toBe(204)
    expect(preflight.headers['access-control-allow-methods']).toMatch(/PATCH/)

    const missing = await handle(ctx, request('GET', '/api/nope'))
    expect(missing.status).toBe(404)
    expect(parse(missing)).toMatchObject({ status: 404, statusMessage: 'unknown route "/api/nope"' })
  })
})
