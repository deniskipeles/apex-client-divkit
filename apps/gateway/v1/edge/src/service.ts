import { renderSVG } from 'uqr'
import { unzipSync } from 'fflate'
import { GatewayError } from './errors'
import type { Bytes } from './platform'
import { sha256Hex, workspaceKeyFrom } from './sha256'
import { sealWorkspaceBin, type Sealer } from './apexw'
import {
  WorkspaceBundleError,
  injectWorkspaceControls,
  packWorkspaceUpload,
} from '../../../shared/workspace-bundle'
import type {
  AppRecord,
  AppRepository,
  AppStatus,
  Complaint,
  SchemaRecord,
  UserRecord,
  WebhookDelivery,
  WorkspaceRequest,
} from './types'
import { appendDeliveryLog, isWebhookEvent, newWebhookEndpoint, type WebhookDispatcher, type WebhookEvent } from './webhooks'

/** A workspace bundle is a few hundred KB; 5 MB leaves room for embedded icons. */
export const MAX_SCHEMA_BYTES = 5 * 1024 * 1024
const UID_PATTERN = /^[a-z0-9][a-z0-9_-]{1,48}$/
const VERSION_PATTERN = /^[0-9A-Za-z][0-9A-Za-z._+-]{0,31}$/

export interface GatewayContext {
  repo: AppRepository
  webhooks: WebhookDispatcher
  /** Default APXW key (`APEX_WORKSPACE_KEY`); an app's own `workspaceKey` wins. */
  key: Bytes | null
  /** AES-256-GCM, supplied by the wasm module in the sandbox and by node:crypto in tests. */
  sealer: Sealer
  publicUrl?: string
  now: () => Date
  env?: {
    baseUrl: string
    adminToken: string
    /** Emails that always act as gateway admins (comma-separated in `GATEWAY_ADMIN_EMAILS`). */
    adminEmails: string[]
  }
}

/** Runs after the response is sent; tests await it instead of backgrounding it. */
export type Notify = () => Promise<WebhookDelivery[]>

export interface AppSummary {
  uid: string
  name: string
  description: string
  manifestId: string | null
  version: string | null
  verified: boolean
  status: AppStatus
  ownerId: string | null
  ownerEmail: string | null
  expiresAt: string | null
  revoked: boolean
  plan: string
  publishedAt: string | null
  schemaCount: number
  updatedAt: string
  urls: { index: string; bin: string; share: string }
}

/** Expiry and revocation are evaluated at read time, so no cron job has to flip a flag. */
export function appStatus(app: AppRecord, now: Date = new Date()): AppStatus {
  if (app.revoked) return 'revoked'
  if (app.expiresAt) {
    const expires = Date.parse(app.expiresAt)
    if (Number.isFinite(expires) && expires <= now.getTime()) return 'expired'
  }
  return app.verified ? 'active' : 'draft'
}

export function httpError(statusCode: number, message: string, data?: Record<string, unknown>) {
  return new GatewayError(statusCode, message, data)
}

export function assertUid(uid: unknown): string {
  const value = String(uid ?? '').trim()
  if (!UID_PATTERN.test(value)) {
    throw httpError(422, 'app uid must be 2-49 chars of a-z, 0-9, "-" or "_"')
  }
  return value
}

export function assertVersion(version: unknown): string {
  const value = String(version ?? '').trim()
  if (!VERSION_PATTERN.test(value)) {
    throw httpError(422, 'version must be 1-32 chars of letters, digits, ".", "_", "+" or "-"')
  }
  return value
}

