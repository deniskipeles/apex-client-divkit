import { beforeEach, describe, expect, it } from 'vitest'
import { workspaceKeyFrom, decodeWorkspaceBin } from '@apex/workspace-bin'
import { WebhookDispatcher } from '../edge/src/webhooks'
import { MemoryRepository } from './support/memoryRepo'
import { wasmSealer } from './support/sealer'
import {
  createAppRecord,
  listApps,
  publishSchema,
  rejectSchema,
  resolvePublished,
  verifySchema,
  workspaceBin,
  workspaceCatalogue,
  workspaceDocument,
  deleteSchema,
  appDetail,
  versionOf,
  type GatewayContext,
} from '../edge/src/service'

const KEY_TEXT = 'a'.repeat(64)
/** The gateway stamps its own licence controls into the sealed bin, so compare around them. */
const withoutControls = (document: string) => {
  const parsed = JSON.parse(document)
  delete parsed.manifest.access
  delete parsed.manifest.urls
  return parsed
}
const bundle = (id: string, version: string) =>
  Buffer.from(
    JSON.stringify({
      format: 'apex-workspace/1',
      manifest: { id, title: 'Demo', subtitle: 'bundle', version },
      hub: { card: { type: 'container', items: [] } },
      cards: [],
      collections: [],
      icons: {},
    }),
    'utf8',
  )

function context(): GatewayContext {
  return {
    repo: new MemoryRepository(),
    webhooks: new WebhookDispatcher({ attempts: 1 }),
    key: workspaceKeyFrom(KEY_TEXT),
    sealer: wasmSealer,
    now: () => new Date('2026-12-14T00:00:00.000Z'),
  }
}

