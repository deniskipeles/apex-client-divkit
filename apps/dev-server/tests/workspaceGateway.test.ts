import { createServer, type Server } from 'node:http'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createApp, toNodeListener } from 'h3'
import catalogueRoute from '../server/routes/api/workspaces/index.json.get.ts'
import bundleRoute from '../server/routes/api/workspaces/[id]/index.json.get.ts'
import binRoute from '../server/routes/api/workspaces/[id]/workspace.bin.get.ts'
import shareRoute from '../server/routes/api/workspaces/[id]/share.get.ts'
import {
  workspaceCatalogue,
  workspacePayloadFor,
  workspaceBinFor,
  workspaceBinConfigured,
  requestOrigin,
} from '../server/utils/workspaceGateway.ts'
import {
  decodeWorkspaceBin,
  encodeWorkspaceBin,
  isEncryptedWorkspaceBin,
  workspaceKeyFrom,
  toHex,
} from '../server/utils/workspaceBin.ts'
import { WORKSPACES } from '../workspaces/core/registry.ts'
import { appId, clientId, workspaceKey } from '../server/utils/workspaceIdentity.ts'

const KEY = 'apex-dev-gateway-fixture'

/**
 * The dev APK reads three documents from one base (`<origin>/api/workspaces`): the catalogue,
 * the bundle, and — in a keyed deployment — the `APXW` container. These assertions pin the
 * shapes `DevWorkspaceImport` / `WorkspaceUpdate` decode, so a rename here fails the build
 * instead of a handset import.
 */