/** Parses an uploaded document and returns its exact text plus the decoded object. */
export function parseDocument(bytes: Uint8Array): { text: string; parsed: Record<string, unknown> } {
  if (bytes.length === 0) throw httpError(422, 'empty body; upload a JSON document')
  if (bytes.length > MAX_SCHEMA_BYTES) {
    throw httpError(413, `document is larger than ${MAX_SCHEMA_BYTES} bytes`)
  }
  const text = new TextDecoder().decode(bytes)
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch (cause) {
    throw httpError(422, `not valid JSON: ${cause instanceof Error ? cause.message : String(cause)}`)
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw httpError(422, 'the document must be a JSON object')
  }
  return { text, parsed: parsed as Record<string, unknown> }
}

/**
 * The bundle's own version, for uploads that do not carry one: `manifest.version` when it is a
 * string, else the dev-server's `meta.version: { major, minor, patch }`.
 */
export function versionOf(parsed: Record<string, unknown>): string | null {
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
export function manifestIdOf(parsed: Record<string, unknown>): string | null {
  const manifest = parsed.manifest
  if (!manifest || typeof manifest !== 'object') return null
  const id = (manifest as Record<string, unknown>).id
  return typeof id === 'string' && id.trim() ? id.trim() : null
}

export function sha256(bytes: Uint8Array | string): string {
  return sha256Hex(bytes)
}

/**
 * Where a published workspace lives. `ctx.publicUrl` is the edge function's base
 * (`<origin>/api/v1/run/gateway`), so these are the absolute URLs a QR code can carry; a
 * context without one (tests) gets the same paths relative to the gateway.
 */
export function urlsFor(app: AppRecord, base = '') {
  const prefix = base.replace(/\/+$/, '')
  return {
    index: `${prefix}/api/workspaces/${app.uid}/index.json`,
    bin: `${prefix}/api/workspaces/${app.uid}/workspace.bin`,
    share: `${prefix}/api/workspaces/${app.uid}/share`,
  }
}

const baseOf = (ctx: GatewayContext) => ctx.publicUrl ?? ''

export function summarise(
  app: AppRecord,
  schemaCount: number,
  now: Date = new Date(),
  base = '',
): AppSummary {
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

async function requireApp(ctx: GatewayContext, uid: string): Promise<AppRecord> {
  const app = await ctx.repo.getApp(uid)
  if (!app) throw httpError(404, `unknown app "${uid}"`)
  return app
}

async function requireSchema(ctx: GatewayContext, app: AppRecord, schemaId: string): Promise<SchemaRecord> {
  const schema = await ctx.repo.getSchema(schemaId)
  if (!schema || schema.appId !== app.uid) {
    throw httpError(404, `app "${app.uid}" has no schema ${schemaId}`)
  }
  return schema
}

/** Logs deliveries onto the app record, so the dashboard can show what was sent. */
async function recordDeliveries(ctx: GatewayContext, uid: string, deliveries: WebhookDelivery[]) {
  if (deliveries.length === 0) return deliveries
  const app = await ctx.repo.getApp(uid)
  if (!app) return deliveries
  await ctx.repo.updateApp(uid, { webhookLog: appendDeliveryLog(app.webhookLog, deliveries) })
  return deliveries
}

function notifyEvent(ctx: GatewayContext, app: AppRecord, event: WebhookEvent, data: unknown): Notify {
  return () => ctx.webhooks.dispatch(app, event, data).then((sent) => recordDeliveries(ctx, app.uid, sent))
}

export async function listApps(ctx: GatewayContext) {
  const apps = await ctx.repo.listApps()
  const summaries: AppSummary[] = []
  for (const app of apps) {
    summaries.push(summarise(app, (await ctx.repo.listSchemas(app.uid)).length, ctx.now(), baseOf(ctx)))
  }
  return { count: summaries.length, apps: summaries }
}

export async function appDetail(ctx: GatewayContext, uid: string) {
  const app = await requireApp(ctx, uid)
  const schemas = await ctx.repo.listSchemas(app.uid)
  return {
    app: summarise(app, schemas.length, ctx.now(), baseOf(ctx)),
    schemas,
    webhooks: app.webhooks,
    deliveries: app.webhookLog,
  }
}

export async function createAppRecord(
  ctx: GatewayContext,
  input: { uid?: unknown; name?: unknown; description?: unknown; manifestId?: unknown; workspaceKey?: unknown },
) {
  const uid = assertUid(input.uid)
  if (await ctx.repo.getApp(uid)) throw httpError(409, `app "${uid}" already exists`)
  const app = await ctx.repo.createApp({
    uid,
    name: String(input.name ?? uid).trim() || uid,
    description: String(input.description ?? '').trim(),
    manifestId: input.manifestId ? String(input.manifestId).trim() : null,
    workspaceKey: optionalKey(input.workspaceKey),
  })
  return {
    app: summarise(app, 0, ctx.now(), baseOf(ctx)),
    notify: notifyEvent(ctx, app, 'app.created', { uid: app.uid, name: app.name }),
  }
}

export async function updateApp(
  ctx: GatewayContext,
  uid: string,
  patch: { name?: unknown; description?: unknown; manifestId?: unknown; workspaceKey?: unknown },
) {
  const app = await requireApp(ctx, uid)
  const updated = await ctx.repo.updateApp(uid, {
    name: patch.name !== undefined ? String(patch.name).trim() || app.name : undefined,
    description: patch.description !== undefined ? String(patch.description).trim() : undefined,
    manifestId:
      patch.manifestId !== undefined
        ? patch.manifestId
          ? String(patch.manifestId).trim()
          : null
        : undefined,
    workspaceKey: patch.workspaceKey !== undefined ? optionalKey(patch.workspaceKey) : undefined,
  })
  return {
    app: summarise(updated, (await ctx.repo.listSchemas(uid)).length, ctx.now(), baseOf(ctx)),
    notify: notifyEvent(ctx, updated, 'app.updated', { uid, name: updated.name }),
  }
}

export async function deleteApp(ctx: GatewayContext, uid: string) {
  const app = await requireApp(ctx, uid)
  const notify = notifyEvent(ctx, app, 'app.deleted', { uid })
  await ctx.repo.deleteApp(uid)
  return { deleted: true as const, notify }
}

export async function publishSchema(
  ctx: GatewayContext,
  uid: string,
  input: { bytes: Uint8Array; version: unknown; name?: unknown; notes?: unknown },
) {
  const app = await requireApp(ctx, uid)
  const packed = await packUpload(input.bytes)
  const bytes = new TextEncoder().encode(packed.document)
  const { parsed } = parseDocument(bytes)
  const version = assertVersion(input.version || versionOf(parsed) || '')
  const digest = sha256Hex(bytes)

  const existing = (await ctx.repo.listSchemas(uid)).find((schema) => schema.version === version)
  if (existing) {
    throw httpError(409, `version ${version} already exists (${existing.id}); bump the version`, {
      schemaId: existing.id,
    })
  }

  const jsonFile = await ctx.repo.storeJson(bytes, `${uid}-${version}.json`)
  const schema = await ctx.repo.createSchema({
    appId: uid,
    name: String(input.name ?? `${uid} ${version}`).trim() || `${uid} ${version}`,
    version,
    jsonFile,
    sha256: digest,
    size: bytes.length,
    notes: String(input.notes ?? '').trim(),
    uploadedAt: ctx.now().toISOString(),
  })

  const manifestId = manifestIdOf(parsed)
  if (manifestId && !app.manifestId) {
    await ctx.repo.updateApp(uid, { manifestId })
  }

  return {
    schema,
    structure: packed.structure,
    notify: notifyEvent(ctx, app, 'schema.uploaded', {
      schemaId: schema.id,
      version: schema.version,
      sha256: schema.sha256,
      size: schema.size,
      manifestId: manifestId ?? app.manifestId,
      verified: false,
    }),
  }
}

/** Packs a zip tree (or a legacy JSON document) and turns a bad tree into a 422 with its issues. */
async function packUpload(bytes: Bytes) {
  try {
    return await packWorkspaceUpload(bytes, (data) => unzipSync(data))
  } catch (cause) {
    if (cause instanceof WorkspaceBundleError) {
      throw httpError(422, cause.message, { issues: cause.issues })
    }
    throw cause
  }
}

export async function verifySchema(ctx: GatewayContext, uid: string, schemaId: string) {
  const app = await requireApp(ctx, uid)
  const schema = await requireSchema(ctx, app, schemaId)
  const alreadyPublished = app.schemaId === schema.id && schema.verified
  const publishedAt = ctx.now().toISOString()
  const verified = await ctx.repo.updateSchema(schema.id, { verified: true, verifiedAt: publishedAt })
  const manifestId = await manifestIdFrom(ctx, verified)
  const updated = await ctx.repo.updateApp(uid, {
    version: verified.version,
    schemaId: verified.id,
    verified: true,
    publishedAt,
    manifestId: app.manifestId ?? manifestId,
  })

  return {
    app: summarise(updated, (await ctx.repo.listSchemas(uid)).length, ctx.now(), baseOf(ctx)),
    schema: verified,
    alreadyPublished,
    notify: alreadyPublished
      ? async () => []
      : notifyEvent(ctx, updated, 'schema.verified', {
          schemaId: verified.id,
          version: verified.version,
          sha256: verified.sha256,
          size: verified.size,
          manifestId: updated.manifestId,
          binUrl: urlsFor(updated, baseOf(ctx)).bin,
        }),
  }
}

export async function rejectSchema(ctx: GatewayContext, uid: string, schemaId: string, reason?: unknown) {
  const app = await requireApp(ctx, uid)
  const schema = await requireSchema(ctx, app, schemaId)
  const wasPublished = app.schemaId === schema.id
  const rejected = await ctx.repo.updateSchema(schema.id, { verified: false, verifiedAt: null })
  if (wasPublished) {
    await ctx.repo.updateApp(uid, { version: null, schemaId: null, verified: false, publishedAt: null })
  }
  return {
    schema: rejected,
    unpublished: wasPublished,
    notify: notifyEvent(ctx, app, 'schema.rejected', {
      schemaId: rejected.id,
      version: rejected.version,
      reason: String(reason ?? '').trim() || null,
      unpublished: wasPublished,
    }),
  }
}

export async function deleteSchema(ctx: GatewayContext, uid: string, schemaId: string) {
  const app = await requireApp(ctx, uid)
  const schema = await requireSchema(ctx, app, schemaId)
  if (app.schemaId === schema.id) {
    throw httpError(409, 'this version is published; reject it before deleting')
  }
  await ctx.repo.deleteSchema(schema.id)
  return {
    deleted: true as const,
    notify: notifyEvent(ctx, app, 'schema.deleted', { schemaId: schema.id, version: schema.version }),
  }
}

export async function schemaDocument(ctx: GatewayContext, uid: string, schemaId: string) {
  const app = await requireApp(ctx, uid)
  const schema = await requireSchema(ctx, app, schemaId)
  return { schema, text: await ctx.repo.readJson(schema) }
}

export async function addWebhook(
  ctx: GatewayContext,
  uid: string,
  input: { url?: unknown; events?: unknown; secret?: unknown },
) {
  const app = await requireApp(ctx, uid)
  const url = String(input.url ?? '').trim()
  if (!/^https?:\/\/[^\s]+$/.test(url)) throw httpError(422, 'webhook url must be an http(s) URL')
  const endpoint = newWebhookEndpoint({
    url,
    events: normaliseEvents(input.events),
    secret: typeof input.secret === 'string' ? input.secret : undefined,
    now: ctx.now(),
  })
  await ctx.repo.updateApp(uid, { webhooks: [...app.webhooks, endpoint] })
  return endpoint
}

export async function removeWebhook(ctx: GatewayContext, uid: string, hookId: string) {
  const app = await requireApp(ctx, uid)
  const remaining = app.webhooks.filter((endpoint) => endpoint.id !== hookId)
  if (remaining.length === app.webhooks.length) throw httpError(404, `no webhook ${hookId}`)
  await ctx.repo.updateApp(uid, { webhooks: remaining })
  return { deleted: true as const, id: hookId }
}

export async function testWebhook(ctx: GatewayContext, uid: string, hookId: string) {
  const app = await requireApp(ctx, uid)
  const endpoint = app.webhooks.find((hook) => hook.id === hookId)
  if (!endpoint) throw httpError(404, `no webhook ${hookId}`)
  const deliveries = await ctx.webhooks.dispatch({ ...app, webhooks: [endpoint] }, 'ping', {
    uid,
    message: 'apex gateway test delivery',
  })
  await recordDeliveries(ctx, uid, deliveries)
  return { deliveries }
}

/** Every app with a verified version, in the shape `DevWorkspaceImport.parseCatalogue` reads. */
export async function workspaceCatalogue(ctx: GatewayContext) {
  const apps = await ctx.repo.listApps()
  const workspaces: Array<Record<string, unknown>> = []
  const now = ctx.now()
  for (const app of apps) {
    if (appStatus(app, now) !== 'active') continue
    const published = await publishedSchema(ctx, app)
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
      ...urlsFor(app, baseOf(ctx)),
    })
  }
  return { count: workspaces.length, workspaces }
}

