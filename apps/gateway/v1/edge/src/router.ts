/**
 * The HTTP surface, routed from the path ApexKit hands the script.
 *
 * A script is invoked at `/api/v1/run/<name>` and everything after that is `req.url`'s path, so
 * one script owns a whole API: `/api/apps/<uid>/schemas` arrives here as `/api/apps/<uid>/schemas`.
 * The handset's `/api/workspaces/<slug>/workspace.bin` therefore keeps its shape, with
 * `<origin>/api/v1/run/gateway` as the base URL it is given.
 */
import { GatewayError } from './errors'
import { decoder, encoder, fromBase64, type Bytes } from './platform'
import { WorkspaceBundleError, decodeUploadEnvelope } from '../../../shared/workspace-bundle'
import { authenticate, registerAccount } from './auth'
import { requireAdminAccess, requireAdminUser, requireUser, sessionUser } from './session'
import {
  addWebhook,
  allComplaints,
  allRequests,
  appDetail,
  createAppRecord,
  decideRequest,
  deleteApp,
  deleteSchema,
  listApps,
  listUsers,
  myWorkspaces,
  publishSchema,
  rejectSchema,
  removeWebhook,
  requestsFor,
  complaintsFor,
  resolvePublished,
  schemaDocument,
  setAppLicense,
  submitComplaint,
  submitRequest,
  testWebhook,
  updateApp,
  updateComplaint,
  userOverview,
  verifySchema,
  workspaceBin,
  workspaceCatalogue,
  workspaceDocument,
  workspaceShare,
  type GatewayContext,
} from './service'
import type { WebhookDelivery } from './types'

/** A workspace folder zip may be larger than the packed document it becomes. */
const MAX_UPLOAD_BYTES = 32 * 1024 * 1024

export interface GatewayRequest {
  method: string
  url: string
  headers: { get(name: string): string | null }
  auth?: { id?: unknown; email?: unknown; role?: unknown } | null
  json(): Promise<unknown>
  text(): Promise<string>
  arrayBuffer(): Promise<ArrayBuffer>
}

export interface Reply {
  status: number
  headers: Record<string, string>
  body: string | Bytes | null
}

const JSON_TYPE = 'application/json; charset=utf-8'

/** Applied to every reply, so a browser on another origin can read the API. */
function cors(headers: Record<string, string>): Record<string, string> {
  return {
    'access-control-allow-origin': '*',
    'access-control-allow-headers': 'authorization, content-type, if-none-match',
    'access-control-allow-methods': 'GET, POST, PATCH, DELETE, OPTIONS',
    'access-control-expose-headers': 'etag, x-apex-version, x-apex-sha256',
    ...headers,
  }
}

function json(value: unknown, status = 200): Reply {
  return { status, headers: cors({ 'content-type': JSON_TYPE }), body: JSON.stringify(value ?? null) }
}

function text(value: string, status = 200, headers: Record<string, string> = {}): Reply {
  return {
    status,
    headers: cors({ 'content-type': 'text/plain; charset=utf-8', ...headers }),
    body: value,
  }
}

async function body(req: GatewayRequest): Promise<Record<string, unknown>> {
  try {
    const parsed = await req.json()
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {}
  } catch {
    return {}
  }
}

interface Part {
  name: string
  filename?: string
  data: Bytes
}

