/**
 * Workspace bundle packing, structure verification and licence stamping.
 *
 * A workspace is a tree — `workspace.json`, `card.json`, `tool_catalog.json`, `tools/*.json`,
 * `collections/*.json`, optional `icons/` — so an author uploads the folder as one zip instead of
 * a set of loose documents that can drift apart. The gateway scans that tree, packs it into the
 * single `apex.workspace.bundle/1` document the handset decodes, and stamps the licence controls
 * from its own database into the sealed `workspace.bin`.
 *
 * No imports: v1 bundles this file through esbuild, and v2 inlines it at deploy time (the sandbox
 * uploads one script).
 */

export const BUNDLE_FORMAT = 'apex.workspace.bundle/1'

const MAX_FILES = 512
const MAX_FILE_BYTES = 8 * 1024 * 1024
const MAX_TOTAL_BYTES = 32 * 1024 * 1024
const IGNORED = [/^__MACOSX\//, /(^|\/)\.DS_Store$/, /(^|\/)Thumbs\.db$/]

/** A directory's files keyed by their path inside the archive. */
export type UnzippedFiles = Record<string, Uint8Array>
export type Unzip = (data: Uint8Array) => UnzippedFiles | Promise<UnzippedFiles>

/** What the scan found: what the dashboard shows and what a failed upload explains. */
export interface WorkspaceStructure {
  /** `json` only for a version stored before the zip-only rule; it is no longer uploadable. */
  source: 'zip' | 'json'
  /** Top-level folder stripped from the archive, when the zip wrapped one. */
  root: string | null
  files: string[]
  manifestId: string | null
  title: string | null
  version: string | null
  hub: string | null
  cards: string[]
  collections: string[]
  icons: string | null
  errors: string[]
  warnings: string[]
  bytes: number
}

export interface PackedWorkspace {
  /** The single document stored as the version and served as `index.json`. */
  document: string
  structure: WorkspaceStructure
}

/** A tree the gateway refuses to publish; `issues` is what the dashboard renders. */
export class WorkspaceBundleError extends Error {
  readonly issues: string[]

  constructor(message: string, issues: string[] = []) {
    super(message)
    this.name = 'WorkspaceBundleError'
    this.issues = issues
  }
}

export interface WorkspaceControls {
  /** The app uid in the gateway's own database — never the uploaded manifest's claim. */
  uid: string
  manifestId?: string | null
  expiresAt?: string | null
  plan?: string | null
  issuedAt?: string
  /** `<publicUrl>/api/workspaces`, so the installed workspace updates from this gateway. */
  baseUrl?: string | null
  slug?: string | null
  pinnedAppIds?: string[] | null
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value)

const asObject = (value: unknown): Record<string, unknown> | null => (isObject(value) ? value : null)

const textOf = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() ? value.trim() : null

const listOfStrings = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === 'string' && Boolean(entry.trim()))
    : []

/** `PK\x03\x04` (an entry) or `PK\x05\x06` (an empty archive). */
export function isZip(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    ((bytes[2] === 0x03 && bytes[3] === 0x04) || (bytes[2] === 0x05 && bytes[3] === 0x06))
  )
}

/** Base64 (standard or URL-safe, padded or not) to bytes, without `Buffer` or `atob`. */
export function decodeBase64(text: string): Uint8Array {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
  const clean = text.replace(/-/g, '+').replace(/_/g, '/').replace(/[^A-Za-z0-9+/=]/g, '')
  const output: number[] = []
  let buffer = 0
  let bits = 0
  for (const char of clean) {
    if (char === '=') break
    const value = alphabet.indexOf(char)
    if (value < 0) continue
    buffer = ((buffer << 6) | value) & 0xffffff
    bits += 6
    if (bits >= 8) {
      bits -= 8
      output.push((buffer >> bits) & 0xff)
    }
  }
  return new Uint8Array(output)
}

/**
 * What a request body carries.
 *
 * ApexKit decodes a request body as UTF-8 and re-encodes it, so a raw zip arrives corrupted —
 * every byte that is not valid UTF-8 becomes `EF BF BD` (a 276-byte archive arrived as 320). The
 * upload therefore travels as base64: a JSON envelope (`{bundleBase64, version, notes}`), a
 * multipart `bundle` field, or a bare base64 text body. A body that is already a zip (a
 * non-ApexKit runtime) is used as is. Anything that decodes to something other than a zip is
 * refused — the gateway publishes workspace folders only.
 */
export interface UploadEnvelope {
  bytes: Uint8Array
  version: string | null
  name: string | null
  notes: string | null
}