export async function workspaceDocument(ctx: GatewayContext, slug: string) {
  const { app, schema } = await resolvePublished(ctx, slug)
  const text = await ctx.repo.readJson(schema)
  return { app, schema, text, etag: `"${schema.sha256}"` }
}

export async function workspaceBin(ctx: GatewayContext, slug: string) {
  const { app, schema } = await resolvePublished(ctx, slug)
  const key = app.workspaceKey ? workspaceKeyFrom(app.workspaceKey) : ctx.key
  if (!key) {
    throw httpError(
      404,
      "this gateway has no workspace key; set APEX_WORKSPACE_KEY (or the app's workspaceKey) to serve workspace.bin",
    )
  }
  // Unpacked at upload, re-stamped here: expiry, plan and the manifest identity come from the
  // app row so a stale upload cannot outlive its licence or claim another workspace's id.
  const base = (ctx.publicUrl ?? '').replace(/\/+$/, '')
  const controlled = injectWorkspaceControls(await ctx.repo.readJson(schema), {
    uid: app.uid,
    manifestId: app.manifestId,
    expiresAt: app.expiresAt,
    plan: app.plan,
    // Stable, or every read would seal different bytes and the bin could never answer a 304.
    issuedAt: app.publishedAt ?? app.createdAt,
    baseUrl: base ? `${base}/api/workspaces` : null,
    slug: app.uid,
  })
  return {
    app,
    schema,
    bin: await sealWorkspaceBin(controlled, key, ctx.sealer),
    etag: `"${sha256Hex(controlled)}"`,
  }
}

