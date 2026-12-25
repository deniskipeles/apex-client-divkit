/**
 * The workspace gateway, as one ApexKit edge function.
 *
 * ApexKit transpiles the TypeScript on every invocation and resolves `https://` imports itself, so
 * this file is the whole deployment: no bundler, no `node_modules`, no build step. Routing is
 * Hono; hashing, HMACs and randomness come from `node:crypto`; gzip and AES-256-GCM (which the
 * sandbox's `node:crypto` and `crypto.subtle` do not implement) come from two pinned ESM modules.
 *
 * Only Hono is imported at module scope. Every other remote module is fetched on first use
 * (`loaders` below) because the sandbox charges module evaluation to the request that triggers it
 * against a 1000 ms budget: evaluating all four up front made the very first request — `GET
 * /api/health`, which needs none of them — exceed it and fail with `Error: interrupted`. ApexKit
 * caches a resolved module for the process, so the cost is paid once, by the request that needs it.
 *
 * Reach it at `<origin>/api/v1/run/gateway/<path>`: the handset's `GATEWAY_URL` is
 * `<origin>/api/v1/run/gateway/api/workspaces`, the dashboard's API base is
 * `<origin>/api/v1/run/gateway`.
 *
 * Configuration is read through `$env` (the sandbox's only route to secrets):
 *
 *   GATEWAY_ADMIN_TOKEN   bearer token for `/api/apps/**`; empty disables the admin API (503)
 *   APEX_WORKSPACE_KEY    default APXW key (64 hex, base64 or passphrase)
 *   GATEWAY_ADMIN_EMAILS  comma-separated emails that always act as admins
 *   GATEWAY_PUBLIC_URL    public base for share links and QR codes
 *   BASE_URL              ApexKit's own base URL, when it is not the request origin
 */
import { Hono } from 'https://esm.sh/hono@4.6.14'
import { createHash, createHmac, randomBytes } from 'node:crypto'
// Inlined into the deployed script by `deploy.mjs`: ApexKit stores one file, so a relative import
// only exists for `tsc` here.
import {
  WorkspaceBundleError,
  decodeUploadEnvelope,
  injectWorkspaceControls,
  packWorkspaceDocument,
  packWorkspaceUpload,
} from '../shared/workspace-bundle'

// --- lazily resolved remote modules -----------------------------------------------------------

type GcmFactory = (key: Uint8Array, nonce: Uint8Array) => { encrypt(plain: Uint8Array): Uint8Array }

interface Sealer {
  gzipSync(input: Uint8Array): Uint8Array
  gcm: GcmFactory
  unzipSync(input: Uint8Array): Record<string, Uint8Array>
}

const memo = <T,>(load: () => Promise<T>): (() => Promise<T>) => {
  let pending: Promise<T> | null = null
  return () => {
    if (!pending) pending = load()
    return pending
  }
}

/** fflate (gzip/unzip) and @noble/ciphers (AES-256-GCM), fetched only when one is needed. */
const sealer = memo(async (): Promise<Sealer> => {
  const [fflate, aes] = await Promise.all([
    import('https://esm.sh/fflate@0.8.2'),
    import('https://esm.sh/@noble/ciphers@1.2.0/aes'),
  ])
  return { gzipSync: fflate.gzipSync, gcm: aes.gcm, unzipSync: fflate.unzipSync }
})

/** uqr, fetched only when a share panel asks for a QR. */
const qrRenderer = memo(async (): Promise<(url: string) => string> => {
  const uqr = await import('https://esm.sh/uqr@0.1.3')
  return uqr.renderSVG
})

// --- types ------------------------------------------------------------------------------------

type AppStatus = 'draft' | 'active' | 'expired' | 'revoked'

interface WebhookEndpoint {
  id: string
  url: string
  events: string[]
  secret: string
  active: boolean
  createdAt: string
}

interface WebhookDelivery {
  id: string
  event: string
  url: string
  ok: boolean
  status: number | null
  error: string | null
  attempts: number
  at: string
}

interface AppRecord {
  id: string
  uid: string
  name: string
  description: string
  version: string | null
  schemaId: string | null
  verified: boolean
  manifestId: string | null
  workspaceKey: string | null
  ownerId: string | null
  ownerEmail: string | null
  expiresAt: string | null
  revoked: boolean
  plan: string
  webhooks: WebhookEndpoint[]
  webhookLog: WebhookDelivery[]
  publishedAt: string | null
  createdAt: string
  updatedAt: string
}

interface SchemaRecord {
  id: string
  appId: string
  name: string
  version: string
  jsonFile: string
  sha256: string
  size: number
  verified: boolean
  verifiedAt: string | null
  notes: string
  uploadedAt: string
}

type RequestStatus = 'pending' | 'approved' | 'rejected'

interface WorkspaceRequest {
  id: string
  userId: string
  email: string
  name: string
  slug: string
  description: string
  platform: string
  status: RequestStatus
  adminNote: string
  appUid: string | null
  createdAt: string
  updatedAt: string
  decidedAt: string | null
}

interface Complaint {
  id: string
  userId: string
  email: string
  subject: string
  message: string
  category: string
  severity: 'low' | 'normal' | 'high'
  appUid: string | null
  status: 'open' | 'in_progress' | 'resolved' | 'closed'
  adminNote: string
  createdAt: string
  updatedAt: string
}

interface UserRecord {
  id: string
  email: string
  role: string
  metadata: Record<string, unknown> | null
}

interface SessionUser {
  id: string
  email: string
  name?: string
  role: 'admin' | 'client'
}

/** What the runtime hands the handler; `auth` is ApexKit's verified bearer identity. */
interface EdgeRequest {
  url: string
  method: string
  headers: Headers
  auth?: { id?: unknown; email?: unknown; role?: unknown } | null
  json(): Promise<unknown>
  text(): Promise<string>
  arrayBuffer(): Promise<ArrayBuffer>
}

// --- configuration ----------------------------------------------------------------------------

const APPS = 'apps'
const SCHEMAS = 'json_schemas'
const REQUESTS = 'workspace_requests'
const COMPLAINTS = 'complaints'
const COLLECTIONS = [APPS, SCHEMAS, REQUESTS, COMPLAINTS]
const PER_PAGE = 200
const MAX_SCHEMA_BYTES = 5 * 1024 * 1024
/** A workspace folder zip may be larger than the packed document it becomes. */
const MAX_UPLOAD_BYTES = 32 * 1024 * 1024
const UID_PATTERN = /^[a-z0-9][a-z0-9_-]{1,48}$/
const MANIFEST_ID_PATTERN = /^[a-z0-9_]{2,40}$/
const VERSION_PATTERN = /^[0-9A-Za-z][0-9A-Za-z._+-]{0,31}$/
const EMAIL_PATTERN = /^[^@\s]+@[^@\s]+\.[^@\s]+$/
const JSON_TYPE = 'application/json; charset=utf-8'
const APXW_MAGIC = [0x41, 0x50, 0x58, 0x57]
const APXW_VERSION = 1
const NONCE_BYTES = 12

const WEBHOOK_EVENTS = [
  'app.created',
  'app.updated',
  'app.deleted',
  'schema.uploaded',
  'schema.verified',
  'schema.rejected',
  'schema.deleted',
] as const

type WebhookEvent = (typeof WEBHOOK_EVENTS)[number]

interface Settings {
  baseUrl: string
  publicUrl: string
  adminToken: string
  adminEmails: string[]
  workspaceKey: string
}

async function readSetting(key: string): Promise<string> {
  try {
    const value = await $env.get(key)
    return typeof value === 'string' ? value.trim() : ''
  } catch {
    return ''
  }
}

/** Server-side diagnostics; the client only ever sees a generic credentials message. */
function log(message: string): void {
  try {
    console.error(`[gateway] ${message}`)
  } catch {
    /* the sandbox may not expose console */
  }
}

/** One `$env` read per invocation; the sandbox rebuilds the runtime on every request. */
async function settingsFor(origin: string): Promise<Settings> {
  const [adminToken, workspaceKey, adminEmails, publicUrl, baseUrl] = await Promise.all([
    readSetting('GATEWAY_ADMIN_TOKEN'),
    readSetting('APEX_WORKSPACE_KEY'),
    readSetting('GATEWAY_ADMIN_EMAILS'),
    readSetting('GATEWAY_PUBLIC_URL'),
    readSetting('BASE_URL'),
  ])
  return {
    baseUrl: apiBaseUrl(baseUrl, origin),
    publicUrl: (publicUrl || `${origin}/api/v1/run/gateway`).replace(/\/+$/, ''),
    adminToken,
    adminEmails: adminEmails
      .split(',')
      .map((email) => email.trim().toLowerCase())
      .filter(Boolean),
    workspaceKey,
  }
}

// --- errors and replies -----------------------------------------------------------------------

/** An error that carries the status the router answers with. */
class GatewayError extends Error {
  status: number
  data?: Record<string, unknown>

  constructor(status: number, message: string, data?: Record<string, unknown>) {
    super(message)
    this.name = 'GatewayError'
    this.status = status
    this.data = data
  }
}

function fail(status: number, message: string, data?: Record<string, unknown>): never {
  throw new GatewayError(status, message, data)
}

const CORS_HEADERS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, content-type, if-none-match',
  'access-control-allow-methods': 'GET, POST, PATCH, DELETE, OPTIONS',
  'access-control-expose-headers': 'etag, x-apex-version, x-apex-sha256',
}

const withCors = (headers: Record<string, string> = {}) => ({ ...CORS_HEADERS, ...headers })

// --- bytes, digests and the APXW container ------------------------------------------------------

const encoder = new TextEncoder()
const decoder = new TextDecoder()

function sha256Hex(input: Uint8Array | string): string {
  return createHash('sha256').update(input).digest('hex')
}

function hmacSha256Hex(secret: string, body: string): string {
  return createHmac('sha256', secret).update(body).digest('hex')
}

function randomHex(bytes: number): string {
  return randomBytes(bytes).toString('hex')
}

function toBase64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64')
}

function fromBase64(value: string): Uint8Array {
  return new Uint8Array(Buffer.from(value, 'base64'))
}

/** Compares two secrets without an early exit; `timingSafeEqual` is not in the sandbox. */
function sameSecret(left: string, right: string): boolean {
  if (!left || !right) return false
  const a = new Uint8Array(createHash('sha256').update(left).digest())
  const b = new Uint8Array(createHash('sha256').update(right).digest())
  let diff = 0
  for (let index = 0; index < a.length; index += 1) diff |= a[index] ^ b[index]
  return diff === 0
}

/** 64 hex, a 32-byte base64 string, or a passphrase hashed to 32 bytes. */
function workspaceKeyFrom(value: string | null | undefined): Uint8Array | null {
  const trimmed = (value ?? '').trim()
  if (!trimmed) return null
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    const bytes = new Uint8Array(32)
    for (let index = 0; index < 32; index += 1) {
      bytes[index] = Number.parseInt(trimmed.slice(index * 2, index * 2 + 2), 16)
    }
    return bytes
  }
  if (/^[A-Za-z0-9+/]{43}=$/.test(trimmed)) return fromBase64(trimmed)
  return new Uint8Array(createHash('sha256').update(trimmed).digest())
}

/**
 * `"APXW" | version | nonce | AES-256-GCM(gzip(bundle))`, byte-compatible with
 * `engine/workspace/WorkspaceCipher.kt`.
 */
async function sealWorkspaceBin(json: string, key: Uint8Array): Promise<Uint8Array> {
  if (key.length !== 32) fail(500, 'the workspace key must be 32 bytes')
  const { gzipSync, gcm } = await sealer()
  const nonce = new Uint8Array(randomBytes(NONCE_BYTES))
  const sealed = gcm(key, nonce).encrypt(gzipSync(encoder.encode(json)))
  const out = new Uint8Array(5 + NONCE_BYTES + sealed.length)
  out.set([...APXW_MAGIC, APXW_VERSION], 0)
  out.set(nonce, 5)
  out.set(sealed, 5 + NONCE_BYTES)
  return out
}

