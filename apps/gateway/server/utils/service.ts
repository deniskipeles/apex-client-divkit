import { createHash } from 'node:crypto'
import { createError } from 'h3'
import { renderSVG } from 'uqr'
import { encodeWorkspaceBin, workspaceKeyFrom } from '@apex/workspace-bin'
import type { AppRecord, AppRepository, SchemaRecord, WebhookDelivery } from './types'
import { appendDeliveryLog, isWebhookEvent, newWebhookEndpoint, type WebhookDispatcher, type WebhookEvent } from './webhooks'

/** A workspace bundle is a few hundred KB; 5 MB leaves room for embedded icons. */
export const MAX_SCHEMA_BYTES = 5 * 1024 * 1024
const UID_PATTERN = /^[a-z0-9][a-z0-9_-]{1,48}$/
const VERSION_PATTERN = /^[0-9A-Za-z][0-9A-Za-z._+-]{0,31}$/

export interface GatewayContext {
  repo: AppRepository
  webhooks: WebhookDispatcher
  /** Default APXW key (`APEX_WORKSPACE_KEY`); an app's own `workspaceKey` wins. */
  key: Buffer | null
  publicUrl?: string
  now: () => Date
  env?: { apexkitUrl: string; adminToken: string }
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
  publishedAt: string | null
  schemaCount: number
  updatedAt: string
  urls: { index: string; bin: string; share: string }
}

export function httpError(statusCode: number, message: string, data?: Record<string, unknown>) {
  return createError({ statusCode, statusMessage: message, data })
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
export function parseDocument(bytes: Buffer): { text: string; parsed: Record<string, unknown> } {
  if (bytes.length === 0) throw httpError(422, 'empty body; upload a JSON document')
  if (bytes.length > MAX_SCHEMA_BYTES) {
    throw httpError(413, `document is larger than ${MAX_SCHEMA_BYTES} bytes`)
  }
  const text = bytes.toString('utf8')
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

export function sha256(bytes: Buffer | string): string {
  return createHash('sha256').update(bytes).digest('hex')
}

export function urlsFor(app: AppRecord) {
  return {
    index: `/api/workspaces/${app.uid}/index.json`,
    bin: `/api/workspaces/${app.uid}/workspace.bin`,
    share: `/api/workspaces/${app.uid}/share`,
  }
}

export function summarise(app: AppRecord, schemaCount: number): AppSummary {
  return {
    uid: app.uid,
    name: app.name,
    description: app.description,
    manifestId: app.manifestId,
    version: app.version,
    verified: app.verified,
    publishedAt: app.publishedAt,
    schemaCount,
    updatedAt: app.updatedAt,
    urls: urlsFor(app),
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
    summaries.push(summarise(app, (await ctx.repo.listSchemas(app.uid)).length))
  }
  return { count: summaries.length, apps: summaries }
}

export async function appDetail(ctx: GatewayContext, uid: string) {
  const app = await requireApp(ctx, uid)
  const schemas = await ctx.repo.listSchemas(app.uid)
  return {
    app: summarise(app, schemas.length),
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
    app: summarise(app, 0),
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
    app: summarise(updated, (await ctx.repo.listSchemas(uid)).length),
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
  input: { bytes: Buffer; version: unknown; name?: unknown; notes?: unknown },
) {
  const app = await requireApp(ctx, uid)
  const { parsed } = parseDocument(input.bytes)
  const version = assertVersion(input.version || versionOf(parsed) || '')
  const digest = sha256(input.bytes)

  const existing = (await ctx.repo.listSchemas(uid)).find((schema) => schema.version === version)
  if (existing) {
    throw httpError(409, `version ${version} already exists (${existing.id}); bump the version`, {
      schemaId: existing.id,
    })
  }

  const jsonFile = await ctx.repo.storeJson(input.bytes, `${uid}-${version}.json`)
  const schema = await ctx.repo.createSchema({
    appId: uid,
    name: String(input.name ?? `${uid} ${version}`).trim() || `${uid} ${version}`,
    version,
    jsonFile,
    sha256: digest,
    size: input.bytes.length,
    notes: String(input.notes ?? '').trim(),
    uploadedAt: ctx.now().toISOString(),
  })

  const manifestId = manifestIdOf(parsed)
  if (manifestId && !app.manifestId) {
    await ctx.repo.updateApp(uid, { manifestId })
  }

  return {
    schema,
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
    app: summarise(updated, (await ctx.repo.listSchemas(uid)).length),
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
          binUrl: urlsFor(updated).bin,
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
  for (const app of apps) {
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
      ...urlsFor(app),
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
  const text = await ctx.repo.readJson(schema)
  return { app, schema, bin: encodeWorkspaceBin(text, key), etag: `"${schema.sha256}"` }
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
    const { parsed } = parseDocument(Buffer.from(await ctx.repo.readJson(schema), 'utf8'))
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