export async function workspaceShare(ctx: GatewayContext, slug: string, origin: string) {
  const { app, schema } = await resolvePublished(ctx, slug)
  const base = (ctx.publicUrl ?? origin).replace(/\/+$/, '')
  const url = `${base}${urlsFor(app).index}`
  return {
    slug: app.uid,
    manifestId: app.manifestId ?? app.uid,
    version: schema.version,
    url,
    qr: renderSVG(url),
  }
}

/** Resolves a slug or `manifest.id` to the currently published, verified schema. */
export async function resolvePublished(ctx: GatewayContext, slug: string) {
  const apps = await ctx.repo.listApps()
  const app = apps.find((candidate) => candidate.uid === slug || candidate.manifestId === slug)
  if (!app) throw httpError(404, `unknown workspace "${slug}"`)
  const status = appStatus(app, ctx.now())
  if (status === 'expired') {
    throw httpError(410, `workspace "${app.uid}" expired on ${app.expiresAt}; renew it in the dashboard`, {
      status,
      expiresAt: app.expiresAt,
    })
  }
  if (status === 'revoked') {
    throw httpError(403, `workspace "${app.uid}" was revoked by an administrator`, { status })
  }
  const schema = await publishedSchema(ctx, app)
  if (!schema) {
    throw httpError(404, `workspace "${app.uid}" has no verified version published`)
  }
  return { app, schema }
}