export function decodeUploadEnvelope(bytes: Uint8Array, contentType = ''): UploadEnvelope {
  const empty: UploadEnvelope = { bytes, version: null, name: null, notes: null }
  if (isZip(bytes)) return empty
  const text = new TextDecoder().decode(bytes).trim()
  if (!text) return empty

  if (text.startsWith('{')) {
    let parsed: Record<string, unknown> | null = null
    try {
      parsed = asObject(JSON.parse(text))
    } catch {
      parsed = null
    }
    const encoded = textOf(parsed?.bundleBase64) ?? textOf(parsed?.bundle) ?? textOf(parsed?.zip)
    if (parsed && encoded && !parsed.manifest && !parsed.cards) {
      const decoded = decodeBase64(encoded)
      if (!isZip(decoded)) {
        throw new WorkspaceBundleError('bundleBase64 does not decode to a zip archive')
      }
      return {
        bytes: decoded,
        version: textOf(parsed.version),
        name: textOf(parsed.name),
        notes: textOf(parsed.notes),
      }
    }
    // Any other JSON reaches `packWorkspaceUpload` unchanged, which refuses it: uploads are zips.
    return empty
  }

  if (/^[A-Za-z0-9+/=_\-\s]+$/.test(text)) {
    const decoded = decodeBase64(text)
    if (isZip(decoded)) return { ...empty, bytes: decoded }
  }
  return empty
}

function normalisePath(name: string): string {
  return name.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '')
}

/** Zip Slip and absolute paths never reach the packer. */
function unsafePath(name: string): boolean {
  return name.startsWith('/') || name.split('/').some((part) => part === '..')
}

function decodeJson(
  path: string,
  bytes: Uint8Array,
  errors: string[],
): Record<string, unknown> | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(new TextDecoder().decode(bytes))
  } catch (cause) {
    errors.push(`${path} is not valid JSON (${cause instanceof Error ? cause.message : String(cause)})`)
    return null
  }
  if (!isObject(parsed)) {
    errors.push(`${path} must be a JSON object`)
    return null
  }
  return parsed
}

export const MANIFEST_FORMAT = 'apex.workspace/1'

/** The handset's own rule (`WorkspaceBundleCodec.validateManifest`); a breach there is a rejection. */
const WORKSPACE_ID = /^[a-z0-9_]{2,40}$/

/**
 * Checks a manifest the way the handset will, so an upload cannot pass here and bounce on a phone.
 *
 * `WorkspaceBundleCodec.validateManifest` refuses a blank id, an id outside `[a-z0-9_]{2,40}`, a
 * `format` other than `apex.workspace/1` and a non-array `capabilities`; every one of those is a
 * silent "rejected" on the device, so it is a 422 here.
 */
export function manifestIssues(manifest: Record<string, unknown>): string[] {
  const issues: string[] = []
  const id = textOf(manifest.id)
  if (!id) issues.push('workspace.json must declare a non-empty "id"')
  else if (!WORKSPACE_ID.test(id)) {
    issues.push(`workspace id '${id}' must be 2-40 lowercase letters, digits or '_' (the handset refuses anything else)`)
  }
  const format = textOf(manifest.format)
  if (format && format !== MANIFEST_FORMAT) {
    issues.push(`manifest format '${format}' is not supported; use '${MANIFEST_FORMAT}' or omit it`)
  }
  if (manifest.capabilities !== undefined && !Array.isArray(manifest.capabilities)) {
    issues.push('"capabilities" must be an array')
  }
  return issues
}

/** `manifest.version` as a string, or the `{major,minor,patch}` triple the generator emits. */
export function manifestVersionLabel(manifest: Record<string, unknown>): string | null {
  const direct = manifest.version
  const text = textOf(direct)
  if (text) return text
  const parts = asObject(direct)
  if (parts && typeof parts.major === 'number') {
    return `${parts.major}.${Number(parts.minor ?? 0)}.${Number(parts.patch ?? 0)}`
  }
  return null
}

/**
 * Packs the workspace folder an author uploads.
 *
 * A workspace is a tree — `workspace.json`, `card.json`, `tool_catalog.json`, `tools/*.json`,
 * `collections/*.json` — and only the folder zip can be verified file by file, so a single JSON
 * document is refused rather than accepted with a warning: loose documents drift apart from the
 * folder they came from, and the handset then renders a bundle that was never scanned.
 */
export async function packWorkspaceUpload(
  bytes: Uint8Array,
  unzip: Unzip,
): Promise<PackedWorkspace> {
  if (!isZip(bytes)) {
    throw new WorkspaceBundleError('upload the workspace folder as a .zip archive', [
      'a single JSON document is not accepted: the gateway verifies the uploaded tree file by file',
      'a zip is sent base64-encoded (bundleBase64) because ApexKit re-encodes a binary body as UTF-8',
    ])
  }
  return packWorkspaceZip(bytes, unzip)
}

