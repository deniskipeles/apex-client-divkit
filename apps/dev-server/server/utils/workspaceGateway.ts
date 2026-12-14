import { getHeader, setHeader, type H3Event } from 'h3'
import { renderSVG } from 'uqr'
import { buildWorkspace, indexEntry, workspacePayload } from '../../workspaces/core/build.ts'
import { WORKSPACES } from '../../workspaces/core/registry.ts'
import type { WorkspaceVersion } from '../../workspaces/core/types.ts'
import { encodeWorkspaceBin, workspaceKeyFrom } from './workspaceBin.ts'
import { WORKSPACE_KEY_PATTERN, workspaceKeyFor } from './workspaceIdentity.ts'

/**
 * The authoring gateway the dev APK talks to.
 *
 * `DevWorkspaceTools` (Browse / Fetch) and `WorkspaceUpdate.endpoint` derive their URLs from
 * one base, so every Android-visible document lives under a single prefix:
 *
 *   <origin>/api/workspaces/index.json            → { workspaces: [{ slug, title, subtitle }] }
 *   <origin>/api/workspaces/<slug>/index.json     → { manifest, hub, catalog, collections, cards, order }
 *   <origin>/api/workspaces/<slug>/workspace.bin  → "APXW" container (prod builds only)
 *
 * `<slug>` also resolves by the public `wskey_…` identifier (`WorkspaceIdentity.workspaceKey`),
 * so a scanned workspace key is a complete address: the handset appends `/workspace.bin`.
 *
 * The payloads are built from the TypeScript sources on every request, so a card edit is live
 * on the handset without rebuilding an APK or regenerating `client/public`.
 */
export const WORKSPACE_API_BASE = '/api/workspaces'

export interface WorkspaceSummary {
  slug: string
  manifestId: string
  title: string
  subtitle: string
  accent: string
  terminal: string
  cardCount: number
  collectionCount: number
  android: boolean
  version: WorkspaceVersion
  /** Public identifier a scanned QR may carry (`wskey_…`), null without `APEX_APP_KEY`. */
  workspaceKey: string | null
}

export function definitionFor(id: string | undefined) {
  if (!id) return undefined
  const direct = WORKSPACES.find((workspace) => workspace.slug === id || workspace.manifestId === id)
  if (direct) return direct
  if (!WORKSPACE_KEY_PATTERN.test(id)) return undefined
  // A `wskey_…` is a public address for exactly one workspace; compare the derived value so a
  // forged key cannot resolve (the HMAC makes a guess infeasible, the compare makes it exact).
  return WORKSPACES.find((workspace) => workspaceKeyFor(workspace.manifestId) === id.toLowerCase())
}

/** Every workspace the dev-server publishes, in registry order. */
export function workspaceCatalogue(): { count: number; workspaces: WorkspaceSummary[] } {
  const workspaces = WORKSPACES.map((definition) => {
    const bundle = buildWorkspace(definition)
    return {
      ...indexEntry(bundle),
      workspaceKey: workspaceKeyFor(definition.manifestId),
    }
  })
  return { count: workspaces.length, workspaces }
}

/** `undefined` when the slug is unknown, so callers can answer 404 with the available list. */
export function workspacePayloadFor(id: string | undefined) {
  const definition = definitionFor(id)
  return definition ? workspacePayload(buildWorkspace(definition)) : undefined
}

/** Per-request licence overrides a hosted `.bin` may carry (`?ttlDays=1&pinnedAppIds=app_…`). */
export interface WorkspaceBinAccessOverride {
  ttlDays?: number
  pinnedAppIds?: string[]
}

/** `APXW` container for the prod update path, or `null` when no key is configured. */
export async function workspaceBinFor(
  id: string | undefined,
  keyText = process.env.APEX_WORKSPACE_KEY,
  accessOverride?: WorkspaceBinAccessOverride,
): Promise<Uint8Array | null> {
  const key = workspaceKeyFrom(keyText)
  const payload = workspacePayloadFor(id)
  if (!key || !payload) return null

  const manifest = payload.manifest as Record<string, unknown>
  const existing = (manifest.access as Record<string, unknown> | undefined) ?? {}
  const pinned = accessOverride?.pinnedAppIds?.filter((value) => value.trim().length > 0)
  const ttlDays = accessOverride?.ttlDays

  // A hosted `.bin` for one customer carries its licence inline; the device enforces it offline.
  if (ttlDays || (pinned && pinned.length > 0)) {
    manifest.access = {
      ...existing,
      issuedAt: existing.issuedAt ?? Date.now(),
      ...(ttlDays && ttlDays > 0 ? { ttlDays } : {}),
      ...(pinned && pinned.length > 0 ? { pinnedAppIds: pinned } : {}),
    }
  }
  return await encodeWorkspaceBin(JSON.stringify(payload), key)
}

export function workspaceBinConfigured(keyText = process.env.APEX_WORKSPACE_KEY): boolean {
  return workspaceKeyFrom(keyText) !== null
}

/**
 * The origin the caller reached us on. A phone on the LAN scans the QR with the host it must
 * dial, so honour the proxy headers a tunnel/reverse proxy sets before falling back to `Host`.
 */
export function requestOrigin(event: H3Event): string {
  const forwardedHost = getHeader(event, 'x-forwarded-host')?.split(',')[0]?.trim()
  const host = forwardedHost || getHeader(event, 'host') || 'localhost'
  const proto = getHeader(event, 'x-forwarded-proto')?.split(',')[0]?.trim() || 'http'
  return `${proto}://${host}`
}

export interface WorkspaceShare {
  slug: string
  manifestId: string
  /** What the QR encodes: the document `DevWorkspaceImport.importFromUrl` fetches. */
  url: string
  binUrl: string
  /** `null` in a dev-only deployment: the app then falls back to `url`. */
  encrypted: boolean
  cardCount: number
  version: WorkspaceVersion
  workspaceKey: string | null
  qr: { svg: string; dataUrl: string }
}

export function workspaceShare(event: H3Event, id: string | undefined): WorkspaceShare | undefined {
  const definition = definitionFor(id)
  if (!definition) return undefined
  const payload = workspacePayload(buildWorkspace(definition))
  const origin = requestOrigin(event)
  const url = `${origin}${WORKSPACE_API_BASE}/${definition.slug}/index.json`
  const svg = renderSVG(url, { ecc: 'M', border: 2, pixelSize: 6, blackColor: '#111827', whiteColor: '#FFFFFF' })
  return {
    slug: definition.slug,
    manifestId: definition.manifestId,
    url,
    binUrl: `${origin}${WORKSPACE_API_BASE}/${definition.slug}/workspace.bin`,
    encrypted: workspaceBinConfigured(),
    cardCount: Object.keys(payload.cards).length,
    version: payload.meta.version,
    workspaceKey: workspaceKeyFor(definition.manifestId),
    qr: { svg, dataUrl: `data:image/svg+xml;utf8,${encodeURIComponent(svg)}` },
  }
}

/** The `Cache-Control`/CORS pair every gateway answer carries. */
export function gatewayHeaders(event: H3Event): void {
  setHeader(event, 'Cache-Control', 'no-store')
  setHeader(event, 'Access-Control-Allow-Origin', '*')
}