describe('workspace gateway payloads', () => {
  it('publishes a catalogue every workspace can be picked from', () => {
    const catalogue = workspaceCatalogue()
    expect(catalogue.count).toBe(WORKSPACES.length)
    expect(catalogue.workspaces.map((w) => w.slug)).toEqual(WORKSPACES.map((w) => w.slug))
    for (const entry of catalogue.workspaces) {
      expect(entry.slug).toMatch(/^[a-z0-9-]+$/)
      expect(entry.manifestId).toMatch(/^[a-z0-9_]{2,40}$/)
      expect(entry.title.length).toBeGreaterThan(0)
      expect(entry.cardCount).toBeGreaterThan(0)
      expect(entry.version.major).toBeGreaterThanOrEqual(1)
      expect(typeof entry.version.minor).toBe('number')
    }
  })

  it('carries the structured version into the manifest, the payload and the catalogue', () => {
    const payload = workspacePayloadFor('owner-pos')!
    const version = payload.meta.version as { major: number; minor: number; patch: number }
    expect(version.major).toBeGreaterThanOrEqual(1)
    expect(version.patch).toBeGreaterThanOrEqual(0)
    // The manifest and the payload are one document: a bump has to reach both.
    expect((payload.manifest as { version: unknown }).version).toEqual(version)
    expect((payload.manifest as { schemaVersion?: string }).schemaVersion).toBeUndefined()
  })

  it('resolves a public workspace key to its workspace', () => {
    const key = workspaceKey('owner_pos', 'test-app-key')
    expect(key).toMatch(/^wskey_[0-9a-f]{32}$/)
    const previous = process.env.APEX_APP_KEY
    process.env.APEX_APP_KEY = 'test-app-key'
    try {
      expect(workspacePayloadFor(key!)?.manifest).toMatchObject({ id: 'owner_pos' })
      expect(workspacePayloadFor('wskey_00000000000000000000000000000000')).toBeUndefined()
    } finally {
      if (previous === undefined) delete process.env.APEX_APP_KEY
      else process.env.APEX_APP_KEY = previous
    }
  })

  it('matches the shared identity vectors', async () => {
    const { readFile } = await import('node:fs/promises')
    const raw = await readFile(
      new URL('../../../packages/contract/fixtures/identity/workspace-identity.json', import.meta.url),
      'utf8'
    )
    const fixture = JSON.parse(raw) as Record<string, string>
    const app = appId(fixture.deviceId, fixture.appKey)
    expect(app).toBe(fixture.appId)
    expect(clientId(app!, fixture.workspaceUid)).toBe(fixture.clientId)
    expect(workspaceKey(fixture.workspaceUid, fixture.appKey)).toBe(fixture.workspaceKey)
  })

  it('derives the same identifiers the handset derives', () => {
    const app = appId('device-1', 'app-key')
    expect(app).toMatch(/^app_[0-9a-f]{32}$/)
    expect(appId('device-1', 'app-key')).toBe(app)
    expect(appId('device-2', 'app-key')).not.toBe(app)
    expect(appId('device-1', '')).toBeNull()
    expect(clientId(app!, 'owner_pos')).toMatch(/^workspace:\/\/[0-9a-f]{32}$/)
    expect(workspaceKey('owner_pos', 'app-key')).toMatch(/^wskey_[0-9a-f]{32}$/)
    // The public key is stable across devices: it never mixes in the device id.
    expect(workspaceKey('owner_pos', 'app-key')).toBe(workspaceKey('owner_pos', 'app-key'))
  })

  it('serves a bundle the Android codec can decode, by slug or manifest id', () => {
    const bySlug = workspacePayloadFor('owner-pos')
    expect(bySlug).toBeDefined()
    expect(bySlug).toEqual(workspacePayloadFor('owner_pos'))
    expect(bySlug?.manifest).toMatchObject({ format: 'apex.workspace/1', id: 'owner_pos' })
    expect(Object.keys(bySlug?.cards ?? {}).sort()).toEqual([...(bySlug?.order ?? [])].sort())
    expect((bySlug?.manifest as { cards: { order: string[] } }).cards.order).toEqual(bySlug?.order)
    expect(bySlug?.hub).toBeTruthy()
    expect(bySlug?.catalog).toBeTruthy()
    expect(Object.keys(bySlug?.collections ?? {}).length).toBeGreaterThan(0)
    expect(workspacePayloadFor('nope')).toBeUndefined()
  })

  it('seals an APXW container the device can decrypt', async () => {
    const key = workspaceKeyFrom(KEY)
    expect(key).not.toBeNull()
    const payload = workspacePayloadFor('owner-pos')!
    const blob = await encodeWorkspaceBin(JSON.stringify(payload), key!)
    expect(isEncryptedWorkspaceBin(blob)).toBe(true)
    expect(new TextDecoder().decode(blob.subarray(0, 4))).toBe('APXW')
    expect(blob[4]).toBe(1)
    const restored = JSON.parse(await decodeWorkspaceBin(blob, key!))
    expect(restored.manifest.id).toBe('owner_pos')
    expect(Object.keys(restored.cards).length).toBe(Object.keys(payload.cards).length)
  })

  it('mirrors WorkspaceCipher.keyFrom for hex, base64 and passphrase keys', () => {
    const hex = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'
    expect(toHex(workspaceKeyFrom(hex)!)).toBe(hex)
    const base64 = Buffer.from(hex, 'hex').toString('base64')
    expect(base64).toMatch(/^[A-Za-z0-9+/]{43}=$/)
    expect(toHex(workspaceKeyFrom(base64)!)).toBe(hex)
    expect(workspaceKeyFrom('short passphrase')?.length).toBe(32)
    expect(workspaceKeyFrom('   ')).toBeNull()
  })

  it('only publishes workspace.bin when a key is configured', async () => {
    expect(workspaceBinConfigured('')).toBe(false)
    expect(await workspaceBinFor('owner-pos', '')).toBeNull()
    expect(await workspaceBinFor('nope', KEY)).toBeNull()
    expect(workspaceBinConfigured(KEY)).toBe(true)
    expect(isEncryptedWorkspaceBin((await workspaceBinFor('owner-pos', KEY))!)).toBe(true)
  })

  it('stamps a per-request licence into the sealed manifest', async () => {
    const key = workspaceKeyFrom(KEY)!
    const plain = await decodeWorkspaceBin((await workspaceBinFor('owner-pos', KEY))!, key)
    const manifest = JSON.parse(plain).manifest
    // A shipped workspace is open by default; nothing is injected unless the caller asks.
    expect(manifest.access).toBeUndefined()

    const licensed = await decodeWorkspaceBin(
      (await workspaceBinFor('owner-pos', KEY, { ttlDays: 1, pinnedAppIds: ['app_abc', 'app_def'] }))!,
      key,
    )
    const access = JSON.parse(licensed).manifest.access
    expect(access.ttlDays).toBe(1)
    expect(access.pinnedAppIds).toEqual(['app_abc', 'app_def'])
    expect(typeof access.issuedAt).toBe('number')
  })
})