async function packWorkspaceZip(bytes: Uint8Array, unzip: Unzip): Promise<PackedWorkspace> {
  if (bytes.length > MAX_TOTAL_BYTES) {
    throw new WorkspaceBundleError(`the archive is larger than ${MAX_TOTAL_BYTES} bytes`)
  }
  let entries: UnzippedFiles
  try {
    entries = await unzip(bytes)
  } catch (cause) {
    throw new WorkspaceBundleError(
      `the upload is not a readable zip (${cause instanceof Error ? cause.message : String(cause)}) — ` +
        'send the archive base64-encoded (bundleBase64): ApexKit re-encodes a binary body as UTF-8',
    )
  }

  const errors: string[] = []
  const warnings: string[] = []
  const files = new Map<string, Uint8Array>()
  let total = 0

  for (const [rawName, data] of Object.entries(entries)) {
    const name = normalisePath(rawName)
    if (!name || name.endsWith('/')) continue
    if (IGNORED.some((pattern) => pattern.test(name))) continue
    if (unsafePath(name)) {
      errors.push(`${name} is outside the archive root`)
      continue
    }
    if (data.length > MAX_FILE_BYTES) {
      errors.push(`${name} is larger than ${MAX_FILE_BYTES} bytes`)
      continue
    }
    total += data.length
    files.set(name, data)
  }
  if (files.size === 0) {
    throw new WorkspaceBundleError(
      'the archive contains no readable entries — send the zip base64-encoded (bundleBase64): ' +
        'ApexKit re-encodes a binary body as UTF-8, which corrupts it',
    )
  }
  if (files.size > MAX_FILES) {
    throw new WorkspaceBundleError(`the archive has ${files.size} files; the limit is ${MAX_FILES}`)
  }
  if (total > MAX_TOTAL_BYTES) {
    throw new WorkspaceBundleError(`the archive expands to ${total} bytes; the limit is ${MAX_TOTAL_BYTES}`)
  }

  // A zip of the folder usually wraps one top-level directory (`owner-pos/…`). The root is the
  // directory that holds workspace.json, so a zip of the directory's contents works too.
  const manifestPaths = [...files.keys()].filter((name) => name.split('/').pop() === 'workspace.json')
  if (manifestPaths.length === 0) {
    const packedOnly = [...files.keys()].some((name) => name.split('/').pop() === 'index.json')
    throw new WorkspaceBundleError(
      'the archive has no workspace.json',
      packedOnly
        ? [
            'the archive holds only a packed index.json; zip the workspace folder itself',
            'the gateway scans workspace.json, card.json, tools/ and collections/ before it publishes',
          ]
        : ['the zip must contain the workspace folder (workspace.json, card.json, tools/, collections/)'],
    )
  }
  if (manifestPaths.length > 1) {
    throw new WorkspaceBundleError('the archive has more than one workspace.json', manifestPaths)
  }
  const manifestPath = manifestPaths[0]
  const root = manifestPath.includes('/') ? manifestPath.slice(0, manifestPath.lastIndexOf('/')) : ''

  const scoped = new Map<string, Uint8Array>()
  for (const [name, data] of files) {
    if (!root) {
      scoped.set(name, data)
    } else if (name.startsWith(`${root}/`)) {
      scoped.set(name.slice(root.length + 1), data)
    } else {
      warnings.push(`${name} is outside ${root}/ and was ignored`)
    }
  }

  const manifest = decodeJson('workspace.json', scoped.get('workspace.json') as Uint8Array, errors)
  const structure: WorkspaceStructure = {
    source: 'zip',
    root: root || null,
    files: [...scoped.keys()].sort(),
    manifestId: manifest ? textOf(manifest.id) : null,
    title: manifest ? textOf(manifest.title) : null,
    version: manifest ? manifestVersionLabel(manifest) : null,
    hub: null,
    cards: [],
    collections: [],
    icons: null,
    errors,
    warnings,
    bytes: bytes.length,
  }
  if (!manifest) throw new WorkspaceBundleError('the workspace manifest is unreadable', errors)
  errors.push(...manifestIssues(manifest))

  const hubPath = textOf(manifest.hub) ?? 'card.json'
  const hub = scoped.has(hubPath)
    ? decodeJson(hubPath, scoped.get(hubPath) as Uint8Array, errors)
    : null
  if (!hub) {
    if (!scoped.has(hubPath)) errors.push(`missing hub card ${hubPath}`)
  } else {
    structure.hub = hubPath
  }

  const cardsNode = asObject(manifest.cards)
  const cardDir = textOf(cardsNode?.dir) ?? 'tools'
  const declaredCards = listOfStrings(cardsNode?.order)
  const cardNames =
    declaredCards.length > 0
      ? declaredCards
      : [...scoped.keys()]
          .filter((name) => name.startsWith(`${cardDir}/`) && name.endsWith('.json'))
          .map((name) => name.slice(cardDir.length + 1, -'.json'.length))
          .sort()
  if (declaredCards.length === 0) {
    if (cardNames.length === 0) warnings.push(`no cards under ${cardDir}/`)
    else warnings.push(`workspace.json declares no cards.order; packed ${cardNames.length} card(s) from ${cardDir}/`)
  }
  const cards: Array<{ name: string; title?: string; body: Record<string, unknown> }> = []
  for (const name of cardNames) {
    const path = `${cardDir}/${name}.json`
    if (!scoped.has(path)) {
      errors.push(`missing card ${path}`)
      continue
    }
    const body = decodeJson(path, scoped.get(path) as Uint8Array, errors)
    if (!body) continue
    const title = textOf(body.title)
    cards.push({ name, ...(title ? { title } : {}), body })
  }
  structure.cards = cards.map((card) => card.name)

  const collectionsNode = asObject(manifest.collections)
  const collectionDir = textOf(collectionsNode?.dir) ?? 'collections'
  const declaredCollections = listOfStrings(collectionsNode?.files)
  const indexPath = `${collectionDir}/index.json`
  const collectionIndex = scoped.has(indexPath)
    ? listOfStrings(decodeJson(indexPath, scoped.get(indexPath) as Uint8Array, errors)?.collections)
    : []
  const collectionFiles = [...new Set([...declaredCollections, ...collectionIndex])]
  const collections: Array<Record<string, unknown>> = []
  const seenCollections = new Set<string>()
  for (const file of collectionFiles) {
    const path = `${collectionDir}/${file}`
    if (!scoped.has(path)) {
      errors.push(`missing collection ${path}`)
      continue
    }
    const collection = decodeJson(path, scoped.get(path) as Uint8Array, errors)
    if (!collection) continue
    const name = textOf(collection.name)
    if (!name) {
      errors.push(`${path} must declare a "name"`)
      continue
    }
    if (seenCollections.has(name)) {
      errors.push(`collection "${name}" is declared twice`)
      continue
    }
    seenCollections.add(name)
    collections.push(collection)
  }
  structure.collections = [...seenCollections]
  if (collectionFiles.length === 0) warnings.push(`no collections declared under ${collectionDir}/`)

  for (const name of scoped.keys()) {
    const inCards = name.startsWith(`${cardDir}/`) && name.endsWith('.json')
    const inCollections = name.startsWith(`${collectionDir}/`) && name.endsWith('.json') && name !== indexPath
    if (inCards && !cardNames.includes(name.slice(cardDir.length + 1, -'.json'.length))) {
      warnings.push(`${name} is not listed in cards.order and was not packed`)
    }
    if (inCollections && !collectionFiles.includes(name.slice(collectionDir.length + 1))) {
      warnings.push(`${name} is not listed in collections and was not packed`)
    }
  }

  const catalogPath = textOf(manifest.catalog) ?? 'tool_catalog.json'
  const catalog = scoped.has(catalogPath)
    ? decodeJson(catalogPath, scoped.get(catalogPath) as Uint8Array, errors)
    : null
  if (!catalog && textOf(manifest.catalog)) errors.push(`missing tool catalog ${catalogPath}`)

  const iconsPath = textOf(manifest.icons)
  let icons: Record<string, string> = {}
  if (iconsPath) {
    const raw = scoped.has(iconsPath)
      ? decodeJson(iconsPath, scoped.get(iconsPath) as Uint8Array, errors)
      : null
    if (!raw) {
      if (!scoped.has(iconsPath)) errors.push(`missing icons file ${iconsPath}`)
    } else {
      icons = Object.fromEntries(
        Object.entries(raw)
          .map(([name, value]) => [name, textOf(value) ?? ''] as const)
          .filter(([, value]) => Boolean(value)),
      )
      structure.icons = iconsPath
    }
  }

  if (errors.length > 0) throw new WorkspaceBundleError('the workspace bundle is invalid', errors)

  const document = {
    format: BUNDLE_FORMAT,
    origin: 'gateway',
    manifest,
    hub,
    ...(catalog ? { catalog } : {}),
    cards,
    collections,
    icons,
  }
  return { document: JSON.stringify(document), structure }
}