async function publishedSchema(ctx: GatewayContext, app: AppRecord): Promise<SchemaRecord | null> {
  if (!app.verified || !app.schemaId) return null
  const schema = await ctx.repo.getSchema(app.schemaId)
  if (!schema || !schema.verified) return null
  return schema
}

async function manifestIdFrom(ctx: GatewayContext, schema: SchemaRecord): Promise<string | null> {
  try {
    const { parsed } = parseDocument(new TextEncoder().encode(await ctx.repo.readJson(schema)))
    return manifestIdOf(parsed)
  } catch {
    return null
  }
}

function optionalKey(value: unknown): string | null {
  const text = typeof value === 'string' ? value.trim() : ''
  if (!text) return null
  const key = workspaceKeyFrom(text)
  if (!key || key.length !== 32) {
    throw httpError(422, 'workspaceKey must be 32 bytes (64 hex, base64 or passphrase)')
  }
  return text
}

function normaliseEvents(value: unknown): string[] {
  if (value === undefined || value === null || value === '') return []
  const list = Array.isArray(value) ? value : String(value).split(',')
  const events = list.map((entry) => String(entry).trim()).filter(Boolean)
  const unknown = events.filter((event) => !isWebhookEvent(event))
  if (unknown.length > 0) throw httpError(422, `unknown webhook events: ${unknown.join(', ')}`)
  return events
}