function isWorkspaceBin(bytes: Uint8Array): boolean {
  return (
    bytes.length > APXW_MAGIC.length + 1 + NONCE_BYTES + 16 &&
    APXW_MAGIC.every((byte, index) => bytes[index] === byte)
  )
}

// --- rows and records --------------------------------------------------------------------------

interface Row {
  id: string | number
  data?: Record<string, unknown>
  created?: string
  updated?: string
}

const text = (value: unknown): string => (typeof value === 'string' ? value : '')
const maybeText = (value: unknown): string | null => (typeof value === 'string' && value ? value : null)
const bool = (value: unknown): boolean => value === true
const list = <T,>(value: unknown): T[] => (Array.isArray(value) ? (value as T[]) : [])

/** SQLite writes `YYYY-MM-DD HH:MM:SS`; the dashboard and the ETags want ISO instants. */
function toIso(value: string | null | undefined, fallback: string): string {
  if (!value) return fallback
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value)) return `${value.replace(' ', 'T')}.000Z`
  return value
}

const epoch = new Date(0).toISOString()

async function listRows(collection: string, filter?: Record<string, unknown>): Promise<Row[]> {
  const rows: Row[] = []
  for (let page = 1; ; page += 1) {
    const result = await $db.records.list(collection, {
      page,
      per_page: PER_PAGE,
      ...(filter ? { filter } : {}),
    })
    const items = (result?.items ?? []) as Row[]
    rows.push(...items)
    if (items.length < PER_PAGE) return rows
    if (rows.length >= (result?.total ?? 0)) return rows
  }
}

async function getRow(collection: string, id: string): Promise<Row | null> {
  const row = (await $db.records.get(collection, id)) as Row | null
  return row ?? null
}

function toApp(row: Row): AppRecord {
  const data = row.data ?? {}
  const fallback = toIso(row.updated ?? row.created, epoch)
  return {
    id: String(row.id),
    uid: text(data.uid),
    name: text(data.name),
    description: text(data.description),
    version: maybeText(data.version),
    schemaId: maybeText(data.schema_id),
    verified: bool(data.verified),
    manifestId: maybeText(data.manifest_id),
    workspaceKey: maybeText(data.workspace_key),
    ownerId: maybeText(data.owner_id),
    ownerEmail: maybeText(data.owner_email),
    expiresAt: maybeText(data.expires_at),
    revoked: bool(data.revoked),
    plan: text(data.plan) || 'standard',
    webhooks: list<WebhookEndpoint>(data.webhooks),
    webhookLog: list<WebhookDelivery>(data.webhook_log),
    publishedAt: maybeText(data.published_at),
    createdAt: toIso(row.created, fallback),
    updatedAt: toIso(row.updated ?? row.created, fallback),
  }
}

function toSchema(row: Row): SchemaRecord {
  const data = row.data ?? {}
  const fallback = toIso(row.updated ?? row.created, epoch)
  return {
    id: String(row.id),
    appId: text(data.app_id),
    name: text(data.name),
    version: text(data.version),
    jsonFile: text(data.json_file),
    sha256: text(data.sha256),
    size: typeof data.size === 'number' ? data.size : 0,
    verified: bool(data.verified),
    verifiedAt: maybeText(data.verified_at),
    notes: text(data.notes),
    uploadedAt: toIso(text(data.uploaded_at) || row.created, fallback),
  }
}

function toRequest(row: Row): WorkspaceRequest {
  const data = row.data ?? {}
  const fallback = toIso(row.updated ?? row.created, epoch)
  return {
    id: String(row.id),
    userId: text(data.user_id),
    email: text(data.email),
    name: text(data.name),
    slug: text(data.slug),
    description: text(data.description),
    platform: text(data.platform),
    status: (text(data.status) || 'pending') as RequestStatus,
    adminNote: text(data.admin_note),
    appUid: maybeText(data.app_uid),
    createdAt: toIso(text(data.created_at) || row.created, fallback),
    updatedAt: toIso(text(data.updated_at) || row.updated, fallback),
    decidedAt: maybeText(data.decided_at),
  }
}

function toComplaint(row: Row): Complaint {
  const data = row.data ?? {}
  const fallback = toIso(row.updated ?? row.created, epoch)
  return {
    id: String(row.id),
    userId: text(data.user_id),
    email: text(data.email),
    subject: text(data.subject),
    message: text(data.message),
    category: text(data.category) || 'general',
    severity: (text(data.severity) || 'normal') as Complaint['severity'],
    appUid: maybeText(data.app_uid),
    status: (text(data.status) || 'open') as Complaint['status'],
    adminNote: text(data.admin_note),
    createdAt: toIso(text(data.created_at) || row.created, fallback),
    updatedAt: toIso(text(data.updated_at) || row.updated, fallback),
  }
}

// --- apps -------------------------------------------------------------------------------------

async function listApps(): Promise<AppRecord[]> {
  const rows = await listRows(APPS)
  return rows.map(toApp).sort((left, right) => left.uid.localeCompare(right.uid))
}

async function getApp(uid: string): Promise<AppRecord | null> {
  const rows = await listRows(APPS, { uid })
  return rows.length > 0 ? toApp(rows[0]) : null
}

async function requireApp(uid: string): Promise<AppRecord> {
  const app = await getApp(uid)
  if (!app) fail(404, `unknown app "${uid}"`)
  return app
}

interface AppInput {
  uid: string
  name: string
  description: string
  manifestId?: string | null
  workspaceKey?: string | null
  ownerId?: string | null
  ownerEmail?: string | null
  expiresAt?: string | null
  plan?: string
}

async function createApp(input: AppInput): Promise<AppRecord> {
  const created = await $db.records.create(APPS, {
    uid: input.uid,
    name: input.name,
    description: input.description,
    version: null,
    schema_id: null,
    verified: false,
    manifest_id: input.manifestId ?? null,
    workspace_key: input.workspaceKey ?? null,
    owner_id: input.ownerId ?? null,
    owner_email: input.ownerEmail ?? null,
    expires_at: input.expiresAt ?? null,
    revoked: false,
    plan: input.plan ?? 'standard',
    webhooks: [],
    webhook_log: [],
    published_at: null,
  })
  const row = await getRow(APPS, String(created.id))
  return toApp(row ?? { id: created.id, data: {} })
}

async function updateApp(uid: string, patch: Partial<AppRecord>): Promise<AppRecord> {
  const app = await requireApp(uid)
  const data: Record<string, unknown> = {}
  const assign = (key: string, value: unknown) => {
    if (value !== undefined) data[key] = value
  }
  assign('name', patch.name)
  assign('description', patch.description)
  assign('version', patch.version)
  assign('schema_id', patch.schemaId)
  assign('verified', patch.verified)
  assign('manifest_id', patch.manifestId)
  assign('workspace_key', patch.workspaceKey)
  assign('owner_id', patch.ownerId)
  assign('owner_email', patch.ownerEmail)
  assign('expires_at', patch.expiresAt)
  assign('revoked', patch.revoked)
  assign('plan', patch.plan)
  assign('webhooks', patch.webhooks)
  assign('webhook_log', patch.webhookLog)
  assign('published_at', patch.publishedAt)
  if (Object.keys(data).length > 0) await $db.records.update(APPS, app.id, data)
  const row = await getRow(APPS, app.id)
  return toApp(row ?? { id: app.id, data: {} })
}

// --- developers: workspace owners, their licence credits and caps -------------------------------
//
// The admin owns the terminal and hands a developer a budget: how many workspaces they may publish
// (`max_workspaces`) and how many licence-days they may spend (`credits`, capped per workspace by
// `max_licence_days`). Every day a workspace is licensed for is drawn from that budget, so a
// developer cannot outlive the subscription the admin sold them. Users themselves are ApexKit's;
// this row only records the budget for an ApexKit account.

const DEVELOPERS = 'developers'

interface DeveloperRecord {
  id: string
  userId: string
  email: string
  credits: number
  maxWorkspaces: number
  maxLicenceDays: number
  active: boolean
}

function toDeveloper(row: Row): DeveloperRecord {
  const data = row.data ?? {}
  return {
    id: String(row.id),
    userId: String(data.user_id ?? ''),
    email: String(data.email ?? '').toLowerCase(),
    credits: Number(data.credits ?? 0),
    maxWorkspaces: Number(data.max_workspaces ?? 0),
    maxLicenceDays: Number(data.max_licence_days ?? 0),
    active: data.active === undefined ? true : Boolean(data.active),
  }
}

async function listDevelopers(): Promise<DeveloperRecord[]> {
  const rows = await listRows(DEVELOPERS)
  return rows.map(toDeveloper).sort((left, right) => left.email.localeCompare(right.email))
}

async function developerByEmail(email: string): Promise<DeveloperRecord | null> {
  const rows = await listRows(DEVELOPERS, { email: email.toLowerCase() })
  return rows.length > 0 ? toDeveloper(rows[0]) : null
}

/** The caller's budget row, or null when they are not a workspace owner. */
async function developerFor(settings: Settings, user: SessionUser | null): Promise<DeveloperRecord | null> {
  if (!user) return null
  const developer = await developerByEmail(user.email)
  return developer && developer.active ? developer : null
}

function developerView(developer: DeveloperRecord, usedWorkspaces: number) {
  return {
    id: developer.id,
    email: developer.email,
    userId: developer.userId,
    credits: developer.credits,
    maxWorkspaces: developer.maxWorkspaces,
    maxLicenceDays: developer.maxLicenceDays,
    active: developer.active,
    usedWorkspaces,
  }
}

async function ownedApps(developer: DeveloperRecord): Promise<AppRecord[]> {
  const apps = await listApps()
  return apps.filter(
    (app) =>
      (developer.userId && app.ownerId === developer.userId) ||
      (app.ownerEmail && app.ownerEmail === developer.email),
  )
}

/** Licence length in whole days, from a `days` count or an absolute `expires_at`. */
function licenceDays(requested: { days?: unknown; expiresAt?: unknown }, now = new Date()): number | null {
  if (requested.days !== undefined && requested.days !== null && requested.days !== '') {
    const days = Math.floor(Number(requested.days))
    if (!Number.isFinite(days) || days <= 0) fail(422, 'days must be a positive whole number')
    return days
  }
  if (requested.expiresAt !== undefined && requested.expiresAt !== null && requested.expiresAt !== '') {
    const at = parseExpiry(requested.expiresAt)
    const days = Math.ceil((new Date(at).getTime() - now.getTime()) / 86_400_000)
    return Math.max(1, days)
  }
  return null
}

function expiryFromDays(days: number, now = new Date()): string {
  return new Date(now.getTime() + days * 86_400_000).toISOString()
}

/** Charges `days` against the developer's budget, refusing what they cannot afford. */
async function spendCredits(developer: DeveloperRecord, days: number): Promise<DeveloperRecord> {
  if (developer.maxLicenceDays > 0 && days > developer.maxLicenceDays) {
    fail(402, `a licence may not exceed ${developer.maxLicenceDays} day(s)`)
  }
  if (days > developer.credits) {
    fail(402, `not enough credits: ${developer.credits} day(s) left, ${days} requested`)
  }
  await $db.records.update(DEVELOPERS, developer.id, { credits: developer.credits - days })
  return { ...developer, credits: developer.credits - days }
}

interface WorkspaceCaller {
  settings: Settings
  base: string
  user: SessionUser | null
  developer: DeveloperRecord | null
  isAdmin: boolean
}

/** Admin (the app owner) or a developer with a budget; anyone else has no workspace access. */
async function workspaceCaller(c: Context): Promise<WorkspaceCaller> {
  const { settings, base, user } = await contextFor(c)
  // The machine token is the CI publisher: it owns everything, but it is not an account.
  const presented = bearerOf(c.req.raw as EdgeRequest)
  if (presented && settings.adminToken && sameSecret(presented, settings.adminToken)) {
    return { settings, base, user: null, developer: null, isAdmin: true }
  }
  if (!user) fail(401, 'sign in to continue')
  if (user.role === 'admin') return { settings, base, user, developer: null, isAdmin: true }
  const developer = await developerFor(settings, user)
  if (!developer) fail(403, 'a workspace owner account is required')
  return { settings, base, user, developer, isAdmin: false }
}