/**
 * Reads a packed document — the shape a version was stored in before the zip-only rule, and what
 * the `structure` route re-scans for such a row. Not an upload path: `packWorkspaceUpload` refuses
 * a document so nothing new lands in this shape.
 */
export function packWorkspaceDocument(bytes: Uint8Array): PackedWorkspace {
  if (bytes.length >= 2 && bytes[0] === 0x50 && bytes[1] === 0x4b) {
    throw new WorkspaceBundleError(
      'the zip arrived corrupted — send the archive base64-encoded (bundleBase64)',
      ['ApexKit re-encodes a binary request body as UTF-8, which rewrites every non-UTF-8 byte'],
    )
  }
  const errors: string[] = []
  const root = decodeJson('the uploaded document', bytes, errors)
  if (!root) throw new WorkspaceBundleError('the uploaded document is unreadable', errors)

  const manifest = asObject(root.manifest)
  if (!manifest) {
    errors.push('the document must carry a "manifest" object')
  } else {
    errors.push(...manifestIssues(manifest))
  }
  const manifestId = manifest ? textOf(manifest.id) : null

  const hubNode = asObject(root.hub)
  const hubCard = hubNode ? asObject(hubNode.card) ?? hubNode : null
  if (!hubCard) errors.push('the document must carry a "hub" card')

  const cardsArray = Array.isArray(root.cards) ? root.cards : null
  const cardsObject = asObject(root.cards)
  const order = listOfStrings(root.order)
  const cards = cardsArray
    ? cardsArray.filter(isObject).map((card, index) => textOf(card.name) ?? `card_${index}`)
    : cardsObject
      ? order.length
        ? order
        : Object.keys(cardsObject)
      : []
  const collectionsArray = Array.isArray(root.collections) ? root.collections : null
  const collections = collectionsArray
    ? collectionsArray
        .filter(isObject)
        .map((collection, index) => textOf(collection.name) ?? `collection_${index}`)
    : asObject(root.collections)
      ? Object.keys(root.collections as Record<string, unknown>)
      : []
  const icons = asObject(root.icons)

  if (errors.length > 0) throw new WorkspaceBundleError('the workspace bundle is invalid', errors)

  return {
    document: new TextDecoder().decode(bytes),
    structure: {
      source: 'json',
      root: null,
      files: [],
      manifestId,
      title: manifest ? textOf(manifest.title) : null,
      version: manifest ? manifestVersionLabel(manifest) : null,
      hub: hubNode ? 'hub' : null,
      cards,
      collections,
      icons: icons ? 'icons' : null,
      errors,
      warnings: [
        'uploaded as a single JSON document; zip the workspace folder to have its tree verified',
      ],
      bytes: bytes.length,
    },
  }
}