// --- licensing and ownership -----------------------------------------------------------------

/** Owner, expiry, revocation and plan — the admin controls over a workspace. */
export async function setAppLicense(
  ctx: GatewayContext,
  uid: string,
  patch: { ownerId?: unknown; ownerEmail?: unknown; expiresAt?: unknown; revoked?: unknown; plan?: unknown },
) {
  const app = await requireApp(ctx, uid)
  const expiresAt =
    patch.expiresAt === undefined
      ? undefined
      : patch.expiresAt === null || patch.expiresAt === ''
        ? null
        : parseExpiry(patch.expiresAt)
  const updated = await ctx.repo.updateApp(uid, {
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
    app: summarise(updated, (await ctx.repo.listSchemas(uid)).length, ctx.now(), baseOf(ctx)),
    notify: notifyEvent(ctx, updated, 'app.updated', {
      uid,
      status: appStatus(updated, ctx.now()),
      ownerEmail: updated.ownerEmail,
      expiresAt: updated.expiresAt,
      revoked: updated.revoked,
    }),
  }
}

/** `2026-12-31`, `2026-12-31T23:00:00Z` or a number of days from now. */
export function parseExpiry(value: unknown, now: Date = new Date()): string {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return new Date(now.getTime() + value * 86_400_000).toISOString()
  }
  const text = String(value ?? '').trim()
  if (!text) throw httpError(422, 'expiry is required')
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    const endOfDay = new Date(`${text}T23:59:59.999Z`)
    if (Number.isNaN(endOfDay.getTime())) throw httpError(422, 'expiry must be an ISO date')
    return endOfDay.toISOString()
  }
  const parsed = Date.parse(text)
  if (Number.isNaN(parsed)) throw httpError(422, 'expiry must be an ISO date or a day count')
  return new Date(parsed).toISOString()
}