describe('workspace gateway routes', () => {
  let server: Server
  let base = ''

  beforeAll(async () => {
    // h3's `app.use()` only matches static paths, so the route params are supplied the way the
    // Nitro router supplies them.
    const app = createApp()
    const mount = (path: string, id: string, handler: typeof catalogueRoute) =>
      app.use(path, (event) => {
        event.context.params = { id }
        return handler(event)
      })
    app.use('/api/workspaces/index.json', catalogueRoute)
    mount('/api/workspaces/owner-pos/index.json', 'owner-pos', bundleRoute)
    mount('/api/workspaces/ghost/index.json', 'ghost', bundleRoute)
    mount('/api/workspaces/owner-pos/workspace.bin', 'owner-pos', binRoute)
    mount('/api/workspaces/owner-pos/share', 'owner-pos', shareRoute)
    server = createServer(toNodeListener(app))
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const address = server.address()
    base = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`
  })

  afterAll(async () => {
    delete process.env.APEX_WORKSPACE_KEY
    await new Promise<void>((resolve) => server.close(() => resolve()))
  })

  it('answers the catalogue at <base>/index.json', async () => {
    const res = await fetch(`${base}/api/workspaces/index.json`)
    expect(res.status).toBe(200)
    expect(res.headers.get('access-control-allow-origin')).toBe('*')
    const body = (await res.json()) as { workspaces: Array<{ slug: string; title: string }> }
    expect(body.workspaces.some((entry) => entry.slug === 'owner-pos')).toBe(true)
  })

  it('answers a bundle at <base>/<slug>/index.json', async () => {
    const res = await fetch(`${base}/api/workspaces/owner-pos/index.json`)
    expect(res.status).toBe(200)
    const body = (await res.json()) as { manifest: { id: string }; cards: Record<string, unknown> }
    expect(body.manifest.id).toBe('owner_pos')
    expect(Object.keys(body.cards).length).toBeGreaterThan(0)
  })

  it('404s an unknown slug instead of an empty bundle', async () => {
    const res = await fetch(`${base}/api/workspaces/ghost/index.json`)
    expect(res.status).toBe(404)
  })

  it('serves the APXW container once a key is configured', async () => {
    process.env.APEX_WORKSPACE_KEY = KEY
    const res = await fetch(`${base}/api/workspaces/owner-pos/workspace.bin`)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toContain('application/octet-stream')
    const blob = Buffer.from(await res.arrayBuffer())
    expect(isEncryptedWorkspaceBin(blob)).toBe(true)
    const bundle = JSON.parse(await decodeWorkspaceBin(blob, workspaceKeyFrom(KEY)!))
    expect(bundle.manifest.id).toBe('owner_pos')
  })

  it('404s workspace.bin in a plaintext deployment so the app falls back to index.json', async () => {
    delete process.env.APEX_WORKSPACE_KEY
    const res = await fetch(`${base}/api/workspaces/owner-pos/workspace.bin`)
    expect(res.status).toBe(404)
  })

  it('encodes a share link the dev APK can scan', async () => {
    const res = await fetch(`${base}/api/workspaces/owner-pos/share`, {
      headers: { 'x-forwarded-host': 'workstation.local:3000', 'x-forwarded-proto': 'http' },
    })
    expect(res.status).toBe(200)
    const body = (await res.json()) as { url: string; qr: { svg: string; dataUrl: string } }
    expect(body.url).toBe('http://workstation.local:3000/api/workspaces/owner-pos/index.json')
    expect(body.qr.svg.startsWith('<svg')).toBe(true)
    expect(body.qr.dataUrl.startsWith('data:image/svg+xml')).toBe(true)
  })

  it('derives the share origin from the Host header when no proxy sets one', () => {
    const event = { node: { req: { headers: { host: '10.0.2.2:3000' } }, res: {} } }
    expect(requestOrigin(event as never)).toBe('http://10.0.2.2:3000')
  })
})