/** A developer only ever sees their own workspaces; a stranger's uid reads as unknown. */
function assertOwns(caller: WorkspaceCaller, app: AppRecord): void {
  if (caller.isAdmin) return
  const budget = caller.developer!
  const mine =
    (budget.userId && app.ownerId === budget.userId) ||
    (budget.email && app.ownerEmail === budget.email)
  if (!mine) fail(404, `unknown app "${app.uid}"`)
}

async function ownedByCaller(caller: WorkspaceCaller): Promise<AppRecord[]> {
  const apps = await listApps()
  if (caller.isAdmin) return apps
  const budget = caller.developer!
  return apps.filter(
    (app) =>
      (budget.userId && app.ownerId === budget.userId) ||
      (budget.email && app.ownerEmail === budget.email),
  )
}

/** A non-negative whole number from a request body, defaulted when absent. */
function wholeNumber(value: unknown, field: string, fallback: number): number {
  if (value === undefined || value === null || value === '') return fallback
  const number = Number(value)
  if (!Number.isFinite(number) || number < 0) fail(422, `${field} must be zero or a positive number`)
  return Math.floor(number)
}

/**
 * The ApexKit account id for an email, when the deployment configured an admin token to ask with.
 * The budget keys on the email either way, so a missing token is not fatal.
 */
async function apexUserId(settings: Settings, email: string): Promise<string> {
  if (!settings.adminToken) return ''
  try {
    const response = await fetch(`${settings.baseUrl}/api/v1/admin/users?per_page=${PER_PAGE}`, {
      headers: { authorization: `Bearer ${settings.adminToken}` },
    })
    if (!response.ok) return ''
    const payload = (await response.json()) as { items?: Array<{ id: string | number; email: string }> }
    const match = (payload.items ?? []).find((user) => user.email.toLowerCase() === email)
    return match ? String(match.id) : ''
  } catch {
    return ''
  }
}

async function deleteApp(uid: string): Promise<void> {
  const app = await getApp(uid)
  if (app) await $db.records.delete(APPS, app.id)
}

// --- schemas ----------------------------------------------------------------------------------

async function listSchemas(appId: string): Promise<SchemaRecord[]> {
  const rows = await listRows(SCHEMAS, { app_id: appId })
  return rows
    .map(toSchema)
    .sort((left, right) => right.uploadedAt.localeCompare(left.uploadedAt) || Number(right.id) - Number(left.id))
}

async function getSchema(id: string): Promise<SchemaRecord | null> {
  const row = await getRow(SCHEMAS, id)
  return row ? toSchema(row) : null
}

async function requireSchema(app: AppRecord, schemaId: string): Promise<SchemaRecord> {
  const schema = await getSchema(schemaId)
  if (!schema || schema.appId !== app.uid) fail(404, `app "${app.uid}" has no schema ${schemaId}`)
  return schema
}

interface SchemaInput {
  appId: string
  name: string
  version: string
  jsonFile: string
  sha256: string
  size: number
  notes?: string
  uploadedAt?: string
}

async function createSchema(input: SchemaInput): Promise<SchemaRecord> {
  const created = await $db.records.create(SCHEMAS, {
    app_id: input.appId,
    name: input.name,
    version: input.version,
    json_file: input.jsonFile,
    sha256: input.sha256,
    size: input.size,
    verified: false,
    verified_at: null,
    notes: input.notes ?? '',
    uploaded_at: input.uploadedAt ?? new Date().toISOString(),
  })
  const row = await getRow(SCHEMAS, String(created.id))
  return toSchema(row ?? { id: created.id, data: {} })
}

async function updateSchema(id: string, patch: Partial<SchemaRecord>): Promise<SchemaRecord> {
  const schema = await getSchema(id)
  if (!schema) fail(404, `unknown schema "${id}"`)
  const data: Record<string, unknown> = {}
  if (patch.verified !== undefined) data.verified = patch.verified
  if (patch.verifiedAt !== undefined) data.verified_at = patch.verifiedAt
  if (patch.notes !== undefined) data.notes = patch.notes
  if (patch.name !== undefined) data.name = patch.name
  if (Object.keys(data).length > 0) await $db.records.update(SCHEMAS, schema.id, data)
  const row = await getRow(SCHEMAS, schema.id)
  return toSchema(row ?? { id: schema.id, data: {} })
}

async function deleteSchema(id: string): Promise<void> {
  const row = await getRow(SCHEMAS, id)
  const file = row ? toSchema(row).jsonFile : ''
  await $db.records.delete(SCHEMAS, id)
  if (file) await $files.delete(file).catch(() => {})
}

// --- stored documents -------------------------------------------------------------------------

async function storeJson(bytes: Uint8Array, filename: string): Promise<string> {
  const stored = await $files.save(filename, toBase64(bytes), 'application/json')
  return stored.filename
}

async function readJson(schema: SchemaRecord): Promise<string> {
  if (!schema.jsonFile) fail(500, `schema ${schema.id} has no stored document`)
  return decoder.decode(fromBase64(await $files.read(schema.jsonFile)))
}

// --- webhooks ---------------------------------------------------------------------------------

interface Notify {
  (): Promise<WebhookDelivery[]>
}

const isWebhookEvent = (value: string): value is WebhookEvent =>
  (WEBHOOK_EVENTS as readonly string[]).includes(value)

function newWebhookEndpoint(input: { url: string; events?: string[]; secret?: string }): WebhookEndpoint {
  return {
    id: `wh_${randomHex(8)}`,
    url: input.url,
    events: input.events?.length ? input.events : [...WEBHOOK_EVENTS],
    secret: input.secret?.trim() || `whsec_${randomHex(24)}`,
    active: true,
    createdAt: new Date().toISOString(),
  }
}

function signWebhook(secret: string, body: string): string {
  return `sha256=${hmacSha256Hex(secret, body)}`
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) => setTimeout(() => reject(new Error(`timeout after ${ms}ms`)), ms)),
  ])
}

function deliveryOf(
  id: string,
  event: string,
  url: string,
  ok: boolean,
  status: number | null,
  error: string | null,
  attempts: number,
): WebhookDelivery {
  return { id, event, url, ok, status, error, attempts, at: new Date().toISOString() }
}

/**
 * Best-effort fan-out: a broken receiver never fails the publish that triggered it. The signature
 * is computed over the exact body, so a receiver can verify before parsing.
 */
async function dispatch(app: AppRecord, event: WebhookEvent | 'ping', data: unknown): Promise<WebhookDelivery[]> {
  // `ping` is the dashboard's test action, so it bypasses the subscription filter.
  const endpoints = (app.webhooks ?? []).filter(
    (endpoint) =>
      endpoint.active && (event === 'ping' || endpoint.events.length === 0 || endpoint.events.includes(event)),
  )
  if (endpoints.length === 0) return []
  const attempts = 3
  return Promise.all(
    endpoints.map(async (endpoint) => {
      const deliveryId = `evt_${randomHex(16)}`
      const body = JSON.stringify({
        id: deliveryId,
        event,
        createdAt: new Date().toISOString(),
        app: { uid: app.uid, manifestId: app.manifestId, name: app.name },
        data,
      })
      let status: number | null = null
      let error: string | null = null
      for (let attempt = 1; attempt <= attempts; attempt += 1) {
        try {
          const response = await withTimeout(
            fetch(endpoint.url, {
              method: 'POST',
              headers: {
                'content-type': 'application/json',
                'user-agent': 'apex-gateway/0.2',
                'x-apex-event': event,
                'x-apex-delivery': deliveryId,
                'x-apex-signature': signWebhook(endpoint.secret, body),
              },
              body,
            }),
            5000,
          )
          status = response.status
          error = response.ok ? null : `HTTP ${response.status}`
          if (response.ok) return deliveryOf(deliveryId, event, endpoint.url, true, status, null, attempt)
        } catch (cause) {
          status = null
          error = cause instanceof Error ? cause.message : String(cause)
        }
        if (attempt < attempts) await $util.sleep(200 * attempt)
      }
      return deliveryOf(deliveryId, event, endpoint.url, false, status, error, attempts)
    }),
  )
}

/** Newest first, capped so an app record cannot grow without bound. */
function appendDeliveryLog(log: WebhookDelivery[] | undefined, entries: WebhookDelivery[]): WebhookDelivery[] {
  if (entries.length === 0) return log ?? []
  return [...entries, ...(log ?? [])].slice(0, 25)
}

/** Logs deliveries onto the app record, so the dashboard can show what was sent. */
async function recordDeliveries(uid: string, deliveries: WebhookDelivery[]): Promise<WebhookDelivery[]> {
  if (deliveries.length === 0) return deliveries
  const app = await getApp(uid)
  if (app) await updateApp(uid, { webhookLog: appendDeliveryLog(app.webhookLog, deliveries) })
  return deliveries
}

function notifyEvent(app: AppRecord, event: WebhookEvent, data: unknown): Notify {
  return () => dispatch(app, event, data).then((sent) => recordDeliveries(app.uid, sent))
}

/** Webhook fan-out is awaited: the runtime is discarded as soon as the handler settles. */
async function notify(deliveries: Notify): Promise<void> {
  try {
    await deliveries()
  } catch {
    // A broken receiver must never fail the publish that triggered it.
  }
}

// --- sessions ---------------------------------------------------------------------------------

function roleFor(settings: Settings, email: string, apexRole?: string): 'admin' | 'client' {
  if (settings.adminEmails.includes(email.toLowerCase())) return 'admin'
  if ((apexRole ?? '').toLowerCase() === 'admin') return 'admin'
  return 'client'
}

function bearerOf(req: EdgeRequest): string {
  const header = req.headers.get('authorization') ?? ''
  return header.startsWith('Bearer ') ? header.slice(7).trim() : ''
}

function sessionUser(req: EdgeRequest, settings: Settings): SessionUser | null {
  const auth = req.auth
  if (!auth || auth.email === undefined || auth.email === null) return null
  const email = String(auth.email)
  return { id: String(auth.id ?? email), email, role: roleFor(settings, email, String(auth.role ?? '')) }
}

function requireUser(req: EdgeRequest, settings: Settings): SessionUser {
  const user = sessionUser(req, settings)
  if (!user) fail(401, 'sign in to continue')
  return user
}

function requireAdminUser(req: EdgeRequest, settings: Settings): SessionUser {
  const user = requireUser(req, settings)
  if (user.role !== 'admin') fail(403, 'administrator access required')
  return user
}

/** `/api/apps/**`: the machine token (CI) or an admin account. */
function requireAdminAccess(req: EdgeRequest, settings: Settings): SessionUser | null {
  const presented = bearerOf(req)
  if (presented && settings.adminToken && sameSecret(presented, settings.adminToken)) return null
  const user = sessionUser(req, settings)
  if (user?.role === 'admin') return user
  if (!settings.adminToken && !user) {
    fail(503, 'GATEWAY_ADMIN_TOKEN is not set and nobody is signed in; the admin API is disabled')
  }
  if (presented || user) fail(403, 'administrator access required')
  fail(401, 'admin token or an admin session is required')
}

// --- accounts ---------------------------------------------------------------------------------


// --- validation -------------------------------------------------------------------------------

function assertUid(value: unknown): string {
  const uid = String(value ?? '').trim()
  if (!UID_PATTERN.test(uid)) fail(422, 'app uid must be 2-49 chars of a-z, 0-9, "-" or "_"')
  return uid
}

/**
 * The handset's own rule for `manifest.id` (`WorkspaceBundleCodec.validateManifest`).
 *
 * A dashed value here is stamped into every sealed bundle and every phone answers
 * "Rejected: not a workspace bundle (workspace id '…' must be lowercase letters, digits or '_')",
 * so the uid's dash-friendly slug never becomes the manifest id by accident.
 */
function assertManifestId(value: unknown): string | null {
  const id = String(value ?? '').trim()
  if (!id) return null
  if (!MANIFEST_ID_PATTERN.test(id)) {
    fail(422, `manifest id '${id}' must be 2-40 lowercase letters, digits or "_" (the handset refuses anything else)`, {
      suggestion: id.toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '') || null,
    })
  }
  return id
}