/** The signed-in user's own workspaces, in the shape the dashboard renders. */
export async function myWorkspaces(ctx: GatewayContext, user: { id: string; email: string }) {
  const apps = await ctx.repo.listApps()
  const now = ctx.now()
  const owned = apps.filter(
    (app) =>
      (app.ownerId && app.ownerId === user.id) ||
      (app.ownerEmail && app.ownerEmail.toLowerCase() === user.email.toLowerCase()),
  )
  const workspaces: Array<Record<string, unknown>> = []
  for (const app of owned) {
    const published = await publishedSchema(ctx, app)
    const status = appStatus(app, now)
    workspaces.push({
      uid: app.uid,
      name: app.name,
      description: app.description,
      manifestId: app.manifestId,
      version: app.version,
      status,
      plan: app.plan,
      expiresAt: app.expiresAt,
      daysLeft: app.expiresAt ? Math.ceil((Date.parse(app.expiresAt) - now.getTime()) / 86_400_000) : null,
      verified: app.verified,
      sha256: published?.sha256 ?? null,
      size: published?.size ?? null,
      publishedAt: app.publishedAt,
      urls: urlsFor(app, baseOf(ctx)),
    })
  }
  return { count: workspaces.length, workspaces }
}

export async function submitRequest(
  ctx: GatewayContext,
  user: { id: string; email: string },
  input: { name?: unknown; slug?: unknown; description?: unknown; platform?: unknown },
) {
  const name = String(input.name ?? '').trim()
  if (name.length < 2) throw httpError(422, 'workspace name must be at least 2 characters')
  const slug = String(input.slug ?? slugify(name)).trim().toLowerCase()
  if (!UID_PATTERN.test(slug)) {
    throw httpError(422, 'slug must be 2-49 chars of a-z, 0-9, "-" or "_"')
  }
  const open = (await ctx.repo.listRequests()).find(
    (request) => request.userId === user.id && request.status === 'pending',
  )
  if (open) throw httpError(409, 'you already have a request under review', { requestId: open.id })
  if (await ctx.repo.getApp(slug)) {
    throw httpError(409, `the slug "${slug}" is taken; pick another`)
  }
  const claimed = (await ctx.repo.listRequests()).find(
    (candidate) => candidate.slug === slug && candidate.status !== 'rejected' && candidate.userId !== user.id,
  )
  if (claimed) throw httpError(409, `the slug "${slug}" is already requested; pick another`)
  const request = await ctx.repo.createRequest({
    userId: user.id,
    email: user.email,
    name,
    slug,
    description: String(input.description ?? '').trim(),
    platform: String(input.platform ?? '').trim(),
  })
  return { request }
}

export async function requestsFor(ctx: GatewayContext, user: { id: string }) {
  const requests = (await ctx.repo.listRequests()).filter((request) => request.userId === user.id)
  return { count: requests.length, requests }
}

export async function allRequests(ctx: GatewayContext) {
  const requests = await ctx.repo.listRequests()
  return { count: requests.length, requests }
}

/**
 * Approves or rejects a request. Approval provisions the app, assigns it to the requester and
 * starts its licence, so the workspace is one upload away from being served.
 */
