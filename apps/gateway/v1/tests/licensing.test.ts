import { beforeEach, describe, expect, it } from 'vitest'
import { strToU8, zipSync } from 'fflate'
import { workspaceKeyFrom } from '@apex/workspace-bin'
import { WebhookDispatcher } from '../edge/src/webhooks'
import { MemoryRepository } from './support/memoryRepo'
import { wasmSealer } from './support/sealer'
import { bearer, requireAdminAccess, sessionUser } from '../edge/src/session'
import { roleFor, sessionUserFrom } from '../edge/src/auth'
import {
  allRequests,
  appStatus,
  decideRequest,
  listApps,
  publishSchema,
  requestsFor,
  setAppLicense,
  submitRequest,
  verifySchema,
  workspaceBin,
  workspaceCatalogue,
  workspaceDocument,
  type GatewayContext,
} from '../edge/src/service'

const KEY_TEXT = 'a'.repeat(64)
/** The workspace folder an author uploads; the gateway publishes zips only. */
const bundle = (id: string, version: string) => {
  // The handset refuses a dash in manifest.id, so a fixture id normalises like a slug does.
  const manifestId = id.replace(/-/g, '_')
  return Buffer.from(
    zipSync({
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
    }),
  )
}

function context(now = new Date('2026-12-14T00:00:00.000Z')): GatewayContext {
  return {
    repo: new MemoryRepository(),
    webhooks: new WebhookDispatcher({ attempts: 1 }),
    key: workspaceKeyFrom(KEY_TEXT),
    sealer: wasmSealer,
    now: () => now,
    env: {
      baseUrl: 'http://127.0.0.1:8090',
      adminToken: 'token',
      adminEmails: ['ops@apex.dev'],
    },
  }
}

async function published(ctx: GatewayContext, uid: string) {
  await ctx.repo.createApp({ uid, name: uid, description: '' })
  const { schema } = await publishSchema(ctx, uid, { bytes: bundle(uid, '1.0.0'), version: '1.0.0' })
  return verifySchema(ctx, uid, schema.id)
}