describe('publish → verify → serve', () => {
  let ctx: GatewayContext

  beforeEach(() => {
    ctx = context()
  })

  it('keeps an uploaded version unreachable until it is verified', async () => {
    const created = await createAppRecord(ctx, { uid: 'owner-pos', name: 'Owner POS' })
    await created.notify()
    const { schema } = await publishSchema(ctx, 'owner-pos', {
      bytes: bundle('owner_pos', '1.0.0'),
      version: '1.0.0',
    })

    expect(schema.verified).toBe(false)
    await expect(resolvePublished(ctx, 'owner-pos')).rejects.toMatchObject({ statusCode: 404 })
    await expect(workspaceDocument(ctx, 'owner-pos')).rejects.toMatchObject({ statusCode: 404 })
    await expect(workspaceBin(ctx, 'owner-pos')).rejects.toMatchObject({ statusCode: 404 })

    const published = await verifySchema(ctx, 'owner-pos', schema.id)
    expect(published.app.version).toBe('1.0.0')
    expect(published.app.verified).toBe(true)

    const document = await workspaceDocument(ctx, 'owner-pos')
    expect(JSON.parse(document.text).manifest.version).toBe('1.0.0')

    const bin = await workspaceBin(ctx, 'owner-pos')
    expect(new TextDecoder().decode(bin.bin.subarray(0, 4))).toBe('APXW')
    const decrypted = await decodeWorkspaceBin(bin.bin, workspaceKeyFrom(KEY_TEXT)!)
    const parsed = JSON.parse(decrypted)
    expect(withoutControls(decrypted)).toEqual(JSON.parse(bundle('owner_pos', '1.0.0').toString('utf8')))
    expect(parsed.manifest.access.workspaceUid).toBe('owner-pos')
    expect(parsed.manifest.access.expiresAt ?? null).toBe(bin.app.expiresAt)
    expect(parsed.manifest.urls.updates.slug).toBe('owner-pos')
  })

  it('records manifest.id so the handset id resolves as well as the slug', async () => {
    await createAppRecord(ctx, { uid: 'owner-pos', name: 'Owner POS' })
    const { schema } = await publishSchema(ctx, 'owner-pos', {
      bytes: bundle('owner_pos', '1.0.0'),
      version: '1.0.0',
    })
    await verifySchema(ctx, 'owner-pos', schema.id)

    const bySlug = await resolvePublished(ctx, 'owner-pos')
    const byManifest = await resolvePublished(ctx, 'owner_pos')
    expect(bySlug.app.uid).toBe(byManifest.app.uid)
  })

  it('refuses a duplicate version and a published delete', async () => {
    await createAppRecord(ctx, { uid: 'owner-pos', name: 'Owner POS' })
    const { schema } = await publishSchema(ctx, 'owner-pos', {
      bytes: bundle('owner_pos', '1.0.0'),
      version: '1.0.0',
    })
    await expect(
      publishSchema(ctx, 'owner-pos', { bytes: bundle('owner_pos', '1.0.0'), version: '1.0.0' }),
    ).rejects.toMatchObject({ statusCode: 409 })

    await verifySchema(ctx, 'owner-pos', schema.id)
    await expect(deleteSchema(ctx, 'owner-pos', schema.id)).rejects.toMatchObject({ statusCode: 409 })
  })

  it('takes the workspace offline when the published version is rejected', async () => {
    await createAppRecord(ctx, { uid: 'owner-pos', name: 'Owner POS' })
    const { schema } = await publishSchema(ctx, 'owner-pos', {
      bytes: bundle('owner_pos', '1.0.0'),
      version: '1.0.0',
    })
    await verifySchema(ctx, 'owner-pos', schema.id)
    const rejected = await rejectSchema(ctx, 'owner-pos', schema.id, 'regression')
    expect(rejected.unpublished).toBe(true)
    await expect(workspaceBin(ctx, 'owner-pos')).rejects.toMatchObject({ statusCode: 404 })

    const detail = await appDetail(ctx, 'owner-pos')
    expect(detail.app.verified).toBe(false)
    expect(detail.app.version).toBeNull()
  })

  it('publishes only verified apps in the catalogue', async () => {
    await createAppRecord(ctx, { uid: 'alpha', name: 'Alpha' })
    await createAppRecord(ctx, { uid: 'beta', name: 'Beta' })
    const alpha = await publishSchema(ctx, 'alpha', { bytes: bundle('alpha', '2.0.0'), version: '2.0.0' })
    await verifySchema(ctx, 'alpha', alpha.schema.id)
    await publishSchema(ctx, 'beta', { bytes: bundle('beta', '1.0.0'), version: '1.0.0' })

    const catalogue = await workspaceCatalogue(ctx)
    expect(catalogue.count).toBe(1)
    expect(catalogue.workspaces[0]).toMatchObject({
      slug: 'alpha',
      manifestId: 'alpha',
      version: '2.0.0',
      index: '/api/workspaces/alpha/index.json',
      bin: '/api/workspaces/alpha/workspace.bin',
    })

    const apps = await listApps(ctx)
    expect(apps.apps.find((app) => app.uid === 'beta')?.schemaCount).toBe(1)
  })

  it('seals with the app key when one is set, falling back to the gateway key', async () => {
    const appKey = 'b'.repeat(64)
    await createAppRecord(ctx, { uid: 'custom', name: 'Custom', workspaceKey: appKey })
    const { schema } = await publishSchema(ctx, 'custom', { bytes: bundle('custom', '1.0.0'), version: '1.0.0' })
    await verifySchema(ctx, 'custom', schema.id)

    const { bin } = await workspaceBin(ctx, 'custom')
    await expect(decodeWorkspaceBin(bin, workspaceKeyFrom(KEY_TEXT)!)).rejects.toThrow()
    expect(JSON.parse(await decodeWorkspaceBin(bin, workspaceKeyFrom(appKey)!)).manifest.id).toBe('custom')
  })

  it('refuses to seal without any key configured', async () => {
    const noKey: GatewayContext = { ...context(), key: null }
    await createAppRecord(noKey, { uid: 'nokey', name: 'No key' })
    const { schema } = await publishSchema(noKey, 'nokey', { bytes: bundle('nokey', '1.0.0'), version: '1.0.0' })
    await verifySchema(noKey, 'nokey', schema.id)
    await expect(workspaceBin(noKey, 'nokey')).rejects.toMatchObject({ statusCode: 404 })
  })

  it('validates the uploaded document', async () => {
    await createAppRecord(ctx, { uid: 'strict', name: 'Strict' })
    await expect(
      publishSchema(ctx, 'strict', { bytes: Buffer.from('not json'), version: '1.0.0' }),
    ).rejects.toMatchObject({ statusCode: 422 })
    await expect(
      publishSchema(ctx, 'strict', { bytes: Buffer.from('[1,2]'), version: '1.0.0' }),
    ).rejects.toMatchObject({ statusCode: 422 })
    await expect(
      publishSchema(ctx, 'strict', { bytes: bundle('strict', '1.0.0'), version: 'bad version!' }),
    ).rejects.toMatchObject({ statusCode: 422 })
  })

  it('derives the version from the dev-server bundle when the upload omits one', async () => {
    await createAppRecord(ctx, { uid: 'derived', name: 'Derived' })
    const document = {
      meta: { slug: 'derived', manifestId: 'derived_ws', version: { major: 1, minor: 7, patch: 0 } },
      manifest: { format: 'apex.workspace/1', id: 'derived_ws', title: 'Derived' },
      hub: { card: { type: 'container', items: [] } },
    }
    expect(versionOf(document)).toBe('1.7.0')
    expect(versionOf({ manifest: { version: '2.0.0' } })).toBe('2.0.0')
    expect(versionOf({})).toBeNull()

    const { schema } = await publishSchema(ctx, 'derived', {
      bytes: Buffer.from(JSON.stringify(document), 'utf8'),
      version: '',
    })
    expect(schema.version).toBe('1.7.0')

    await verifySchema(ctx, 'derived', schema.id)
    const byManifest = await resolvePublished(ctx, 'derived_ws')
    expect(byManifest.app.uid).toBe('derived')
  })

  it('rejects invalid app ids', async () => {
    await expect(createAppRecord(ctx, { uid: 'Bad Uid' })).rejects.toMatchObject({ statusCode: 422 })
    await expect(createAppRecord(ctx, { uid: 'x' })).rejects.toMatchObject({ statusCode: 422 })
  })
})
