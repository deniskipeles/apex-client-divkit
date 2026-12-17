import type { DivCard } from './kit/card.ts'
import type { DivNode } from './kit/div.ts'

/** Structured workspace revision: `v<major>.<minor>.<patch>`. */
export interface WorkspaceVersion {
  major: number
  minor: number
  patch: number
}

/** `v1.7.0` — the label the handset chip, the launcher pill and the web header show. */
export function versionLabel(version: WorkspaceVersion): string {
  return `v${version.major}.${version.minor}.${version.patch}`
}

/** `apex.workspace/1` manifest, minus the derived `cards.order` / `collections.files`. */
export interface WorkspaceMeta {
  title: string
  subtitle: string
  terminal: string
  accent: string
  mode: 'NATIVE' | 'WEB' | 'HYBRID'
  capabilities: string[]
  tools: Record<string, boolean>
  urls?: {
    tunnel?: string
    lan?: string
    /** Gateway that serves this workspace's binaries, and the slug it publishes under. */
    updates?: { baseUrl?: string; slug?: string }
  }
  /** Workspace revision carried into the `v…` chip, the launcher pill and the update banner. */
  version: WorkspaceVersion
  unread?: number
  /** Offline licence: lifetime and/or device pinning, enforced by the handset engine. */
  access?: WorkspaceAccess
  /** Data inheritance from an earlier workspace, applied once by the handset engine. */
  migration?: WorkspaceMigration
}

/**
 * The `migration` block inside `workspace.json`.
 *
 * The engine copies rows by collection *name*; nothing here is a Kotlin special case. The block
 * only runs while the target workspace is empty and has no audit row, so a later update of the
 * same workspace syncs schema without re-copying records.
 */
export interface WorkspaceMigration {
  /** Candidate source workspace ids on the device; the first existing database wins. */
  from: string[]
  /** `once_if_empty` is the only supported mode. */
  mode?: 'once_if_empty'
  /** Skip the target's demo seed rows for collections the source already has data for. */
  replace_seeds?: boolean
  /** Copy `files/workspaces/<source>` (media, exports) into the target sandbox. */
  copy_files?: boolean
  /** `keep` (default), `disconnect` or `archive` — what happens to the source afterwards. */
  retire_source?: 'keep' | 'disconnect' | 'archive'
  /** target collection name -> source collection name. */
  collection_map?: Record<string, string>
  /** target collection name -> old field -> new field. */
  field_map?: Record<string, Record<string, string>>
  /** target collection name -> field -> value used when the migrated row lacks it. */
  defaults?: Record<string, Record<string, unknown>>
}

/**
 * The `access` block inside `workspace.json`.
 *
 * Omitted entirely means "open and permanent". `pinnedAppIds` is the only device list — a
 * single-entry array pins one handset, and an absent/empty array means any device may run it.
 * Expiry is `expiresAt` when present, otherwise `issuedAt + ttlDays|ttlHours`; the device
 * compares it against a monotonic watermark, so setting the clock back does not revive it.
 */
export interface WorkspaceAccess {
  /** Epoch ms or UTC ISO string when the bundle was issued. */
  issuedAt?: number | string
  /** Epoch ms or UTC ISO string after which the engine shows the Expired Key page. */
  expiresAt?: number | string
  /** Lifetime in days from `issuedAt` (used when `expiresAt` is omitted). */
  ttlDays?: number
  /** Lifetime in hours from `issuedAt` (used when `expiresAt` is omitted). */
  ttlHours?: number
  /** Device `appId`s (`app_<32 hex>`) allowed to run this workspace. */
  pinnedAppIds?: string[]
}

export interface WorkspaceManifest extends WorkspaceMeta {
  format: 'apex.workspace/1'
  id: string
  hub: string
  catalog: string
  collections: { dir: string; files: string[] }
  cards: { dir: string; order: string[] }
}

export interface ToolCatalogEntry {
  file: string
  label: string
  icon: string
  accent_color?: string
  subtitle?: string
}

export interface ToolCatalog {
  title: string
  subtitle: string
  entries: ToolCatalogEntry[]
}

export interface WorkspaceCard {
  /** Card id == file name under `tools/` (and the `nav://push?id=` target). */
  name: string
  /**
   * Raw div body. The Android host embeds it under a Back button and supplies the
   * workspace's `user.*` declarations, so a card file must never be a full
   * `{card:{...}}` document.
   */
  card: DivNode
}

export interface WorkspaceCollection {
  /** File name under `collections/`, e.g. `inventory.json`. */
  file: string
  json: unknown
}

export interface WorkspaceTargets {
  /** Ship in the APK's demo resources; Gradle derives `demo/<manifestId>/` from the bundle. */
  android?: boolean
  /**
   * Android channels that bundle this workspace by default. Absent (or empty) means every
   * channel, so a workspace that only names `android: true` ships in `dev` and `prod`.
   */
  channels?: WorkspaceChannel[]
}

export type WorkspaceChannel = 'dev' | 'prod'

export interface WorkspaceDefinition {
  /** Dev-server slug (`apex-kiosk`); the URL segment, never the Android id. */
  slug: string
  /** Android/demo folder name; must match `^[a-z0-9_]{2,40}$`. */
  manifestId: string
  meta: WorkspaceMeta
  hub: DivCard
  cards: WorkspaceCard[]
  catalog: ToolCatalog
  collections: WorkspaceCollection[]
  targets?: WorkspaceTargets
}

export interface WorkspaceBundle {
  slug: string
  manifestId: string
  android: boolean
  /** Android channels that bundle this workspace; `['dev', 'prod']` when it targets Android. */
  channels: WorkspaceChannel[]
  meta: WorkspaceMeta
  /** Relative path → JSON document, in write order. */
  files: Record<string, unknown>
}

/** Index entry the playground lists (`workspaces/index.json`). */
export interface WorkspaceIndexEntry {
  slug: string
  manifestId: string
  title: string
  subtitle: string
  accent: string
  terminal: string
  cardCount: number
  collectionCount: number
  android: boolean
  /** Present when the workspace targets Android: the channels that bundle it by default. */
  channels?: WorkspaceChannel[]
  version: WorkspaceVersion
}
