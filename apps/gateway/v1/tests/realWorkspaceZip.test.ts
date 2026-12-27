import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { unzipSync, zipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import { decodeWorkspaceBin, encodeWorkspaceBin, workspaceKeyFrom } from '@apex/workspace-bin'
import { injectWorkspaceControls, packWorkspaceUpload } from '../../shared/workspace-bundle'

/** The dev-server bundles are the only committed copy of a workspace tree. */
const WORKSPACES = join(__dirname, '..', '..', '..', 'dev-server', 'client', 'public', 'workspaces')

function slugFixtures(): string[] {
  return readdirSync(WORKSPACES).filter((name) => statSync(join(WORKSPACES, name)).isDirectory())
}

/** Zips a committed workspace folder the way an author would: one top-level directory. */
function zipFolder(root: string, slug: string): Uint8Array {
  const folder = join(root, slug)
  const archive: Record<string, Uint8Array> = {}
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name)
      if (entry.isDirectory()) walk(full)
      else archive[`${slug}/${relative(folder, full).split(sep).join('/')}`] = new Uint8Array(readFileSync(full))
    }
  }
  walk(folder)
  return zipSync(archive)
}

describe('a shipped workspace folder zipped for the gateway', () => {
  const slugs = slugFixtures()

  it('has bundles to scan', () => {
    expect(slugs.length).toBeGreaterThan(0)
  })

  it.each(slugs)('packs %s with no structural issue', async (slug) => {
    const { document, structure } = await packWorkspaceUpload(zipFolder(WORKSPACES, slug), unzipSync)

    expect(structure.errors).toEqual([])
    expect(structure.source).toBe('zip')
    expect(structure.root).toBe(slug)
    expect(structure.manifestId).toBeTruthy()
    expect(structure.hub).toBe('card.json')
    expect(structure.cards.length).toBeGreaterThan(0)
    toPacked(document)
  })
})

describe('controls injected into a shipped bundle', () => {
  it('replaces the licence the archive claims with the gateway row', async () => {
    const slug = slugFixtures()[0]!
    const { document } = await packWorkspaceUpload(zipFolder(WORKSPACES, slug), unzipSync)
    const packed = toPacked(document)

    const controlled = toPacked(
      injectWorkspaceControls(document, {
        uid: 'owner-pos',
        manifestId: 'owner_pos',
        expiresAt: '2027-01-01T00:00:00Z',
        pinnedAppIds: ['app_0123456789abcdef0123456789abcdef'],
        issuedAt: '2026-12-22T00:00:00Z',
        baseUrl: 'https://gateway.example/api/workspaces',
        slug: 'owner-pos',
      }),
    )

    expect(controlled.manifest.id).toBe('owner_pos')
    expect(controlled.manifest.access).toMatchObject({
      workspaceUid: 'owner-pos',
      expiresAt: '2027-01-01T00:00:00Z',
      pinnedAppIds: ['app_0123456789abcdef0123456789abcdef'],
    })
    // Every card the archive carried survives the stamp.
    expect(controlled.cards.length).toBe(packed.cards.length)
  })
})

/** The serve path: unzip (at upload), stamp the row, then seal the stamped document. */
describe('the sealed bin a prod handset installs', () => {
  it('carries the gateway licence, not the one the archive authored', async () => {
    const slug = slugFixtures()[0]!
    const key = workspaceKeyFrom('b'.repeat(64))!
    const { document } = await packWorkspaceUpload(zipFolder(WORKSPACES, slug), unzipSync)
    const controlled = injectWorkspaceControls(document, {
      uid: 'owner-pos',
      manifestId: 'owner_pos',
      expiresAt: '2027-01-01T00:00:00Z',
      issuedAt: '2026-12-22T00:00:00Z',
    })

    const sealed = await encodeWorkspaceBin(controlled, key)
    const opened = toPacked(await decodeWorkspaceBin(sealed, key))

    expect(opened.manifest.access).toMatchObject({
      workspaceUid: 'owner-pos',
      expiresAt: '2027-01-01T00:00:00Z',
    })
    expect(toPacked(controlled).cards.length).toBe(opened.cards.length)
  })
})

interface PackedDocument {
  manifest: Record<string, unknown>
  cards: unknown[]
  collections?: unknown[]
}

function toPacked(document: string): PackedDocument {
  return JSON.parse(document) as PackedDocument
}