function assertVersion(value: unknown): string {
  const version = String(value ?? '').trim()
  if (!VERSION_PATTERN.test(version)) {
    fail(422, 'version must be 1-32 chars of letters, digits, ".", "_", "+" or "-"')
  }
  return version
}

function parseDocument(bytes: Uint8Array): { text: string; parsed: Record<string, unknown> } {
  if (bytes.length === 0) fail(422, 'empty body; upload a JSON document')
  if (bytes.length > MAX_SCHEMA_BYTES) fail(413, `document is larger than ${MAX_SCHEMA_BYTES} bytes`)
  const document = decoder.decode(bytes)
  let parsed: unknown
  try {
    parsed = JSON.parse(document)
  } catch (cause) {
    fail(422, `not valid JSON: ${cause instanceof Error ? cause.message : String(cause)}`)
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    fail(422, 'the document must be a JSON object')
  }
  return { text: document, parsed: parsed as Record<string, unknown> }
}

/** `manifest.version` when it is a string, else the dev-server's `meta.version` triple. */
function versionOf(parsed: Record<string, unknown>): string | null {
  const manifest = parsed.manifest as Record<string, unknown> | undefined
  const direct = manifest?.version ?? parsed.version
  if (typeof direct === 'string' && direct.trim()) return direct.trim()
  const meta = (parsed.meta as Record<string, unknown> | undefined)?.version
  const parts = (meta ?? direct) as Record<string, unknown> | undefined
  if (parts && typeof parts === 'object' && typeof parts.major === 'number') {
    return `${parts.major}.${Number(parts.minor ?? 0)}.${Number(parts.patch ?? 0)}`
  }
  return null
}

/** `manifest.id` is the workspace id the handset stores the bundle under. */
function manifestIdOf(parsed: Record<string, unknown>): string | null {
  const manifest = parsed.manifest
  if (!manifest || typeof manifest !== 'object') return null
  const id = (manifest as Record<string, unknown>).id
  return typeof id === 'string' && id.trim() ? id.trim() : null
}

/** `2026-12-31`, `2026-12-31T23:00:00Z` or a number of days from now. */
function parseExpiry(value: unknown, now: Date = new Date()): string {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return new Date(now.getTime() + value * 86_400_000).toISOString()
  }
  const raw = String(value ?? '').trim()
  if (!raw) fail(422, 'expiry is required')
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    const endOfDay = new Date(`${raw}T23:59:59.999Z`)
    if (Number.isNaN(endOfDay.getTime())) fail(422, 'expiry must be an ISO date')
    return endOfDay.toISOString()
  }
  const parsed = Date.parse(raw)
  if (Number.isNaN(parsed)) fail(422, 'expiry must be an ISO date or a day count')
  return new Date(parsed).toISOString()
}

function slugify(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 49)
}

function optionalKey(value: unknown): string | null {
  const raw = typeof value === 'string' ? value.trim() : ''
  if (!raw) return null
  if (!workspaceKeyFrom(raw)) fail(422, 'workspaceKey must be 32 bytes (64 hex, base64 or passphrase)')
  return raw
}

function normaliseEvents(value: unknown): string[] {
  if (value === undefined || value === null || value === '') return []
  const entries = (Array.isArray(value) ? value : String(value).split(','))
    .map((entry) => String(entry).trim())
    .filter(Boolean)
  const unknown = entries.filter((event) => !isWebhookEvent(event))
  if (unknown.length > 0) fail(422, `unknown webhook events: ${unknown.join(', ')}`)
  return entries
}

/** Expiry and revocation are evaluated at read time, so no cron job has to flip a flag. */
function appStatus(app: AppRecord, now: Date = new Date()): AppStatus {
  if (app.revoked) return 'revoked'
  if (app.expiresAt) {
    const expires = Date.parse(app.expiresAt)
    if (Number.isFinite(expires) && expires <= now.getTime()) return 'expired'
  }
  return app.verified ? 'active' : 'draft'
}

// --- summaries --------------------------------------------------------------------------------

function urlsFor(app: AppRecord, base = '') {
  const prefix = base.replace(/\/+$/, '')
  return {
    index: `${prefix}/api/workspaces/${app.uid}/index.json`,
    bin: `${prefix}/api/workspaces/${app.uid}/workspace.bin`,
    share: `${prefix}/api/workspaces/${app.uid}/share`,
  }
}

function summarise(app: AppRecord, schemaCount: number, now: Date, base: string) {
  return {
    uid: app.uid,
    name: app.name,
    description: app.description,
    manifestId: app.manifestId,
    version: app.version,
    verified: app.verified,
    status: appStatus(app, now),
    ownerId: app.ownerId,
    ownerEmail: app.ownerEmail,
    expiresAt: app.expiresAt,
    revoked: app.revoked,
    plan: app.plan,
    publishedAt: app.publishedAt,
    schemaCount,
    updatedAt: app.updatedAt,
    urls: urlsFor(app, base),
  }
}

async function summaryOf(app: AppRecord, base: string) {
  return summarise(app, (await listSchemas(app.uid)).length, new Date(), base)
}


// --- apps and schemas -------------------------------------------------------------------------

async function listAppsSummary(base: string, only?: AppRecord[]) {
  const apps = only ?? (await listApps())
  const summaries: Array<ReturnType<typeof summarise>> = []
  for (const app of apps) summaries.push(await summaryOf(app, base))
  return { count: summaries.length, apps: summaries }
}

async function appDetail(uid: string, base: string) {
  const app = await requireApp(uid)
  const schemas = await listSchemas(app.uid)
  return {
    app: summarise(app, schemas.length, new Date(), base),
    schemas,
    webhooks: app.webhooks,
    deliveries: app.webhookLog,
  }
}

async function createAppRecord(
  caller: WorkspaceCaller,
  input: {
    uid?: unknown
    name?: unknown
    description?: unknown
    manifestId?: unknown
    workspaceKey?: unknown
    days?: unknown
    expiresAt?: unknown
    ownerId?: unknown
    ownerEmail?: unknown
  },
) {
  const { base, user, developer, isAdmin } = caller
  const uid = assertUid(input.uid)
  if (await getApp(uid)) fail(409, `app "${uid}" already exists`)

  // A developer publishes inside the budget the admin gave them; the admin owns the terminal and
  // is not capped. Everything is validated before the row exists, so a refusal leaves no app.
  let expiresAt: string | null = null
  let charge = 0
  if (isAdmin) {
    const days = licenceDays(input)
    expiresAt = days ? expiryFromDays(days) : input.expiresAt ? parseExpiry(input.expiresAt) : null
  } else {
    const budget = developer!
    const owned = await ownedApps(budget)
    if (budget.maxWorkspaces > 0 && owned.length >= budget.maxWorkspaces) {
      fail(402, `workspace limit reached (${budget.maxWorkspaces})`)
    }
    charge = licenceDays(input) ?? Math.min(budget.maxLicenceDays || budget.credits, budget.credits)
    if (charge <= 0) fail(402, 'no credits left; ask the administrator for more')
    if (budget.maxLicenceDays > 0 && charge > budget.maxLicenceDays) {
      fail(402, `a licence may not exceed ${budget.maxLicenceDays} day(s)`)
    }
    if (charge > budget.credits) {
      fail(402, `not enough credits: ${budget.credits} day(s) left, ${charge} requested`)
    }
    expiresAt = expiryFromDays(charge)
  }

  const app = await createApp({
    uid,
    name: String(input.name ?? uid).trim() || uid,
    description: String(input.description ?? '').trim(),
    manifestId: assertManifestId(input.manifestId),
    workspaceKey: optionalKey(input.workspaceKey),
    ownerId: isAdmin ? (input.ownerId ? String(input.ownerId) : null) : user!.id,
    ownerEmail: isAdmin
      ? input.ownerEmail
        ? String(input.ownerEmail).trim().toLowerCase()
        : null
      : user!.email,
    expiresAt,
  })
  if (charge > 0) {
    try {
      await spendCredits(developer!, charge)
    } catch (cause) {
      await deleteApp(uid)
      throw cause
    }
  }
  return {
    app: await summaryOf(app, base),
    notify: notifyEvent(app, 'app.created', { uid: app.uid, name: app.name }),
  }
}

async function updateAppRecord(
  base: string,
  uid: string,
  patch: { name?: unknown; description?: unknown; manifestId?: unknown; workspaceKey?: unknown },
) {
  const app = await requireApp(uid)
  const updated = await updateApp(uid, {
    name: patch.name !== undefined ? String(patch.name).trim() || app.name : undefined,
    description: patch.description !== undefined ? String(patch.description).trim() : undefined,
    manifestId: patch.manifestId !== undefined ? assertManifestId(patch.manifestId) : undefined,
    workspaceKey: patch.workspaceKey !== undefined ? optionalKey(patch.workspaceKey) : undefined,
  })
  return {
    app: await summaryOf(updated, base),
    notify: notifyEvent(updated, 'app.updated', { uid, name: updated.name }),
  }
}

async function deleteAppRecord(uid: string) {
  const app = await requireApp(uid)
  const notify = notifyEvent(app, 'app.deleted', { uid })
  // The version rows belong to the app: leaving them behind makes the uid unusable on recreate,
  // because a re-upload of the same version would collide with an orphan.
  for (const schema of await listSchemas(uid)) await deleteSchema(schema.id)
  await deleteApp(uid)
  return { deleted: true as const, notify }
}

/** Packs an uploaded workspace folder and turns a bad tree into a 422 with its issues. */
async function packUpload(bytes: Uint8Array) {
  try {
    return await packWorkspaceUpload(bytes, async (data) => (await sealer()).unzipSync(data))
  } catch (cause) {
    if (cause instanceof WorkspaceBundleError) {
      fail(422, cause.message, { issues: cause.issues })
    }
    throw cause
  }
}

async function publishSchemaRecord(
  base: string,
  uid: string,
  input: { bytes: Uint8Array; version: unknown; name?: unknown; notes?: unknown },
) {
  const app = await requireApp(uid)
  const packed = await packUpload(input.bytes)
  const bytes = encoder.encode(packed.document)
  const { parsed } = parseDocument(bytes)
  const version = assertVersion(input.version || versionOf(parsed) || '')
  const digest = sha256Hex(bytes)

  const existing = (await listSchemas(uid)).find((schema) => schema.version === version)
  if (existing) {
    fail(409, `version ${version} already exists (${existing.id}); bump the version`, { schemaId: existing.id })
  }

  const jsonFile = await storeJson(bytes, `${uid}-${version}.json`)
  const schema = await createSchema({
    appId: uid,
    name: String(input.name ?? `${uid} ${version}`).trim() || `${uid} ${version}`,
    version,
    jsonFile,
    sha256: digest,
    size: bytes.length,
    notes: String(input.notes ?? '').trim(),
    uploadedAt: new Date().toISOString(),
  })

  const manifestId = manifestIdOf(parsed)
  if (manifestId && !app.manifestId) await updateApp(uid, { manifestId })

  return {
    schema,
    structure: packed.structure,
    notify: notifyEvent(app, 'schema.uploaded', {
      schemaId: schema.id,
      version: schema.version,
      sha256: schema.sha256,
      size: schema.size,
      manifestId: manifestId ?? app.manifestId,
      verified: false,
    }),
  }
}

async function verifySchemaRecord(base: string, uid: string, schemaId: string) {
  const app = await requireApp(uid)
  const schema = await requireSchema(app, schemaId)
  const alreadyPublished = app.schemaId === schema.id && schema.verified
  const publishedAt = new Date().toISOString()
  const verified = await updateSchema(schema.id, { verified: true, verifiedAt: publishedAt })
  const manifestId = await manifestIdFrom(verified)
  const updated = await updateApp(uid, {
    version: verified.version,
    schemaId: verified.id,
    verified: true,
    publishedAt,
    manifestId: app.manifestId ?? manifestId,
  })

  return {
    app: await summaryOf(updated, base),
    schema: verified,
    alreadyPublished,
    notify: alreadyPublished
      ? async () => []
      : notifyEvent(updated, 'schema.verified', {
          schemaId: verified.id,
          version: verified.version,
          sha256: verified.sha256,
          size: verified.size,
          manifestId: updated.manifestId,
          binUrl: urlsFor(updated, base).bin,
        }),
  }
}