/** `multipart/form-data`, parsed here because the sandbox has no `req.formData()`. */
export function parseMultipart(payload: Bytes, contentType: string): Part[] {
  const match = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(contentType)
  const boundary = (match?.[1] ?? match?.[2] ?? '').trim()
  if (!boundary) throw new GatewayError(422, 'multipart body without a boundary')
  const delimiter = new TextEncoder().encode(`--${boundary}`)
  const parts: Part[] = []

  const indexOf = (haystack: Bytes, needle: Bytes, from: number): number => {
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
    const headerEnd = indexOf(chunk, new TextEncoder().encode('\r\n\r\n'), 0)
    if (headerEnd !== -1) {
      const header = decoder.decode(chunk.subarray(0, headerEnd))
      const name = /name="([^"]*)"/i.exec(header)?.[1] ?? ''
      const filename = /filename="([^"]*)"/i.exec(header)?.[1]
      let data = chunk.subarray(headerEnd + 4)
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
async function readUpload(
  req: GatewayRequest,
  query: URLSearchParams,
): Promise<{ bytes: Bytes; version: unknown; name: unknown; notes: unknown }> {
  const contentType = (req.headers.get('content-type') ?? '').toLowerCase()
  let version: unknown = query.get('version') ?? undefined
  let name: unknown = query.get('name') ?? undefined
  let notes: unknown = query.get('notes') ?? undefined
  const raw = new Uint8Array(await req.arrayBuffer())
  // A base64 envelope is a third larger than the archive it carries.
  if (raw.length > MAX_UPLOAD_BYTES * 2) {
    throw new GatewayError(413, `the upload is larger than ${MAX_UPLOAD_BYTES} bytes`)
  }
  const decoded = (bytes: Bytes, type = contentType) => {
    try {
      return decodeUploadEnvelope(bytes, type)
    } catch (cause) {
      if (cause instanceof WorkspaceBundleError) {
        throw new GatewayError(422, cause.message, { issues: cause.issues })
      }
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
    if (!file) throw new GatewayError(422, 'missing "file" part')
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

function originOf(req: GatewayRequest): string {
  const forwardedProto = req.headers.get('x-forwarded-proto')
  const proto = forwardedProto ? forwardedProto.split(',')[0].trim() : new URL(req.url).protocol.replace(':', '')
  const host = req.headers.get('x-forwarded-host') ?? req.headers.get('host') ?? new URL(req.url).host
  return `${proto}://${host}`
}

function etagMatches(req: GatewayRequest, etag: string): boolean {
  const header = req.headers.get('if-none-match') ?? ''
  return Boolean(header) && header.split(',').some((value) => value.trim() === etag)
}

/** Webhook fan-out is awaited: the runtime is discarded as soon as the handler settles. */
async function notify(deliveries: () => Promise<WebhookDelivery[]>): Promise<void> {
  try {
    await deliveries()
  } catch {
    // A broken receiver must never fail the publish that triggered it.
  }
}

/** Always answers: a thrown `GatewayError` becomes its status and message. */
/**
 * The route path, with the function's mount point removed.
 *
 * ApexKit hands the script the path after `/api/v1/run/<name>`, but a proxy, a direct call or a
 * `Request` built by a test may carry the whole thing; both shapes must route the same.
 */
function pathOf(pathname: string, publicUrl?: string): string {
  let path = pathname
  const mount = publicUrl ? new URL(publicUrl).pathname.replace(/\/+$/, '') : ''
  if (mount && (path === mount || path.startsWith(`${mount}/`))) path = path.slice(mount.length) || '/'
  return path.replace(/\/+$/, '') || '/'
}

export async function handle(ctx: GatewayContext, req: GatewayRequest): Promise<Reply> {
  try {
    return await route(ctx, req)
  } catch (error) {
    return toReply(error)
  }
}

async function route(ctx: GatewayContext, req: GatewayRequest): Promise<Reply> {
  const url = new URL(req.url)
  const path = pathOf(url.pathname, ctx.publicUrl)
  const query = url.searchParams
  const method = req.method.toUpperCase()
  const segments = path.split('/').filter(Boolean)
  const route = `/${segments.join('/')}`

  // The dashboard is a static SPA on its own origin; the public workspace routes carry no
  // credentials, so a wildcard is safe and makes the QR panel work without a proxy.
  if (method === 'OPTIONS') {
    return { status: 204, headers: cors({}), body: null }
  }

  // --- public -----------------------------------------------------------------------------
  if (route === '/' || route === '/api/health') {
    const started = ctx.now().getTime()
    return json({
      status: 'ok',
      runtime: 'apexkit-edge',
      baseUrl: ctx.env?.baseUrl,
      collections: ['apps', 'json_schemas', 'workspace_requests', 'complaints'],
      binKeyConfigured: Boolean(ctx.key),
      latencyMs: ctx.now().getTime() - started,
      time: ctx.now().toISOString(),
    })
  }

  if (route === '/api/auth/login' && method === 'POST') {
    const { user, token } = await authenticate(ctx, await body(req))
    return json({ user, token })
  }
  if (route === '/api/auth/register' && method === 'POST') {
    const { user, token } = await registerAccount(ctx, await body(req))
    return json({ user, token }, 201)
  }
  if (route === '/api/auth/me' || route === '/api/me') {
    const user = sessionUser(req, ctx)
    // v1 has no developer budgets; the shared dashboard reads both shapes from `/api/me`.
    return json({ user, developer: null })
  }
  if (route === '/api/auth/logout') {
    // The token is the session; discarding it client-side is the logout.
    return json({ ok: true })
  }

  // --- workspaces: the handset's public surface ---------------------------------------------
  if (segments[0] === 'api' && segments[1] === 'workspaces') {
    if (segments.length === 2) return json(await workspaceCatalogue(ctx))
    if (segments[2] === 'index.json' && segments.length === 3) return json(await workspaceCatalogue(ctx))
    const slug = segments[2]
    const leaf = segments[3]
    if (slug && leaf === 'index.json') {
      const { text: document, etag, schema } = await workspaceDocument(ctx, slug)
      if (etagMatches(req, etag)) return { status: 304, headers: cors({ etag }), body: null }
      return text(document, 200, {
        'content-type': JSON_TYPE,
        'cache-control': 'no-cache',
        etag,
        'x-apex-version': schema.version,
        'x-apex-sha256': schema.sha256,
      })
    }
    if (slug && leaf === 'workspace.bin') {
      const { bin, etag, schema } = await workspaceBin(ctx, slug)
      if (etagMatches(req, etag)) return { status: 304, headers: cors({ etag }), body: null }
      return {
        status: 200,
        headers: cors({
          'content-type': 'application/octet-stream',
          'cache-control': 'no-cache',
          etag,
          'x-apex-version': schema.version,
          'x-apex-sha256': schema.sha256,
        }),
        body: bin,
      }
    }
    if (slug && leaf === 'share') return json(await workspaceShare(ctx, slug, originOf(req)))
    if (slug && leaf === undefined) {
      // `/api/workspaces/<slug>` is the workspace view: the document plus its ETag.
      const { text: document, etag } = await workspaceDocument(ctx, slug)
      return text(document, 200, { 'content-type': JSON_TYPE, etag })
    }
    throw new GatewayError(404, `unknown workspace route "${route}"`)
  }

  // --- the signed-in user -------------------------------------------------------------------
  if (route === '/api/me/overview') {
    const user = requireUser(req, ctx)
    return json({ user, summary: await userOverview(ctx, user) })
  }
  if (route === '/api/me/workspaces') return json(await myWorkspaces(ctx, requireUser(req, ctx)))
  if (route === '/api/me/requests') {
    const user = requireUser(req, ctx)
    if (method === 'POST') return json(await submitRequest(ctx, user, await body(req)), 201)
    return json(await requestsFor(ctx, user))
  }
  if (route === '/api/me/complaints') {
    const user = requireUser(req, ctx)
    if (method === 'POST') return json(await submitComplaint(ctx, user, await body(req)), 201)
    return json(await complaintsFor(ctx, user))
  }

  // --- apps: the machine token or an admin account ------------------------------------------
  if (segments[0] === 'api' && segments[1] === 'apps') {
    requireAdminAccess(ctx, req)
    if (segments.length === 2) {
      if (method === 'GET') return json(await listApps(ctx))
      if (method === 'POST') {
        const { app, notify: fanOut } = await createAppRecord(ctx, await body(req))
        await notify(fanOut)
        return json(app, 201)
      }
      throw new GatewayError(405, `${method} is not allowed on ${route}`)
    }

    const uid = segments[2]
    if (segments.length === 3) {
      if (method === 'GET') return json(await appDetail(ctx, uid))
      if (method === 'PATCH') {
        const { app, notify: fanOut } = await updateApp(ctx, uid, await body(req))
        await notify(fanOut)
        return json(app)
      }
      if (method === 'DELETE') {
        const { notify: fanOut } = await deleteApp(ctx, uid)
        await notify(fanOut)
        return json({ deleted: true })
      }
      throw new GatewayError(405, `${method} is not allowed on ${route}`)
    }

    if (segments[3] === 'license' && method === 'PATCH') {
      const { app, notify: fanOut } = await setAppLicense(ctx, uid, await body(req))
      await notify(fanOut)
      return json({ app })
    }

    if (segments[3] === 'schemas') {
      if (segments.length === 4) {
        if (method === 'GET') {
          const detail = await appDetail(ctx, uid)
          return json({ count: detail.schemas.length, schemas: detail.schemas, app: detail.app })
        }
        if (method === 'POST') {
          const upload = await readUpload(req, query)
          const { schema, structure, notify: fanOut } = await publishSchema(ctx, uid, upload)
          await notify(fanOut)
          return json({ ...schema, structure }, 201)
        }
        throw new GatewayError(405, `${method} is not allowed on ${route}`)
      }
      const schemaId = segments[4]
      if (segments[5] === 'download') {
        const { schema, text: document } = await schemaDocument(ctx, uid, schemaId)
        return text(document, 200, {
          'content-type': JSON_TYPE,
          'x-apex-sha256': schema.sha256,
          'x-apex-verified': String(schema.verified),
          'content-disposition': `attachment; filename="${schema.name.replace(/[^\w.-]+/g, '_')}.json"`,
        })
      }
      if (segments[5] === 'verify' && method === 'POST') {
        const { app, schema, notify: fanOut } = await verifySchema(ctx, uid, schemaId)
        await notify(fanOut)
        return json({ app, schema })
      }
      if (segments[5] === 'reject' && method === 'POST') {
        const payload = await body(req)
        const { schema, unpublished, notify: fanOut } = await rejectSchema(ctx, uid, schemaId, payload.reason)
        await notify(fanOut)
        return json({ schema, unpublished })
      }
      if (segments.length === 5 && method === 'DELETE') {
        const { notify: fanOut } = await deleteSchema(ctx, uid, schemaId)
        await notify(fanOut)
        return json({ deleted: true })
      }
      throw new GatewayError(405, `${method} is not allowed on ${route}`)
    }

    if (segments[3] === 'webhooks') {
      if (segments.length === 4) {
        if (method === 'GET') {
          const detail = await appDetail(ctx, uid)
          return json({ count: detail.webhooks.length, webhooks: detail.webhooks, deliveries: detail.deliveries })
        }
        if (method === 'POST') return json(await addWebhook(ctx, uid, await body(req)), 201)
        throw new GatewayError(405, `${method} is not allowed on ${route}`)
      }
      const hookId = segments[4]
      if (segments[5] === 'test' && method === 'POST') return json(await testWebhook(ctx, uid, hookId))
      if (segments.length === 5 && method === 'DELETE') return json(await removeWebhook(ctx, uid, hookId))
      throw new GatewayError(404, `unknown webhook route "${route}"`)
    }

    throw new GatewayError(404, `unknown app route "${route}"`)
  }

  // --- admin -------------------------------------------------------------------------------
  if (segments[0] === 'api' && segments[1] === 'admin') {
    const user = requireAdminUser(ctx, req)
    if (route === '/api/admin/users') return json(await listUsers(ctx))
    if (route === '/api/admin/requests') return json(await allRequests(ctx))
    if (route === '/api/admin/complaints') return json(await allComplaints(ctx))
    if (segments[2] === 'requests' && segments[4] === 'decide' && method === 'POST') {
      const result = await decideRequest(ctx, segments[3], await body(req))
      if (result.notify) await notify(result.notify)
      return json({ request: result.request, app: result.app ?? null, decidedBy: user.email })
    }
    if (segments[2] === 'complaints' && segments.length === 4 && method === 'PATCH') {
      return json(await updateComplaint(ctx, segments[3], await body(req)))
    }
    throw new GatewayError(404, `unknown admin route "${route}"`)
  }

  throw new GatewayError(404, `unknown route "${route}"`)
}

/** Turns a thrown error into the reply the dashboard already understands. */
export function toReply(error: unknown): Reply {
  if (error instanceof GatewayError) {
    return json(
      { status: error.status, statusMessage: error.message, message: error.message, data: error.data ?? null },
      error.status,
    )
  }
  const message = error instanceof Error ? error.message : String(error)
  return json({ status: 500, statusMessage: message, message }, 500)
}

export { fromBase64 }
