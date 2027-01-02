// ---------------------------------------------------------------------------
// API client with graceful degradation: a live Nitro route (node /
// cloudflare_pages) or the generated snapshot of the same path (static preset),
// so the gallery also works behind a dumb static file server.
// ---------------------------------------------------------------------------

import type { ServerToolInvocation, ServerToolResult } from '../workspace/toolRuntime'

/** First URL that answers wins; the live route and the generated snapshot are the same shape. */
async function getJson<T>(urls: string[]): Promise<T> {
  let lastError: unknown = new Error('No source URLs provided')
  for (const url of urls) {
    try {
      const res = await fetch(url, { cache: 'no-store' })
      if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`)
      return (await res.json()) as T
    } catch (err) {
      lastError = err
    }
  }
  throw lastError
}

// ---------------------------------------------------------------------------
// Workspaces — generated `apex.workspace/1` packages.
//   live   : /api/workspaces, /api/workspaces/<slug>
//   static : ./workspaces/index.json, ./workspaces/<slug>/index.json
// ---------------------------------------------------------------------------

/** One card as the JSON viewer prints it: the document plus the little that labels it. */
export interface CardJson {
  meta: { id: string; name: string; tagline: string; tags: string[] }
  schema: unknown
  sizeKb: number
}

export interface WorkspaceMeta {
  slug: string
  manifestId: string
  title: string
  subtitle: string
  accent: string
  terminal: string
  android: boolean
  /** Present on the picker index (derived from the package), absent on a single workspace. */
  cardCount?: number
  collectionCount?: number
}

export interface WorkspaceIndex {
  count: number
  workspaces: WorkspaceMeta[]
}

export interface WorkspacePayload {
  meta: WorkspaceMeta
  manifest: unknown
  hub: unknown
  catalog: unknown
  collections: Record<string, unknown>
  cards: Record<string, unknown>
  order: string[]
}

export function fetchWorkspaces(): Promise<WorkspaceIndex> {
  return getJson<WorkspaceIndex>(['/api/workspaces', './workspaces/index.json'])
}

export function fetchWorkspace(slug: string): Promise<WorkspacePayload> {
  return getJson<WorkspacePayload>([`/api/workspaces/${slug}`, `./workspaces/${slug}/index.json`])
}

/** The dev-APK hand-off: bundle URL + the QR that carries it (live route only). */
export interface WorkspaceShare {
  slug: string
  manifestId: string
  url: string
  binUrl: string
  encrypted: boolean
  cardCount: number
  version: { major: number; minor: number; patch: number }
  workspaceKey: string | null
  qr: { svg: string; dataUrl: string }
}

export async function fetchWorkspaceShare(slug: string): Promise<WorkspaceShare> {
  const res = await fetch(`/api/workspaces/${slug}/share`, { cache: 'no-store' })
  if (!res.ok) throw new Error(`HTTP ${res.status} for /api/workspaces/${slug}/share`)
  return (await res.json()) as WorkspaceShare
}

// ---------------------------------------------------------------------------
// Server tools — the same-origin execution API used by the workspace's
// "Server" mode. A static build has no route, so both helpers degrade to an
// `unavailable` result and the canvas falls back to its local implementation.
// ---------------------------------------------------------------------------

export interface ServerToolCatalogEntry {
  id: string
  aliases: string[]
  operations: string[]
  supported: boolean
}

export interface ServerToolCatalog {
  count: number
  supported: number
  tools: ServerToolCatalogEntry[]
}

export async function fetchServerTools(): Promise<ServerToolCatalog> {
  const res = await fetch('/api/tools', { cache: 'no-store' })
  if (!res.ok) throw new Error(`HTTP ${res.status} for /api/tools`)
  return (await res.json()) as ServerToolCatalog
}

export async function invokeServerTool(invocation: ServerToolInvocation): Promise<ServerToolResult> {
  try {
    const res = await fetch('/api/tools/invoke', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(invocation),
      cache: 'no-store',
    })
    if (res.status === 404 || res.status === 405 || res.status === 501) {
      return { status: 'unavailable', reason: 'server-unavailable', message: `HTTP ${res.status}` }
    }
    if (!res.ok) {
      return { status: 'failed', reason: 'server-error', message: `HTTP ${res.status}` }
    }
    return (await res.json()) as ServerToolResult
  } catch (error) {
    return {
      status: 'unavailable',
      reason: 'server-unavailable',
      message: error instanceof Error ? error.message : String(error),
    }
  }
}