async function rejectSchemaRecord(uid: string, schemaId: string, reason?: unknown) {
  const app = await requireApp(uid)
  const schema = await requireSchema(app, schemaId)
  const wasPublished = app.schemaId === schema.id
  const rejected = await updateSchema(schema.id, { verified: false, verifiedAt: null })
  if (wasPublished) {
    await updateApp(uid, { version: null, schemaId: null, verified: false, publishedAt: null })
  }
  return {
    schema: rejected,
    unpublished: wasPublished,
    notify: notifyEvent(app, 'schema.rejected', {
      schemaId: rejected.id,
      version: rejected.version,
      reason: String(reason ?? '').trim() || null,
      unpublished: wasPublished,
    }),
  }
}

async function deleteSchemaRecord(uid: string, schemaId: string) {
  const app = await requireApp(uid)
  const schema = await requireSchema(app, schemaId)
  if (app.schemaId === schema.id) fail(409, 'this version is published; reject it before deleting')
  await deleteSchema(schema.id)
  return {
    deleted: true as const,
    notify: notifyEvent(app, 'schema.deleted', { schemaId: schema.id, version: schema.version }),
  }
}

async function schemaDocument(uid: string, schemaId: string) {
  const app = await requireApp(uid)
  const schema = await requireSchema(app, schemaId)
  return { schema, document: await readJson(schema) }
}

/**
 * Re-scans a stored version and reports the controls that will be stamped on it.
 *
 * The upload scan is a one-off answer about a zip that is no longer on the server — only the
 * packed document it became is kept — so this reads what is actually stored, so an operator can
 * confirm the tree the gateway will serve (and the licence it will attach) before a handset
 * installs it.
 */
async function schemaStructure(settings: Settings, uid: string, schemaId: string) {
  const { schema, document } = await schemaDocument(uid, schemaId)
  const app = await requireApp(uid)
  const structure = packWorkspaceDocument(encoder.encode(document)).structure
  const controls = injectWorkspaceControls(document, {
    uid: app.uid,
    manifestId: app.manifestId,
    expiresAt: app.expiresAt,
    plan: app.plan,
    issuedAt: app.publishedAt ?? app.createdAt,
    baseUrl: `${settings.publicUrl}/api/workspaces`,
    slug: app.uid,
  })
  const stamped = JSON.parse(controls) as { manifest?: { access?: unknown } }
  const sealed = Boolean(
    app.workspaceKey ? workspaceKeyFrom(app.workspaceKey) : workspaceKeyFrom(settings.workspaceKey),
  )
  return {
    schema,
    structure,
    published: app.schemaId === schema.id && app.verified,
    access: stamped.manifest?.access ?? null,
    served: {
      index: `${settings.publicUrl}${urlsFor(app).index}`,
      bin: sealed ? `${settings.publicUrl}${urlsFor(app).bin}` : null,
    },
    status: appStatus(app, new Date()),
  }
}

// --- webhooks ---------------------------------------------------------------------------------

async function addWebhookRecord(uid: string, input: { url?: unknown; events?: unknown; secret?: unknown }) {
  const app = await requireApp(uid)
  const url = String(input.url ?? '').trim()
  if (!/^https?:\/\/[^\s]+$/.test(url)) fail(422, 'webhook url must be an http(s) URL')
  const endpoint = newWebhookEndpoint({
    url,
    events: normaliseEvents(input.events),
    secret: typeof input.secret === 'string' ? input.secret : undefined,
  })
  await updateApp(uid, { webhooks: [...app.webhooks, endpoint] })
  return endpoint
}

async function removeWebhookRecord(uid: string, hookId: string) {
  const app = await requireApp(uid)
  const remaining = app.webhooks.filter((endpoint) => endpoint.id !== hookId)
  if (remaining.length === app.webhooks.length) fail(404, `no webhook ${hookId}`)
  await updateApp(uid, { webhooks: remaining })
  return { deleted: true as const, id: hookId }
}

async function testWebhookRecord(uid: string, hookId: string) {
  const app = await requireApp(uid)
  const endpoint = app.webhooks.find((hook) => hook.id === hookId)
  if (!endpoint) fail(404, `no webhook ${hookId}`)
  const deliveries = await dispatch({ ...app, webhooks: [endpoint] }, 'ping', {
    uid,
    message: 'apex gateway test delivery',
  })
  await recordDeliveries(uid, deliveries)
  return { deliveries }
}


// --- public workspace surface -----------------------------------------------------------------

async function publishedSchema(app: AppRecord): Promise<SchemaRecord | null> {
  if (!app.verified || !app.schemaId) return null
  const schema = await getSchema(app.schemaId)
  return schema && schema.verified ? schema : null
}

async function manifestIdFrom(schema: SchemaRecord): Promise<string | null> {
  try {
    const { parsed } = parseDocument(encoder.encode(await readJson(schema)))
    return manifestIdOf(parsed)
  } catch {
    return null
  }
}

/** Every app with a verified version, in the shape `DevWorkspaceImport.parseCatalogue` reads. */
async function workspaceCatalogue(base: string) {
  const apps = await listApps()
  const now = new Date()
  const workspaces: Array<Record<string, unknown>> = []
  for (const app of apps) {
    if (appStatus(app, now) !== 'active') continue
    const published = await publishedSchema(app)
    if (!published) continue
    workspaces.push({
      slug: app.uid,
      manifestId: app.manifestId ?? app.uid,
      title: app.name,
      subtitle: app.description,
      version: published.version,
      sha256: published.sha256,
      size: published.size,
      verifiedAt: published.verifiedAt,
      android: true,
      ...urlsFor(app, base),
    })
  }
  return { count: workspaces.length, workspaces }
}

/** Resolves a slug or `manifest.id` to the currently published, verified schema. */
async function resolvePublished(slug: string) {
  const apps = await listApps()
  const app = apps.find((candidate) => candidate.uid === slug || candidate.manifestId === slug)
  if (!app) fail(404, `unknown workspace "${slug}"`)
  const status = appStatus(app, new Date())
  if (status === 'expired') {
    fail(410, `workspace "${app.uid}" expired on ${app.expiresAt}; renew it in the dashboard`, {
      status,
      expiresAt: app.expiresAt,
    })
  }
  if (status === 'revoked') fail(403, `workspace "${app.uid}" was revoked by an administrator`, { status })
  const schema = await publishedSchema(app)
  if (!schema) fail(404, `workspace "${app.uid}" has no verified version published`)
  return { app, schema }
}

/**
 * The served bundle for a published version, with the workbook's controls stamped on it.
 *
 * A zip is unpacked once at upload; both surfaces then carry the licence the app row holds now,
 * never the one the archive claimed — the dev `index.json` exactly like the sealed `workspace.bin`,
 * so an expired or re-pointed workspace cannot be installed from the plaintext path instead.
 */
async function workspaceDocument(settings: Settings, slug: string) {
  const { app, schema } = await resolvePublished(slug)
  const document = injectWorkspaceControls(await readJson(schema), {
    uid: app.uid,
    manifestId: app.manifestId,
    expiresAt: app.expiresAt,
    plan: app.plan,
    // Stable, or every read would stamp different bytes and the document could never answer 304.
    issuedAt: app.publishedAt ?? app.createdAt,
    baseUrl: `${settings.publicUrl}/api/workspaces`,
    slug: app.uid,
  })
  return { app, schema, document, etag: `"${sha256Hex(document)}"` }
}

async function workspaceBin(settings: Settings, slug: string) {
  const { app, schema } = await resolvePublished(slug)
  const key = app.workspaceKey ? workspaceKeyFrom(app.workspaceKey) : workspaceKeyFrom(settings.workspaceKey)
  if (!key) {
    fail(
      404,
      "this gateway has no workspace key; set APEX_WORKSPACE_KEY (or the app's workspaceKey) to serve workspace.bin",
    )
  }
  // Unpacked at upload, re-stamped here: expiry, plan and the manifest identity come from the
  // app row so a stale upload cannot outlive its licence or claim another workspace's id.
  const controlled = injectWorkspaceControls(await readJson(schema), {
    uid: app.uid,
    manifestId: app.manifestId,
    expiresAt: app.expiresAt,
    plan: app.plan,
    // Stable, or every read would seal different bytes and the bin could never answer a 304.
    issuedAt: app.publishedAt ?? app.createdAt,
    baseUrl: `${settings.publicUrl}/api/workspaces`,
    slug: app.uid,
  })
  // The container's digest is namespaced: the plaintext `index.json` now serves the same stamped
  // document, and two representations of one bundle must not answer each other's ETag.
  return {
    app,
    schema,
    bin: await sealWorkspaceBin(controlled, key),
    etag: `"${sha256Hex(`apxw:${controlled}`)}"`,
  }
}

async function workspaceShare(settings: Settings, slug: string) {
  const { app, schema } = await resolvePublished(slug)
  const url = `${settings.publicUrl}${urlsFor(app).index}`
  const binUrl = `${settings.publicUrl}${urlsFor(app).bin}`
  // A prod handset installs the sealed container, a dev one the plaintext bundle. Without a key
  // `workspace.bin` answers 404, so `sealed: false` lets the panel say that instead of handing out
  // a QR that cannot install anything.
  const sealed = Boolean(app.workspaceKey ? workspaceKeyFrom(app.workspaceKey) : workspaceKeyFrom(settings.workspaceKey))
  return {
    slug: app.uid,
    manifestId: app.manifestId ?? app.uid,
    version: schema.version,
    url,
    qr: await renderQr(url),
    bin: { url: binUrl, qr: sealed ? await renderQr(binUrl) : null, sealed },
  }
}

// --- licensing and ownership ------------------------------------------------------------------

async function setAppLicense(
  caller: WorkspaceCaller,
  uid: string,
  patch: {
    ownerId?: unknown
    ownerEmail?: unknown
    expiresAt?: unknown
    days?: unknown
    revoked?: unknown
    plan?: unknown
  },
) {
  const { base } = caller
  const app = await requireApp(uid)
  assertOwns(caller, app)
  if (!caller.isAdmin) {
    // Owners move their own expiry, and only as far as their budget reaches. Ownership, plan and
    // revocation stay with the admin who sold the subscription.
    if (patch.ownerId !== undefined || patch.ownerEmail !== undefined) {
      fail(403, 'only the administrator can reassign a workspace')
    }
    if (patch.revoked !== undefined || patch.plan !== undefined) {
      fail(403, 'only the administrator can change the plan or revoke a workspace')
    }
    const budget = caller.developer!
    const requested = licenceDays(patch)
    if (requested === null) fail(422, 'send days or expires_at')
    const currentExpiry = app.expiresAt ? new Date(app.expiresAt).getTime() : 0
    const remaining = Math.max(0, Math.ceil((currentExpiry - Date.now()) / 86_400_000))
    const charge = Math.max(0, requested - remaining)
    if (budget.maxLicenceDays > 0 && requested > budget.maxLicenceDays) {
      fail(402, `a licence may not exceed ${budget.maxLicenceDays} day(s)`)
    }
    if (charge > budget.credits) {
      fail(402, `not enough credits: ${budget.credits} day(s) left, ${charge} more needed`)
    }
    const updated = await updateApp(uid, { expiresAt: expiryFromDays(requested) })
    if (charge > 0) await spendCredits(budget, charge)
    return {
      app: await summaryOf(updated, base),
      notify: notifyEvent(updated, 'app.updated', {
        uid,
        status: appStatus(updated),
        ownerEmail: updated.ownerEmail,
        expiresAt: updated.expiresAt,
        revoked: updated.revoked,
      }),
    }
  }
  const expiresAt =
    patch.expiresAt === undefined
      ? undefined
      : patch.expiresAt === null || patch.expiresAt === ''
        ? null
        : parseExpiry(patch.expiresAt)
  const updated = await updateApp(uid, {
    ownerId: patch.ownerId === undefined ? undefined : patch.ownerId === null ? null : String(patch.ownerId),
    ownerEmail:
      patch.ownerEmail === undefined
        ? undefined
        : patch.ownerEmail === null || patch.ownerEmail === ''
          ? null
          : String(patch.ownerEmail).trim().toLowerCase(),
    expiresAt,
    revoked: patch.revoked === undefined ? undefined : Boolean(patch.revoked),
    plan: patch.plan === undefined ? undefined : String(patch.plan).trim() || app.plan,
  })
  return {
    app: await summaryOf(updated, base),
    notify: notifyEvent(updated, 'app.updated', {
      uid,
      status: appStatus(updated),
      ownerEmail: updated.ownerEmail,
      expiresAt: updated.expiresAt,
      revoked: updated.revoked,
    }),
  }
}

