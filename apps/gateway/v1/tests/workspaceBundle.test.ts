import { strToU8, unzipSync, zipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import {
  WorkspaceBundleError,
  decodeUploadEnvelope,
  decodeBase64,
  injectWorkspaceControls,
  isZip,
  packWorkspaceUpload,
} from '../../shared/workspace-bundle'

const encoder = new TextEncoder()

/** The shipped tree shape: one folder, a manifest, the hub, tool cards and collections. */
function tree(overrides: Record<string, string | Uint8Array> = {}, root = 'owner-pos') {
  const files: Record<string, string> = {
    'workspace.json': JSON.stringify({
      format: 'apex.workspace/1',
      id: 'owner_pos',
      title: 'APEX Owner',
      version: { major: 1, minor: 7, patch: 0 },
      cards: { dir: 'tools', order: ['owner_pos', 'owner_sales'] },
      collections: { dir: 'collections', files: ['inventory.json', 'orders.json'] },
      access: { allowPeerShare: false },
    }),
    'card.json': JSON.stringify({ card: { log_id: 'owner_hub', items: [] } }),
    'tool_catalog.json': JSON.stringify({ tools: [] }),
    'tools/owner_pos.json': JSON.stringify({ title: 'POS', body: { type: 'container' } }),
    'tools/owner_sales.json': JSON.stringify({ title: 'Sales', body: { type: 'container' } }),
    'collections/index.json': JSON.stringify({ collections: ['inventory.json', 'orders.json'] }),
    'collections/inventory.json': JSON.stringify({ name: 'inventory', fields: [] }),
    'collections/orders.json': JSON.stringify({ name: 'orders', fields: [] }),
  }
  const archive: Record<string, Uint8Array> = {}
  for (const [path, body] of Object.entries({ ...files, ...overrides })) {
    archive[root ? `${root}/${path}` : path] =
      typeof body === 'string' ? strToU8(body) : (body as Uint8Array)
  }
  return zipSync(archive)
}

const pack = (bytes: Uint8Array) => packWorkspaceUpload(bytes, unzipSync)

describe('licence injection', () => {
  const document = (id: string) =>
    JSON.stringify({ manifest: { format: 'apex.workspace/1', id, title: 'Demo' }, hub: {}, cards: [] })

  it('stamps the app row identity when the handset accepts it', () => {
    const controlled = JSON.parse(
      injectWorkspaceControls(document('authored_id'), { uid: 'owner-pos', manifestId: 'owner_pos' }),
    )
    expect(controlled.manifest.id).toBe('owner_pos')
    expect(controlled.manifest.access.workspaceUid).toBe('owner-pos')
  })

  it('leaves the authored id when the row carries one the handset refuses', () => {
    // A legacy dashed manifest id would make `validateManifest` reject the whole bundle.
    const controlled = JSON.parse(
      injectWorkspaceControls(document('authored_id'), { uid: 'owner-pos', manifestId: 'owner-pos' }),
    )
    expect(controlled.manifest.id).toBe('authored_id')
  })
})

describe('workspace bundle packing', () => {
  it('refuses a manifest the handset would reject, at upload time', async () => {
    // `WorkspaceBundleCodec.validateManifest` refuses these, so they are a 422 here rather than a
    // published version that answers "Scan failed" on every phone.
    for (const manifest of [
      { id: 'Owner Pos', title: 'APEX Owner' },
      { id: 'owner-pos', title: 'APEX Owner' },
      { id: 'x', title: 'APEX Owner' },
      { id: 'owner_pos', title: 'APEX Owner', format: 'apex-workspace/1' },
      { id: 'owner_pos', title: 'APEX Owner', capabilities: 'scanner' },
    ]) {
      const bytes = tree({ 'workspace.json': JSON.stringify(manifest) })
      await expect(pack(bytes)).rejects.toThrow(/invalid/)
    }
  })

  it('recognises the zip magic and packs the folder into one document', async () => {
    const bytes = tree()
    expect(isZip(bytes)).toBe(true)

    const packed = await pack(bytes)
    const document = JSON.parse(packed.document)

    expect(packed.structure.root).toBe('owner-pos')
    expect(packed.structure.manifestId).toBe('owner_pos')
    expect(packed.structure.title).toBe('APEX Owner')
    expect(packed.structure.version).toBe('1.7.0')
    expect(packed.structure.hub).toBe('card.json')
    expect(packed.structure.cards).toEqual(['owner_pos', 'owner_sales'])
    expect(packed.structure.collections).toEqual(['inventory', 'orders'])
    expect(packed.structure.errors).toEqual([])

    expect(document.format).toBe('apex.workspace.bundle/1')
    expect(document.manifest.id).toBe('owner_pos')
    expect(document.cards.map((card: { name: string }) => card.name)).toEqual(['owner_pos', 'owner_sales'])
    expect(document.collections.map((collection: { name: string }) => collection.name)).toEqual([
      'inventory',
      'orders',
    ])
    expect(document.catalog).toEqual({ tools: [] })
  })

  it('packs a zip whose entries sit at the archive root', async () => {
    const packed = await pack(tree({}, ''))
    expect(packed.structure.root).toBeNull()
    expect(packed.structure.cards).toHaveLength(2)
  })

  it('refuses a tree with a missing card, and says which file', async () => {
    const broken = zipSync({
      'owner-pos/workspace.json': strToU8(
        JSON.stringify({
          id: 'owner_pos',
          cards: { order: ['owner_pos', 'missing'] },
        }),
      ),
      'owner-pos/card.json': strToU8('{"card":{}}'),
      'owner-pos/tools/owner_pos.json': strToU8('{}'),
    })
    const failure = await pack(broken).catch((error) => error)
    expect(failure).toBeInstanceOf(WorkspaceBundleError)
    expect(failure.issues).toContain('missing card tools/missing.json')
  })

  it('refuses a zip with no workspace.json', async () => {
    const bytes = zipSync({ 'owner-pos/card.json': strToU8('{}') })
    await expect(pack(bytes)).rejects.toThrow(/no workspace\.json/)
  })

  it('refuses invalid JSON instead of shipping an unreadable card', async () => {
    const bytes = tree({ 'tools/owner_pos.json': '{ not json' })
    const failure = await pack(bytes).catch((error) => error)
    expect(failure).toBeInstanceOf(WorkspaceBundleError)
    expect(failure.issues.join('\n')).toMatch(/tools\/owner_pos\.json is not valid JSON/)
  })

  it('refuses an entry outside the archive root', async () => {
    const bytes = zipSync({
      'owner-pos/workspace.json': strToU8('{"id":"owner_pos"}'),
      '../evil.json': strToU8('{}'),
    })
    const failure = await pack(bytes).catch((error) => error)
    expect(failure).toBeInstanceOf(WorkspaceBundleError)
    expect(failure.issues).toContain('../evil.json is outside the archive root')
  })

  it('refuses a single JSON document: only the folder zip can be scanned', async () => {
    const document = JSON.stringify({
      manifest: { id: 'owner_pos', version: '1.0.0' },
      hub: { card: { log_id: 'hub' } },
      cards: [],
      collections: [],
    })
    const failure = await pack(encoder.encode(document)).catch((error) => error)
    expect(failure).toBeInstanceOf(WorkspaceBundleError)
    expect(failure.message).toMatch(/\.zip/)
    expect(failure.issues.join(' ')).toMatch(/not accepted/)
  })

  it('refuses a zip that holds only a packed index.json', async () => {
    const packed = JSON.stringify({
      format: 'apex.workspace.bundle/1',
      manifest: { id: 'owner_pos' },
      hub: { card: {} },
      cards: [],
      collections: [],
    })
    const failure = await pack(zipSync({ 'index.json': strToU8(packed) })).catch((error) => error)
    expect(failure).toBeInstanceOf(WorkspaceBundleError)
    expect(failure.message).toMatch(/no workspace\.json/)
    expect(failure.issues.join(' ')).toMatch(/zip the workspace folder itself/)
  })
})

describe('gateway controls', () => {
  const document = JSON.stringify({
    manifest: { id: 'claimed_id', access: { allowPeerShare: false, expiresAt: '2999-01-01T00:00:00Z' } },
    hub: { card: {} },
  })

  it('stamps expiry, plan, identity and the update base from the gateway', () => {
    const controlled = JSON.parse(
      injectWorkspaceControls(document, {
        uid: 'owner-pos',
        manifestId: 'owner_pos',
        expiresAt: '2027-01-01T00:00:00Z',
        plan: 'standard',
        issuedAt: '2026-12-22T00:00:00Z',
        baseUrl: 'https://gateway.example/api/workspaces',
        slug: 'owner-pos',
      }),
    )

    expect(controlled.manifest.id).toBe('owner_pos')
    expect(controlled.manifest.access).toEqual({
      issuedAt: '2026-12-22T00:00:00Z',
      workspaceUid: 'owner-pos',
      expiresAt: '2027-01-01T00:00:00Z',
      plan: 'standard',
      allowPeerShare: false,
    })
    expect(controlled.manifest.urls.updates).toEqual({
      baseUrl: 'https://gateway.example/api/workspaces',
      slug: 'owner-pos',
    })
  })

  it('leaves a document with no manifest untouched', () => {
    const bare = JSON.stringify({ hello: 'world' })
    expect(injectWorkspaceControls(bare, { uid: 'x' })).toBe(bare)
  })
})

describe('decodeUploadEnvelope', () => {
  const archive = tree()
  const base64 = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64')

  it('decodes a base64 zip envelope and its version fields', () => {
    const body = encoder.encode(
      JSON.stringify({ bundleBase64: base64(archive), version: '1.2.0', notes: 'zip cut' }),
    )
    const envelope = decodeUploadEnvelope(body, 'application/json')
    expect(envelope.bytes).toEqual(archive)
    expect(envelope.version).toBe('1.2.0')
    expect(envelope.notes).toBe('zip cut')
  })

  it('decodes a bare base64 text body', () => {
    const envelope = decodeUploadEnvelope(encoder.encode(base64(archive)), 'text/plain')
    expect(envelope.bytes).toEqual(archive)
  })

  it('passes a zip body straight through', () => {
    expect(decodeUploadEnvelope(archive).bytes).toEqual(archive)
  })

  it('leaves a packed document for the legacy path', () => {
    const document = encoder.encode(JSON.stringify({ manifest: { id: 'owner_pos' }, hub: {}, cards: [] }))
    const envelope = decodeUploadEnvelope(document, 'application/json')
    expect(envelope.bytes).toEqual(document)
    expect(envelope.version).toBeNull()
  })

  it('refuses a base64 value that is not a zip', () => {
    const body = encoder.encode(JSON.stringify({ bundleBase64: base64(strToU8('{"a":1}')) }))
    expect(() => decodeUploadEnvelope(body, 'application/json')).toThrow(WorkspaceBundleError)
  })

  it('round-trips every byte value through base64', () => {
    const all = new Uint8Array(256).map((_, index) => index)
    expect(decodeBase64(base64(all))).toEqual(all)
  })
})

describe('a corrupted binary upload', () => {
  it('explains the base64 requirement instead of a parse failure', async () => {
    // What ApexKit hands the function for a raw zip: every non-UTF-8 byte became U+FFFD.
    const corrupted = encoder.encode('PK\u0003\u0004\ufffd\ufffd\ufffd')
    await expect(packWorkspaceUpload(corrupted, unzipSync)).rejects.toThrow(/base64/)
  })
})