export async function decideRequest(
  ctx: GatewayContext,
  requestId: string,
  input: { status?: unknown; note?: unknown; expiresAt?: unknown; plan?: unknown },
) {
  const request = await ctx.repo.getRequest(requestId)
  if (!request) throw httpError(404, `unknown request "${requestId}"`)
  if (request.status !== 'pending') throw httpError(409, `request already ${request.status}`)
  const status = String(input.status ?? '').trim()
  if (status !== 'approved' && status !== 'rejected') {
    throw httpError(422, 'status must be "approved" or "rejected"')
  }
  const now = ctx.now()
  if (status === 'rejected') {
    const rejected = await ctx.repo.updateRequest(request.id, {
      status: 'rejected',
      adminNote: String(input.note ?? '').trim(),
      decidedAt: now.toISOString(),
    })
    return { request: rejected }
  }

  let app = await ctx.repo.getApp(request.slug)
  if (!app) {
    const created = await ctx.repo.createApp({
      uid: request.slug,
      name: request.name,
      description: request.description,
      ownerId: request.userId,
      ownerEmail: request.email,
      expiresAt: parseExpiry(input.expiresAt ?? 30, now),
      plan: String(input.plan ?? 'standard').trim() || 'standard',
    })
    app = created
  } else {
    app = await ctx.repo.updateApp(app.uid, {
      ownerId: request.userId,
      ownerEmail: request.email,
      expiresAt: app.expiresAt ?? parseExpiry(input.expiresAt ?? 30, now),
    })
  }
  const approved = await ctx.repo.updateRequest(request.id, {
    status: 'approved',
    adminNote: String(input.note ?? '').trim(),
    appUid: app.uid,
    decidedAt: now.toISOString(),
  })
  return {
    request: approved,
    app: summarise(app, (await ctx.repo.listSchemas(app.uid)).length, now, baseOf(ctx)),
    notify: notifyEvent(ctx, app, 'app.created', {
      uid: app.uid,
      name: app.name,
      ownerEmail: app.ownerEmail,
      expiresAt: app.expiresAt,
    }),
  }
}

// --- complaints ------------------------------------------------------------------------------

export async function submitComplaint(
  ctx: GatewayContext,
  user: { id: string; email: string },
  input: {
    subject?: unknown
    message?: unknown
    category?: unknown
    severity?: unknown
    appUid?: unknown
  },
) {
  const subject = String(input.subject ?? '').trim()
  const message = String(input.message ?? '').trim()
  if (subject.length < 3) throw httpError(422, 'subject must be at least 3 characters')
  if (message.length < 10) throw httpError(422, 'describe the problem in at least 10 characters')
  const severity = String(input.severity ?? 'normal').trim()
  if (!['low', 'normal', 'high'].includes(severity)) {
    throw httpError(422, 'severity must be low, normal or high')
  }
  const complaint = await ctx.repo.createComplaint({
    userId: user.id,
    email: user.email,
    subject,
    message,
    category: String(input.category ?? 'general').trim() || 'general',
    severity: severity as Complaint['severity'],
    appUid: input.appUid ? String(input.appUid).trim() : null,
  })
  return { complaint }
}

export async function complaintsFor(ctx: GatewayContext, user: { id: string }) {
  const complaints = (await ctx.repo.listComplaints()).filter((entry) => entry.userId === user.id)
  return { count: complaints.length, complaints }
}

export async function allComplaints(ctx: GatewayContext) {
  const complaints = await ctx.repo.listComplaints()
  return { count: complaints.length, complaints }
}

export async function updateComplaint(
  ctx: GatewayContext,
  id: string,
  input: { status?: unknown; note?: unknown },
) {
  const complaint = await ctx.repo.getComplaint(id)
  if (!complaint) throw httpError(404, `unknown complaint "${id}"`)
  const status = String(input.status ?? complaint.status).trim()
  if (!['open', 'in_progress', 'resolved', 'closed'].includes(status)) {
    throw httpError(422, 'status must be open, in_progress, resolved or closed')
  }
  const updated = await ctx.repo.updateComplaint(id, {
    status: status as Complaint['status'],
    adminNote: input.note === undefined ? complaint.adminNote : String(input.note).trim(),
  })
  return { complaint: updated }
}

// --- accounts --------------------------------------------------------------------------------

export async function listUsers(ctx: GatewayContext): Promise<{ count: number; users: UserRecord[] }> {
  const users = await ctx.repo.listUsers()
  return { count: users.length, users }
}

/** One round trip for the dashboard's landing screen. */
export async function userOverview(ctx: GatewayContext, user: { id: string; email: string; role: string }) {
  const workspaces = await myWorkspaces(ctx, user)
  const requests = await requestsFor(ctx, user)
  const complaints = await complaintsFor(ctx, user)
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

export function slugify(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 49)
}