async function quotaFor(settings: Settings, user: SessionUser | null) {
  const developer = await developerFor(settings, user)
  if (!developer) return null
  const owned = await ownedApps(developer)
  return developerView(developer, owned.length)
}

async function myWorkspaces(base: string, user: { id: string; email: string }) {
  const apps = await listApps()
  const now = new Date()
  const owned = apps.filter(
    (app) =>
      (app.ownerId && app.ownerId === user.id) ||
      (app.ownerEmail && app.ownerEmail.toLowerCase() === user.email.toLowerCase()),
  )
  const workspaces: Array<Record<string, unknown>> = []
  for (const app of owned) {
    const published = await publishedSchema(app)
    workspaces.push({
      uid: app.uid,
      name: app.name,
      description: app.description,
      manifestId: app.manifestId,
      version: app.version,
      status: appStatus(app, now),
      plan: app.plan,
      expiresAt: app.expiresAt,
      daysLeft: app.expiresAt ? Math.ceil((Date.parse(app.expiresAt) - now.getTime()) / 86_400_000) : null,
      verified: app.verified,
      sha256: published?.sha256 ?? null,
      size: published?.size ?? null,
      publishedAt: app.publishedAt,
      urls: urlsFor(app, base),
    })
  }
  return { count: workspaces.length, workspaces }
}

// --- requests and complaints ------------------------------------------------------------------

async function listRequests(): Promise<WorkspaceRequest[]> {
  const rows = await listRows(REQUESTS)
  return rows.map(toRequest).sort((left, right) => right.createdAt.localeCompare(left.createdAt))
}

async function getRequest(id: string): Promise<WorkspaceRequest | null> {
  const row = await getRow(REQUESTS, id)
  return row ? toRequest(row) : null
}

async function createRequest(input: {
  userId: string
  email: string
  name: string
  slug: string
  description: string
  platform: string
}) {
  const now = new Date().toISOString()
  const created = await $db.records.create(REQUESTS, {
    user_id: input.userId,
    email: input.email,
    name: input.name,
    slug: input.slug,
    description: input.description,
    platform: input.platform,
    status: 'pending',
    admin_note: '',
    app_uid: null,
    created_at: now,
    updated_at: now,
    decided_at: null,
  })
  const row = await getRow(REQUESTS, String(created.id))
  return toRequest(row ?? { id: created.id, data: {} })
}

async function updateRequest(id: string, patch: Partial<WorkspaceRequest>) {
  const request = await getRequest(id)
  if (!request) fail(404, `unknown request "${id}"`)
  const data: Record<string, unknown> = { updated_at: new Date().toISOString() }
  if (patch.status !== undefined) data.status = patch.status
  if (patch.adminNote !== undefined) data.admin_note = patch.adminNote
  if (patch.appUid !== undefined) data.app_uid = patch.appUid
  if (patch.decidedAt !== undefined) data.decided_at = patch.decidedAt
  await $db.records.update(REQUESTS, request.id, data)
  const row = await getRow(REQUESTS, request.id)
  return toRequest(row ?? { id: request.id, data: {} })
}

async function submitRequest(
  user: { id: string; email: string },
  input: { name?: unknown; slug?: unknown; description?: unknown; platform?: unknown },
) {
  const name = String(input.name ?? '').trim()
  if (name.length < 2) fail(422, 'workspace name must be at least 2 characters')
  const slug = String(input.slug ?? slugify(name)).trim().toLowerCase()
  if (!UID_PATTERN.test(slug)) fail(422, 'slug must be 2-49 chars of a-z, 0-9, "-" or "_"')
  const requests = await listRequests()
  const open = requests.find((request) => request.userId === user.id && request.status === 'pending')
  if (open) fail(409, 'you already have a request under review', { requestId: open.id })
  if (await getApp(slug)) fail(409, `the slug "${slug}" is taken; pick another`)
  const claimed = requests.find(
    (candidate) => candidate.slug === slug && candidate.status !== 'rejected' && candidate.userId !== user.id,
  )
  if (claimed) fail(409, `the slug "${slug}" is already requested; pick another`)
  return {
    request: await createRequest({
      userId: user.id,
      email: user.email,
      name,
      slug,
      description: String(input.description ?? '').trim(),
      platform: String(input.platform ?? '').trim(),
    }),
  }
}

async function requestsFor(user: { id: string }) {
  const requests = (await listRequests()).filter((request) => request.userId === user.id)
  return { count: requests.length, requests }
}

async function allRequests() {
  const requests = await listRequests()
  return { count: requests.length, requests }
}

/**
 * Approves or rejects a request. Approval provisions the app, assigns it to the requester and
 * starts its licence, so the workspace is one upload away from being served.
 */
async function decideRequest(
  base: string,
  requestId: string,
  input: { status?: unknown; note?: unknown; expiresAt?: unknown; plan?: unknown },
) {
  const request = await getRequest(requestId)
  if (!request) fail(404, `unknown request "${requestId}"`)
  if (request.status !== 'pending') fail(409, `request already ${request.status}`)
  const status = String(input.status ?? '').trim()
  if (status !== 'approved' && status !== 'rejected') fail(422, 'status must be "approved" or "rejected"')
  const now = new Date()
  if (status === 'rejected') {
    const rejected = await updateRequest(request.id, {
      status: 'rejected',
      adminNote: String(input.note ?? '').trim(),
      decidedAt: now.toISOString(),
    })
    return { request: rejected }
  }

  let app = await getApp(request.slug)
  if (!app) {
    app = await createApp({
      uid: request.slug,
      name: request.name,
      description: request.description,
      ownerId: request.userId,
      ownerEmail: request.email,
      expiresAt: parseExpiry(input.expiresAt ?? 30, now),
      plan: String(input.plan ?? 'standard').trim() || 'standard',
    })
  } else {
    app = await updateApp(app.uid, {
      ownerId: request.userId,
      ownerEmail: request.email,
      expiresAt: app.expiresAt ?? parseExpiry(input.expiresAt ?? 30, now),
    })
  }
  const approved = await updateRequest(request.id, {
    status: 'approved',
    adminNote: String(input.note ?? '').trim(),
    appUid: app.uid,
    decidedAt: now.toISOString(),
  })
  return {
    request: approved,
    app: await summaryOf(app, base),
    notify: notifyEvent(app, 'app.created', {
      uid: app.uid,
      name: app.name,
      ownerEmail: app.ownerEmail,
      expiresAt: app.expiresAt,
    }),
  }
}

async function listComplaints(): Promise<Complaint[]> {
  const rows = await listRows(COMPLAINTS)
  return rows.map(toComplaint).sort((left, right) => right.createdAt.localeCompare(left.createdAt))
}

async function getComplaint(id: string): Promise<Complaint | null> {
  const row = await getRow(COMPLAINTS, id)
  return row ? toComplaint(row) : null
}

async function submitComplaint(
  user: { id: string; email: string },
  input: { subject?: unknown; message?: unknown; category?: unknown; severity?: unknown; appUid?: unknown },
) {
  const subject = String(input.subject ?? '').trim()
  const message = String(input.message ?? '').trim()
  if (subject.length < 3) fail(422, 'subject must be at least 3 characters')
  if (message.length < 10) fail(422, 'describe the problem in at least 10 characters')
  const severity = String(input.severity ?? 'normal').trim()
  if (!['low', 'normal', 'high'].includes(severity)) fail(422, 'severity must be low, normal or high')
  const now = new Date().toISOString()
  const created = await $db.records.create(COMPLAINTS, {
    user_id: user.id,
    email: user.email,
    subject,
    message,
    category: String(input.category ?? 'general').trim() || 'general',
    severity,
    app_uid: input.appUid ? String(input.appUid).trim() : null,
    status: 'open',
    admin_note: '',
    created_at: now,
    updated_at: now,
  })
  const row = await getRow(COMPLAINTS, String(created.id))
  return { complaint: toComplaint(row ?? { id: created.id, data: {} }) }
}

async function complaintsFor(user: { id: string }) {
  const complaints = (await listComplaints()).filter((entry) => entry.userId === user.id)
  return { count: complaints.length, complaints }
}

async function allComplaints() {
  const complaints = await listComplaints()
  return { count: complaints.length, complaints }
}

async function updateComplaintRecord(id: string, input: { status?: unknown; note?: unknown }) {
  const complaint = await getComplaint(id)
  if (!complaint) fail(404, `unknown complaint "${id}"`)
  const status = String(input.status ?? complaint.status).trim()
  if (!['open', 'in_progress', 'resolved', 'closed'].includes(status)) {
    fail(422, 'status must be open, in_progress, resolved or closed')
  }
  const data: Record<string, unknown> = { status, updated_at: new Date().toISOString() }
  if (input.note !== undefined) data.admin_note = String(input.note).trim()
  await $db.records.update(COMPLAINTS, complaint.id, data)
  const row = await getRow(COMPLAINTS, complaint.id)
  return { complaint: toComplaint(row ?? { id: complaint.id, data: {} }) }
}

/** One round trip for the dashboard's landing screen. */
async function userOverview(base: string, user: { id: string; email: string; role: string }) {
  const workspaces = await myWorkspaces(base, user)
  const requests = await requestsFor(user)
  const complaints = await complaintsFor(user)
  return {
    workspaces: workspaces.count,
    activeWorkspaces: workspaces.workspaces.filter((workspace) => workspace.status === 'active').length,
    pendingRequests: requests.requests.filter((request) => request.status === 'pending').length,
    openComplaints: complaints.complaints.filter(
      (complaint) => complaint.status === 'open' || complaint.status === 'in_progress',
    ).length,
    role: user.role,
  }
}


// --- uploads and QR ---------------------------------------------------------------------------

interface Part {
  name: string
  filename?: string
  data: Uint8Array
}

/** `multipart/form-data`, parsed here because the sandbox has no `req.formData()`. */
function parseMultipart(payload: Uint8Array, contentType: string): Part[] {
  const match = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(contentType)
  const boundary = (match?.[1] ?? match?.[2] ?? '').trim()
  if (!boundary) fail(422, 'multipart body without a boundary')
  const delimiter = encoder.encode(`--${boundary}`)
  const separator = encoder.encode('\r\n\r\n')
  const parts: Part[] = []

  const indexOf = (haystack: Uint8Array, needle: Uint8Array, from: number): number => {
    outer: for (let index = from; index <= haystack.length - needle.length; index += 1) {
      for (let offset = 0; offset < needle.length; offset += 1) {
        if (haystack[index + offset] !== needle[offset]) continue outer
      }
      return index
    }
    return -1
  }

  let cursor = indexOf(payload, delimiter, 0)
  while (cursor !== -1) {
    const start = cursor + delimiter.length
    const next = indexOf(payload, delimiter, start)
    if (next === -1) break
    const chunk = payload.subarray(start, next)
    const headerEnd = indexOf(chunk, separator, 0)
    if (headerEnd !== -1) {
      const header = decoder.decode(chunk.subarray(0, headerEnd))
      const name = /name="([^"]*)"/i.exec(header)?.[1] ?? ''
      const filename = /filename="([^"]*)"/i.exec(header)?.[1]
      let data = chunk.subarray(headerEnd + separator.length)
      if (data.length >= 2 && data[data.length - 2] === 0x0d && data[data.length - 1] === 0x0a) {
        data = data.subarray(0, data.length - 2)
      }
      parts.push({ name, filename, data })
    }
    cursor = next
  }
  return parts
}