/**
 * Stamps the gateway's own controls into a document before it is sealed.
 *
 * Expiry, plan and the workspace identity come from the app row, not from the uploaded tree: an
 * author cannot extend their own licence or rename the workspace. An authored `allowPeerShare`
 * policy is the one access key preserved, because it is workspace policy rather than a licence.
 */
export function injectWorkspaceControls(document: string, controls: WorkspaceControls): string {
  let root: unknown
  try {
    root = JSON.parse(document)
  } catch {
    return document
  }
  const bundle = asObject(root)
  const manifest = bundle ? asObject(bundle.manifest) : null
  if (!bundle || !manifest) return document

  const authored = asObject(manifest.access)
  const access: Record<string, unknown> = {
    issuedAt: controls.issuedAt ?? new Date().toISOString(),
    workspaceUid: controls.uid,
  }
  if (controls.expiresAt) access.expiresAt = controls.expiresAt
  if (controls.plan) access.plan = controls.plan
  if (controls.pinnedAppIds?.length) access.pinnedAppIds = controls.pinnedAppIds
  if (authored?.allowPeerShare === false) access.allowPeerShare = false
  manifest.access = access

  // A row with a legacy dashed id must not poison the bundle: the handset would refuse the whole
  // document, and the authored id at least decodes.
  if (controls.manifestId && manifestIssues({ id: controls.manifestId }).length === 0) {
    manifest.id = controls.manifestId
  }
  if (controls.baseUrl || controls.slug) {
    const urls = asObject(manifest.urls) ?? {}
    const updates = asObject(urls.updates) ?? {}
    if (controls.baseUrl) updates.baseUrl = controls.baseUrl
    if (controls.slug) updates.slug = controls.slug
    urls.updates = updates
    manifest.urls = urls
  }

  return JSON.stringify(bundle)
}