describe('licensing', () => {
  let ctx: GatewayContext

  beforeEach(() => {
    ctx = context()
  })

  it('derives the status from verification, expiry and revocation', () => {
    const base = {
      id: '1',
      uid: 'a',
      name: 'A',
      description: '',
      version: null,
      schemaId: null,
      manifestId: null,
      workspaceKey: null,
      ownerId: null,
      ownerEmail: null,
      expiresAt: null,
      revoked: false,
      plan: 'standard',
      publishedAt: null,
      createdAt: '',
      updatedAt: '',
      webhooks: [],
      webhookLog: [],
    }
    const now = new Date('2026-12-14T00:00:00.000Z')
    expect(appStatus({ ...base, verified: false }, now)).toBe('draft')
    expect(appStatus({ ...base, verified: true }, now)).toBe('active')
    expect(appStatus({ ...base, verified: true, expiresAt: '2026-12-01T00:00:00.000Z' }, now)).toBe('expired')
    expect(appStatus({ ...base, verified: true, revoked: true }, now)).toBe('revoked')
  })

  it('refuses to serve an expired workspace and hides it from the catalogue', async () => {
    await published(ctx, 'owner-pos')
    expect((await workspaceCatalogue(ctx)).workspaces).toHaveLength(1)

    await setAppLicense(ctx, 'owner-pos', { expiresAt: '2026-12-01' })
    await expect(workspaceDocument(ctx, 'owner-pos')).rejects.toMatchObject({ statusCode: 410 })
    await expect(workspaceBin(ctx, 'owner-pos')).rejects.toMatchObject({ statusCode: 410 })
    expect((await workspaceCatalogue(ctx)).workspaces).toHaveLength(0)
  })

  it('refuses a revoked workspace with 403 and restores it when un-revoked', async () => {
    await published(ctx, 'owner-pos')
    await setAppLicense(ctx, 'owner-pos', { revoked: true })
    await expect(workspaceDocument(ctx, 'owner-pos')).rejects.toMatchObject({ statusCode: 403 })

    await setAppLicense(ctx, 'owner-pos', { revoked: false })
    expect((await workspaceDocument(ctx, 'owner-pos')).text).toContain('"version":"1.0.0"')
  })

  it('records the owner so the dashboard can list their workspaces', async () => {
    await published(ctx, 'owner-pos')
    const { app } = await setAppLicense(ctx, 'owner-pos', {
      ownerId: '42',
      ownerEmail: 'Client@Example.com',
      plan: 'pro',
      expiresAt: '2027-06-30',
    })
    expect(app.ownerEmail).toBe('client@example.com')
    expect(app.plan).toBe('pro')
    expect(app.status).toBe('active')
  })

  it('starts a licence when a request is approved', async () => {
    const { request } = await submitRequest(ctx, { id: '7', email: 'client@example.com' }, {
      name: 'Acme POS',
      slug: 'acme-pos',
      description: 'tills',
      platform: 'android',
    })
    expect(request.status).toBe('pending')

    const decided = await decideRequest(ctx, request.id, { status: 'approved', note: 'ok' })
    expect(decided.app?.uid).toBe('acme-pos')
    expect(decided.app?.ownerEmail).toBe('client@example.com')
    expect(decided.app?.expiresAt).toBe('2027-01-13T00:00:00.000Z')

    const listed = (await listApps(ctx)).apps.find((app) => app.uid === 'acme-pos')
    expect(listed?.status).toBe('draft')
    expect((await requestsFor(ctx, { id: '7' })).requests[0]?.status).toBe('approved')
    expect((await allRequests(ctx)).count).toBe(1)
  })

  it('rejects a second pending request and a taken slug', async () => {
    await submitRequest(ctx, { id: '7', email: 'client@example.com' }, { name: 'Acme', slug: 'acme' })
    await expect(
      submitRequest(ctx, { id: '7', email: 'client@example.com' }, { name: 'Other', slug: 'other' }),
    ).rejects.toMatchObject({ statusCode: 409 })

    await expect(
      submitRequest(ctx, { id: '8', email: 'second@example.com' }, { name: 'Acme', slug: 'acme' }),
    ).rejects.toMatchObject({ statusCode: 409 })
  })

  it('refuses to decide a request twice', async () => {
    const { request } = await submitRequest(ctx, { id: '7', email: 'client@example.com' }, {
      name: 'Acme',
      slug: 'acme',
    })
    await decideRequest(ctx, request.id, { status: 'rejected' })
    await expect(decideRequest(ctx, request.id, { status: 'approved' })).rejects.toMatchObject({
      statusCode: 409,
    })
  })
})

describe('sessions', () => {
  const request = (headers: Record<string, string> = {}, auth: unknown = null) => ({
    headers: { get: (name: string) => headers[name.toLowerCase()] ?? null },
    auth: auth as { id?: unknown; email?: unknown; role?: unknown } | null,
  })

  it('reads the identity ApexKit already verified', () => {
    expect(sessionUser(request({}, { id: 7, email: 'a@b.co', role: 'user' }))).toMatchObject({
      id: '7',
      email: 'a@b.co',
      role: 'client',
    })
    expect(sessionUser(request())).toBeNull()
    expect(bearer(request({ authorization: 'Bearer abc' }))).toBe('abc')
  })

  it('accepts the machine token, an admin account, and nothing else', () => {
    const ctx = context()
    expect(requireAdminAccess(ctx, request({ authorization: 'Bearer token' }))).toBeNull()
    expect(
      requireAdminAccess(ctx, request({}, { id: 1, email: 'admin@apex.local', role: 'admin' })),
    ).toMatchObject({ role: 'admin' })
    expect(() => requireAdminAccess(ctx, request({}, { id: 2, email: 'u@apex.local', role: 'user' }))).toThrow(
      /administrator access required/,
    )
    expect(() => requireAdminAccess(ctx, request())).toThrow(/admin token or an admin session/)
  })

  it('promotes configured emails and ApexKit admins only', () => {
    const ctx = context()
    expect(roleFor(ctx, 'ops@apex.dev')).toBe('admin')
    expect(roleFor(ctx, 'someone@apex.dev', 'admin')).toBe('admin')
    expect(roleFor(ctx, 'someone@apex.dev', 'user')).toBe('client')
    expect(
      sessionUserFrom(ctx, {
        id: '1',
        email: 'Ops@Apex.dev',
        role: 'user',
        metadata: { name: 'Ops' },
        createdAt: null,
      }),
    ).toMatchObject({ role: 'admin', name: 'Ops' })
  })
})