/** Uploads accept multipart (the dashboard), a base64 JSON envelope (curl, CI) or a packed document. */
async function readUpload(c: Context): Promise<{ bytes: Uint8Array; version: unknown; name: unknown; notes: unknown }> {
  const contentType = (c.req.header('content-type') ?? '').toLowerCase()
  let version: unknown = c.req.query('version') ?? undefined
  let name: unknown = c.req.query('name') ?? undefined
  let notes: unknown = c.req.query('notes') ?? undefined
  const raw = new Uint8Array(await c.req.arrayBuffer())
  // A base64 envelope is a third larger than the archive it carries.
  if (raw.length > MAX_UPLOAD_BYTES * 2) {
    fail(413, `the upload is larger than ${MAX_UPLOAD_BYTES} bytes`)
  }
  const decoded = (bytes: Uint8Array, type = contentType) => {
    try {
      return decodeUploadEnvelope(bytes, type)
    } catch (cause) {
      if (cause instanceof WorkspaceBundleError) fail(422, cause.message, { issues: cause.issues })
      throw cause
    }
  }

  if (contentType.includes('multipart/form-data')) {
    const parts = parseMultipart(raw, contentType)
    const field = (key: string) => {
      const part = parts.find((entry) => entry.name === key)
      return part ? decoder.decode(part.data) : undefined
    }
    version = field('version') ?? version
    name = field('name') ?? name
    notes = field('notes') ?? notes
    // The archive itself travels base64: ApexKit re-encodes a binary body as UTF-8.
    const encoded = field('bundle') ?? field('bundleBase64')
    if (encoded) {
      const envelope = decoded(encoder.encode(JSON.stringify({ bundleBase64: encoded })))
      return { bytes: envelope.bytes, version, name, notes }
    }
    const file = parts.find((part) => part.name === 'file')
    if (!file) fail(422, 'missing "file" part')
    const envelope = decoded(file.data)
    return { bytes: envelope.bytes, version, name, notes }
  }

  const envelope = decoded(raw)
  return {
    bytes: envelope.bytes,
    version: envelope.version ?? version,
    name: envelope.name ?? name,
    notes: envelope.notes ?? notes,
  }
}

const renderQr = async (url: string): Promise<string> => (await qrRenderer())(url)

// --- request helpers --------------------------------------------------------------------------

/** The slice of Hono's context this file uses; typed locally so `tsc` can check it. */
interface Context {
  req: {
    url: string
    method: string
    path: string
    raw: unknown
    header(name: string): string | undefined
    query(name: string): string | undefined
    param(name: string): string
    json(): Promise<unknown>
    arrayBuffer(): Promise<ArrayBuffer>
  }
  json(body: unknown, status?: number): Response
  body(body: unknown, status?: number, headers?: Record<string, string>): Response
  header(name: string, value: string): void
}

async function contextFor(c: Context) {
  const settings = await settingsFor(originOf(c))
  return { settings, base: settings.publicUrl, user: sessionUser(c.req.raw as EdgeRequest, settings) }
}

const LOOPBACK_HOST = /^(localhost|127\.\d+\.\d+\.\d+|\[::1\]|0\.0\.0\.0)(:\d+)?$/i

/**
 * The URL the function calls ApexKit on. The function runs *inside* ApexKit, so this is always the
 * address it is bound to — never the public host. ApexKit sets `BASE_URL` itself as
 * `x-forwarded-proto` + bind address, which behind a TLS proxy reads `https://127.0.0.1:<port>`;
 * the scheme is the proxy's, the host is ours, so the scheme is replaced with plain HTTP.
 *
 * Sending these calls to the forwarded host instead means a round trip out through the public
 * proxy, which answered `403` to the function's own sign-in. `publicUrl` (share links, QR) is the
 * one place the forwarded host belongs.
 */
function apiBaseUrl(configured: string, origin: string): string {
  const fallback = (() => {
    const parsed = tryUrl(origin)
    return parsed && LOOPBACK_HOST.test(parsed.host) ? `http://${parsed.host}` : origin
  })()
  if (!configured) return fallback
  const parsed = tryUrl(configured)
  if (!parsed) return fallback
  if (!LOOPBACK_HOST.test(parsed.host)) return parsed.origin
  // Built as a string: the sandbox's URL polyfill ignores a `protocol` assignment.
  return `http://${parsed.host}`
}

function tryUrl(value: string): URL | null {
  try {
    return new URL(value)
  } catch {
    return null
  }
}

function firstHeader(c: Context, name: string): string {
  return (c.req.header(name) ?? '').split(',')[0].trim()
}

/**
 * The origin the function calls ApexKit on. A proxy in front of ApexKit forwards its own scheme
 * (`x-forwarded-proto: https`) but may leave a loopback host, and composing the two produced
 * `https://127.0.0.1:8090` — a URL nothing listens on, so every sign-in failed with
 * "error sending request". A loopback listener is plain HTTP, so the forwarded scheme is dropped
 * for it; `BASE_URL` overrides the whole derivation when ApexKit is reachable under another name.
 */
function originOf(c: Context): string {
  const url = new URL(c.req.url)
  const forwardedProto = firstHeader(c, 'x-forwarded-proto')
  const proto = forwardedProto || url.protocol.replace(':', '')
  const host = firstHeader(c, 'x-forwarded-host') || firstHeader(c, 'host') || url.host
  return `${LOOPBACK_HOST.test(host) ? 'http' : proto}://${host}`
}

async function jsonBody(c: Context): Promise<Record<string, unknown>> {
  try {
    const parsed = await c.req.json()
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

function etagMatches(c: Context, etag: string): boolean {
  const header = c.req.header('if-none-match') ?? ''
  return Boolean(header) && header.split(',').some((value) => value.trim() === etag)
}

function errorBody(status: number, message: string, data: unknown = null) {
  return { status, statusMessage: message, message, data }
}

function errorResponse(status: number, message: string, data: unknown = null) {
  return new Response(JSON.stringify(errorBody(status, message, data)), {
    status,
    headers: withCors({ 'content-type': JSON_TYPE }),
  })
}

// --- the app ----------------------------------------------------------------------------------

const app = new Hono()

app.use('*', async (c: Context, next: () => Promise<void>) => {
  if (c.req.method === 'OPTIONS') return c.body(null, 204, withCors())
  await next()
  for (const [key, value] of Object.entries(CORS_HEADERS)) c.header(key, value)
})

app.onError((error: Error, c: Context) => {
  const known = error instanceof GatewayError
  const status = known ? error.status : 500
  const message = error instanceof Error ? error.message : String(error)
  if (!known) console.error(`${c.req.method} ${c.req.path} failed: ${message}`)
  return c.json(errorBody(status, message, known ? (error.data ?? null) : null), status as 500)
})

app.notFound((c: Context) => c.json(errorBody(404, `unknown route "${new URL(c.req.url).pathname}"`), 404))

const health = async (c: Context) => {
  const started = Date.now()
  const { settings } = await contextFor(c)
  // A proxy that rewrites `Host` (cloudflared does) leaves the derivation on the bind address, so
  // every install link points at 127.0.0.1 and the handset cannot follow it. Say so here rather
  // than in a phone that only reports "rejected".
  const publicHost = tryUrl(settings.publicUrl)?.host ?? ''
  const publicUrlLoopback = LOOPBACK_HOST.test(publicHost)
  return c.json({
    status: 'ok',
    runtime: 'apexkit-edge',
    version: 'v2',
    baseUrl: settings.baseUrl,
    publicUrl: settings.publicUrl,
    publicUrlLoopback,
    publicUrlWarning: publicUrlLoopback
      ? `install links point at ${publicHost}: the proxy forwards its bind address as Host, so set GATEWAY_PUBLIC_URL to the public base`
      : undefined,
    collections: COLLECTIONS,
    binKeyConfigured: Boolean(workspaceKeyFrom(settings.workspaceKey)),
    latencyMs: Date.now() - started,
    time: new Date().toISOString(),
  })
}

app.get('/', health)
app.get('/api/health', health)

// --- identity ---------------------------------------------------------------------------------
//
// Sign-in, registration, password changes and the token are ApexKit's: the dashboard posts to
// `/api/v1/auth/login` itself and carries the JWT it gets back, and `req.auth` is ApexKit's
// verified identity. This script answers only what the workspace model adds to it.

app.get('/api/me', async (c) => {
  const { settings, user } = await contextFor(c)
  const developer = await quotaFor(settings, user)
  // ApexKit calls them a `client`; the budget row is what makes them a workspace owner.
  const role = developer && user && user.role !== 'admin' ? 'developer' : user?.role
  return c.json({ user: user ? { ...user, role } : null, developer })
})

// --- workspaces: the handset's public surface -------------------------------------------------

const catalogue = async (c: Context) => {
  const { base } = await contextFor(c)
  return c.json(await workspaceCatalogue(base))
}

app.get('/api/workspaces', catalogue)
app.get('/api/workspaces/index.json', catalogue)

app.get('/api/workspaces/:slug/index.json', async (c) => {
  const { settings } = await contextFor(c)
  const { document, etag, schema } = await workspaceDocument(settings, c.req.param('slug'))
  if (etagMatches(c, etag)) return c.body(null, 304, withCors({ etag }))
  return c.body(
    document,
    200,
    withCors({
      'content-type': JSON_TYPE,
      'cache-control': 'no-cache',
      etag,
      'x-apex-version': schema.version,
      'x-apex-sha256': schema.sha256,
    }),
  )
})

app.get('/api/workspaces/:slug/workspace.bin', async (c) => {
  const { settings } = await contextFor(c)
  const { bin, etag, schema } = await workspaceBin(settings, c.req.param('slug'))
  if (etagMatches(c, etag)) return c.body(null, 304, withCors({ etag }))
  return c.body(
    bin,
    200,
    withCors({
      'content-type': 'application/octet-stream',
      'cache-control': 'no-cache',
      etag,
      'x-apex-version': schema.version,
      'x-apex-sha256': schema.sha256,
    }),
  )
})

app.get('/api/workspaces/:slug/share', async (c) => {
  const { settings } = await contextFor(c)
  return c.json(await workspaceShare(settings, c.req.param('slug')))
})

// `/api/workspaces/<slug>` is the workspace view: the document plus its ETag.
app.get('/api/workspaces/:slug', async (c) => {
  const { settings } = await contextFor(c)
  const { document, etag } = await workspaceDocument(settings, c.req.param('slug'))
  return c.body(document, 200, withCors({ 'content-type': JSON_TYPE, etag }))
})

// --- the signed-in user -----------------------------------------------------------------------

app.get('/api/me/overview', async (c) => {
  const { settings, base } = await contextFor(c)
  const user = requireUser(c.req.raw as EdgeRequest, settings)
  return c.json({ user, summary: await userOverview(base, user) })
})

app.get('/api/me/workspaces', async (c) => {
  const { settings, base } = await contextFor(c)
  return c.json(await myWorkspaces(base, requireUser(c.req.raw as EdgeRequest, settings)))
})

app.get('/api/me/requests', async (c) => {
  const { settings } = await contextFor(c)
  return c.json(await requestsFor(requireUser(c.req.raw as EdgeRequest, settings)))
})

app.post('/api/me/requests', async (c) => {
  const { settings } = await contextFor(c)
  const user = requireUser(c.req.raw as EdgeRequest, settings)
  return c.json(await submitRequest(user, await jsonBody(c)), 201)
})

app.get('/api/me/complaints', async (c) => {
  const { settings } = await contextFor(c)
  return c.json(await complaintsFor(requireUser(c.req.raw as EdgeRequest, settings)))
})

app.post('/api/me/complaints', async (c) => {
  const { settings } = await contextFor(c)
  const user = requireUser(c.req.raw as EdgeRequest, settings)
  return c.json(await submitComplaint(user, await jsonBody(c)), 201)
})

// --- apps: the machine token or an admin account ----------------------------------------------

const guardAdminAccess = async (c: Context) => {
  const { settings, base } = await contextFor(c)
  requireAdminAccess(c.req.raw as EdgeRequest, settings)
  return { settings, base }
}

app.get('/api/apps', async (c) => {
  const caller = await workspaceCaller(c)
  return c.json(await listAppsSummary(caller.base, await ownedByCaller(caller)))
})

app.post('/api/apps', async (c) => {
  const caller = await workspaceCaller(c)
  const { app, notify: fanOut } = await createAppRecord(caller, await jsonBody(c))
  await notify(fanOut)
  return c.json(app, 201)
})

app.get('/api/apps/:uid', async (c) => {
  const caller = await workspaceCaller(c)
  assertOwns(caller, await requireApp(c.req.param('uid')))
  return c.json(await appDetail(c.req.param('uid'), caller.base))
})

app.patch('/api/apps/:uid', async (c) => {
  const caller = await workspaceCaller(c)
  assertOwns(caller, await requireApp(c.req.param('uid')))
  const { app, notify: fanOut } = await updateAppRecord(caller.base, c.req.param('uid'), await jsonBody(c))
  await notify(fanOut)
  return c.json(app)
})

app.delete('/api/apps/:uid', async (c) => {
  const caller = await workspaceCaller(c)
  assertOwns(caller, await requireApp(c.req.param('uid')))
  const { notify: fanOut } = await deleteAppRecord(c.req.param('uid'))
  await notify(fanOut)
  return c.json({ deleted: true })
})

app.patch('/api/apps/:uid/license', async (c) => {
  const caller = await workspaceCaller(c)
  const { app, notify: fanOut } = await setAppLicense(caller, c.req.param('uid'), await jsonBody(c))
  await notify(fanOut)
  return c.json({ app })
})

app.get('/api/apps/:uid/schemas', async (c) => {
  const caller = await workspaceCaller(c)
  assertOwns(caller, await requireApp(c.req.param('uid')))
  const { base } = caller
  const detail = await appDetail(c.req.param('uid'), base)
  return c.json({ count: detail.schemas.length, schemas: detail.schemas, app: detail.app })
})

app.post('/api/apps/:uid/schemas', async (c) => {
  const caller = await workspaceCaller(c)
  assertOwns(caller, await requireApp(c.req.param('uid')))
  const { base } = caller
  const upload = await readUpload(c)
  const { schema, structure, notify: fanOut } = await publishSchemaRecord(base, c.req.param('uid'), upload)
  await notify(fanOut)
  return c.json({ ...schema, structure }, 201)
})

app.get('/api/apps/:uid/schemas/:schemaId/structure', async (c) => {
  const caller = await workspaceCaller(c)
  assertOwns(caller, await requireApp(c.req.param('uid')))
  const { settings } = await contextFor(c)
  return c.json(await schemaStructure(settings, c.req.param('uid'), c.req.param('schemaId')))
})

app.get('/api/apps/:uid/schemas/:schemaId/download', async (c) => {
  const caller = await workspaceCaller(c)
  assertOwns(caller, await requireApp(c.req.param('uid')))
  const { schema, document } = await schemaDocument(c.req.param('uid'), c.req.param('schemaId'))
  return c.body(
    document,
    200,
    withCors({
      'content-type': JSON_TYPE,
      'x-apex-sha256': schema.sha256,
      'x-apex-verified': String(schema.verified),
      'content-disposition': `attachment; filename="${schema.name.replace(/[^\w.-]+/g, '_')}.json"`,
    }),
  )
})

app.post('/api/apps/:uid/schemas/:schemaId/verify', async (c) => {
  const caller = await workspaceCaller(c)
  assertOwns(caller, await requireApp(c.req.param('uid')))
  const { base } = caller
  const { app, schema, notify: fanOut } = await verifySchemaRecord(base, c.req.param('uid'), c.req.param('schemaId'))
  await notify(fanOut)
  return c.json({ app, schema })
})

app.post('/api/apps/:uid/schemas/:schemaId/reject', async (c) => {
  const caller = await workspaceCaller(c)
  assertOwns(caller, await requireApp(c.req.param('uid')))
  const payload = await jsonBody(c)
  const { schema, unpublished, notify: fanOut } = await rejectSchemaRecord(
    c.req.param('uid'),
    c.req.param('schemaId'),
    payload.reason,
  )
  await notify(fanOut)
  return c.json({ schema, unpublished })
})

app.delete('/api/apps/:uid/schemas/:schemaId', async (c) => {
  const caller = await workspaceCaller(c)
  assertOwns(caller, await requireApp(c.req.param('uid')))
  const { notify: fanOut } = await deleteSchemaRecord(c.req.param('uid'), c.req.param('schemaId'))
  await notify(fanOut)
  return c.json({ deleted: true })
})

app.get('/api/apps/:uid/webhooks', async (c) => {
  const caller = await workspaceCaller(c)
  assertOwns(caller, await requireApp(c.req.param('uid')))
  const { base } = caller
  const detail = await appDetail(c.req.param('uid'), base)
  return c.json({ count: detail.webhooks.length, webhooks: detail.webhooks, deliveries: detail.deliveries })
})

app.post('/api/apps/:uid/webhooks', async (c) => {
  const caller = await workspaceCaller(c)
  assertOwns(caller, await requireApp(c.req.param('uid')))
  return c.json(await addWebhookRecord(c.req.param('uid'), await jsonBody(c)), 201)
})

app.post('/api/apps/:uid/webhooks/:hookId/test', async (c) => {
  const caller = await workspaceCaller(c)
  assertOwns(caller, await requireApp(c.req.param('uid')))
  return c.json(await testWebhookRecord(c.req.param('uid'), c.req.param('hookId')))
})

app.delete('/api/apps/:uid/webhooks/:hookId', async (c) => {
  const caller = await workspaceCaller(c)
  assertOwns(caller, await requireApp(c.req.param('uid')))
  return c.json(await removeWebhookRecord(c.req.param('uid'), c.req.param('hookId')))
})

// --- admin ------------------------------------------------------------------------------------

const guardAdminUser = async (c: Context) => {
  const { settings, base } = await contextFor(c)
  return { user: requireAdminUser(c.req.raw as EdgeRequest, settings), settings, base }
}

// --- admin: the developer budgets -----------------------------------------------------------------

/**
 * Every ApexKit account, so a picker can offer a `client`, a `developer` or an `admin` as the
 * owner of a workspace. `?search=` is passed through: the platform filters, we do not.
 */
app.get('/api/admin/users', async (c) => {
  const { settings } = await guardAdminUser(c)
  // The caller's own ApexKit token is the one ApexKit's admin API accepts; GATEWAY_ADMIN_TOKEN is
  // the gateway's machine secret and means nothing to ApexKit.
  const token = bearerOf(c.req.raw as EdgeRequest) || settings.adminToken
  if (!token) fail(503, 'an ApexKit admin token is required to list accounts')
  const search = c.req.query('search') ?? ''
  const url = `${settings.baseUrl}/api/v1/admin/users?per_page=${PER_PAGE}${search ? `&search=${encodeURIComponent(search)}` : ''}`
  const response = await fetch(url, { headers: { authorization: `Bearer ${token}` } })
  const body = await response.text()
  if (!response.ok) fail(response.status, `ApexKit /admin/users failed (${response.status})`)
  const payload = JSON.parse(body) as {
    items?: Array<{ id: string | number; email: string; role?: string; metadata?: Record<string, unknown> | null }>
  }
  const users = (payload.items ?? []).map((user) => ({
    id: String(user.id),
    email: user.email,
    role: user.role ?? 'user',
    name: typeof user.metadata?.name === 'string' ? user.metadata.name : null,
  }))
  return c.json({ count: users.length, users })
})

app.get('/api/admin/developers', async (c) => {
  await guardAdminUser(c)
  const developers = await listDevelopers()
  const apps = await listApps()
  return c.json({
    count: developers.length,
    developers: developers.map((developer) =>
      developerView(
        developer,
        apps.filter(
          (app) =>
            (developer.userId && app.ownerId === developer.userId) ||
            (developer.email && app.ownerEmail === developer.email),
        ).length,
      ),
    ),
  })
})

/**
 * Records what a developer may spend. The account itself belongs to ApexKit — create it there
 * (its Users page, or `/api/v1/auth/register` where that is enabled) and then attach the budget.
 */
app.post('/api/admin/developers', async (c) => {
  const { settings } = await guardAdminUser(c)
  const body = await jsonBody(c)
  const email = String(body.email ?? '').trim().toLowerCase()
  if (!EMAIL_PATTERN.test(email)) fail(422, 'a valid email is required')
  if (await developerByEmail(email)) fail(409, `${email} already has a budget`)

  const userId = await apexUserId(settings, email)
  const credits = wholeNumber(body.credits, 'credits', 0)
  const maxWorkspaces = wholeNumber(body.maxWorkspaces, 'maxWorkspaces', 1)
  const maxLicenceDays = wholeNumber(body.maxLicenceDays, 'maxLicenceDays', 0)
  const row = await $db.records.create(DEVELOPERS, {
    user_id: userId,
    email,
    credits,
    max_workspaces: maxWorkspaces,
    max_licence_days: maxLicenceDays,
    active: body.active === undefined ? true : Boolean(body.active),
    created_by: 'admin',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  })
  const created = toDeveloper((await getRow(DEVELOPERS, String(row.id))) ?? { id: row.id, data: {} })
  return c.json(developerView(created, 0), 201)
})

app.patch('/api/admin/developers/:id', async (c) => {
  await guardAdminUser(c)
  const row = await getRow(DEVELOPERS, c.req.param('id'))
  if (!row) fail(404, 'unknown developer')
  const current = toDeveloper(row)
  const body = await jsonBody(c)
  const credits = body.credits === undefined ? current.credits : wholeNumber(body.credits, 'credits', 0)
  const maxWorkspaces =
    body.maxWorkspaces === undefined ? current.maxWorkspaces : wholeNumber(body.maxWorkspaces, 'maxWorkspaces', 1)
  const maxLicenceDays =
    body.maxLicenceDays === undefined ? current.maxLicenceDays : wholeNumber(body.maxLicenceDays, 'maxLicenceDays', 0)
  await $db.records.update(DEVELOPERS, current.id, {
    credits,
    max_workspaces: maxWorkspaces,
    max_licence_days: maxLicenceDays,
    active: body.active === undefined ? current.active : Boolean(body.active),
    updated_at: new Date().toISOString(),
  })
  const updated = toDeveloper((await getRow(DEVELOPERS, current.id)) ?? row)
  const apps = await listApps()
  const used = apps.filter(
    (app) =>
      (updated.userId && app.ownerId === updated.userId) ||
      (updated.email && app.ownerEmail === updated.email),
  ).length
  return c.json(developerView(updated, used))
})

app.delete('/api/admin/developers/:id', async (c) => {
  await guardAdminUser(c)
  const row = await getRow(DEVELOPERS, c.req.param('id'))
  if (!row) fail(404, 'unknown developer')
  await $db.records.update(DEVELOPERS, String(row.id), {
    active: false,
    updated_at: new Date().toISOString(),
  })
  return c.json({ deactivated: true })
})

app.get('/api/admin/requests', async (c) => {
  await guardAdminUser(c)
  return c.json(await allRequests())
})

app.get('/api/admin/complaints', async (c) => {
  await guardAdminUser(c)
  return c.json(await allComplaints())
})

app.post('/api/admin/requests/:id/decide', async (c) => {
  const { user, base } = await guardAdminUser(c)
  const result = await decideRequest(base, c.req.param('id'), await jsonBody(c))
  if (result.notify) await notify(result.notify)
  return c.json({ request: result.request, app: result.app ?? null, decidedBy: user.email })
})

app.patch('/api/admin/complaints/:id', async (c) => {
  await guardAdminUser(c)
  return c.json(await updateComplaintRecord(c.req.param('id'), await jsonBody(c)))
})

export default async function (req: EdgeRequest) {
  try {
    return await app.fetch(req as unknown as Request)
  } catch (error) {
    const known = error instanceof GatewayError
    const message = error instanceof Error ? error.message : String(error)
    return errorResponse(known ? error.status : 500, message, known ? (error.data ?? null) : null)
  }
}

