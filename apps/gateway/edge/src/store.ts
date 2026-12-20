/**
 * The repository over ApexKit's own storage: `$db` for the four collections and `$files` for
 * the uploaded documents.
 *
 * `$db` is already bound to the calling scope, so there is no connection to manage and no token
 * to refresh. Two ApexKit-only paths have no `$db` equivalent — the account list and password
 * login — and they forward the caller's own bearer token to the server it came from.
 */
import { GatewayError } from './errors'
import { decoder, toBase64, fromBase64 } from './platform'
import type {
  AppRecord,
  AppRepository,
  Complaint,
  SchemaRecord,
  UserRecord,
  WorkspaceRequest,
} from './types'

const APPS = 'apps'
const SCHEMAS = 'json_schemas'
const REQUESTS = 'workspace_requests'
const COMPLAINTS = 'complaints'
const PER_PAGE = 200

export interface StoreDeps {
  /** `$env.BASE_URL`, for the two routes that only exist on the server itself. */
  baseUrl: string
  /** The caller's bearer token, forwarded for admin-only ApexKit routes. */
  token?: string
  fetchImpl?: typeof fetch
}

interface Row {
  id: string | number
  data?: Record<string, unknown>
  created?: string
  updated?: string
}

/** SQLite writes `YYYY-MM-DD HH:MM:SS`; the dashboard and the ETags want ISO instants. */
function toIso(value: string | null | undefined, fallback: string): string {
  if (!value) return fallback
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value)) return `${value.replace(' ', 'T')}.000Z`
  return value
}

const text = (value: unknown): string => (typeof value === 'string' ? value : '')
const maybeText = (value: unknown): string | null => (typeof value === 'string' && value ? value : null)
const bool = (value: unknown): boolean => value === true
const list = <T>(value: unknown): T[] => (Array.isArray(value) ? (value as T[]) : [])

export class EdgeRepository implements AppRepository {
  private readonly rows = new Map<string, Row>()

  constructor(private readonly deps: StoreDeps) {}

  private get fetchImpl(): typeof fetch {
    const impl = this.deps.fetchImpl
    return impl ? (input, init) => impl(input, init) : (input, init) => globalThis.fetch(input, init)
  }

  private async listRows(collection: string, filter?: Record<string, unknown>): Promise<Row[]> {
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

  private remember(row: Row): Row {
    this.rows.set(String(row.id), row)
    return row
  }

  private async getRow(collection: string, id: string): Promise<Row | null> {
    const cached = this.rows.get(String(id))
    if (cached) return cached
    const row = (await $db.records.get(collection, id)) as Row | null
    return row ? this.remember(row) : null
  }

  private async adminGet<T>(path: string): Promise<T> {
    if (!this.deps.token) throw new GatewayError(401, 'sign in to continue')
    const response = await this.fetchImpl(`${this.deps.baseUrl}/api/v1${path}`, {
      headers: { authorization: `Bearer ${this.deps.token}` },
    })
    const body = await response.text()
    if (!response.ok) {
      throw new GatewayError(response.status, `ApexKit ${path} failed (${response.status})`, {
        body: body.slice(0, 400),
      })
    }
    return JSON.parse(body) as T
  }

  private toApp(row: Row): AppRecord {
    const data = row.data ?? {}
    const fallback = toIso(row.updated ?? row.created, new Date(0).toISOString())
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
      webhooks: list(data.webhooks),
      webhookLog: list(data.webhook_log),
      publishedAt: maybeText(data.published_at),
      createdAt: toIso(row.created, fallback),
      updatedAt: toIso(row.updated ?? row.created, fallback),
    }
  }

  async ensure(): Promise<void> {
    // Collections are created by `scripts/deploy.mjs`; a request never pays for schema work.
  }

  async listApps(): Promise<AppRecord[]> {
    const rows = await this.listRows(APPS)
    return rows.map((row) => this.toApp(row)).sort((a, b) => a.uid.localeCompare(b.uid))
  }

  async getApp(uid: string): Promise<AppRecord | null> {
    const rows = await this.listRows(APPS, { uid })
    const row = rows[0]
    return row ? this.toApp(row) : null
  }

  async createApp(input: {
    uid: string
    name: string
    description: string
    manifestId?: string | null
    workspaceKey?: string | null
    ownerId?: string | null
    ownerEmail?: string | null
    expiresAt?: string | null
    plan?: string
  }): Promise<AppRecord> {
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
    const row = await this.getRow(APPS, String(created.id))
    return this.toApp(row ?? { id: created.id, data: {} })
  }

  async updateApp(uid: string, patch: Partial<AppRecord>): Promise<AppRecord> {
    const app = await this.getApp(uid)
    if (!app) throw new GatewayError(404, `unknown app "${uid}"`)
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
    this.rows.delete(String(app.id))
    const row = await this.getRow(APPS, app.id)
    return this.toApp(row ?? { id: app.id, data: {} })
  }

  async deleteApp(uid: string): Promise<void> {
    const app = await this.getApp(uid)
    if (!app) return
    await $db.records.delete(APPS, app.id)
    this.rows.delete(String(app.id))
  }

  private toSchema(row: Row): SchemaRecord {
    const data = row.data ?? {}
    const fallback = toIso(row.updated ?? row.created, new Date(0).toISOString())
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

  async listSchemas(appId: string): Promise<SchemaRecord[]> {
    const rows = await this.listRows(SCHEMAS, { app_id: appId })
    return rows
      .map((row) => this.toSchema(row))
      .sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt) || Number(b.id) - Number(a.id))
  }

  async getSchema(id: string): Promise<SchemaRecord | null> {
    const row = await this.getRow(SCHEMAS, id)
    return row ? this.toSchema(row) : null
  }

  async createSchema(input: {
    appId: string
    name: string
    version: string
    jsonFile: string
    sha256: string
    size: number
    notes?: string
    uploadedAt?: string
  }): Promise<SchemaRecord> {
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
    const row = await this.getRow(SCHEMAS, String(created.id))
    return this.toSchema(row ?? { id: created.id, data: {} })
  }

  async updateSchema(id: string, patch: Partial<SchemaRecord>): Promise<SchemaRecord> {
    const schema = await this.getSchema(id)
    if (!schema) throw new GatewayError(404, `unknown schema "${id}"`)
    const data: Record<string, unknown> = {}
    if (patch.verified !== undefined) data.verified = patch.verified
    if (patch.verifiedAt !== undefined) data.verified_at = patch.verifiedAt
    if (patch.notes !== undefined) data.notes = patch.notes
    if (patch.name !== undefined) data.name = patch.name
    if (Object.keys(data).length > 0) await $db.records.update(SCHEMAS, schema.id, data)
    this.rows.delete(String(schema.id))
    const row = await this.getRow(SCHEMAS, schema.id)
    return this.toSchema(row ?? { id: schema.id, data: {} })
  }

  async deleteSchema(id: string): Promise<void> {
    await $db.records.delete(SCHEMAS, id)
    this.rows.delete(String(id))
  }

  private toRequest(row: Row): WorkspaceRequest {
    const data = row.data ?? {}
    const fallback = toIso(row.updated ?? row.created, new Date(0).toISOString())
    return {
      id: String(row.id),
      userId: text(data.user_id),
      email: text(data.email),
      name: text(data.name),
      slug: text(data.slug),
      description: text(data.description),
      platform: text(data.platform),
      status: (text(data.status) || 'pending') as WorkspaceRequest['status'],
      adminNote: text(data.admin_note),
      appUid: maybeText(data.app_uid),
      createdAt: toIso(text(data.created_at) || row.created, fallback),
      updatedAt: toIso(text(data.updated_at) || row.updated, fallback),
      decidedAt: maybeText(data.decided_at),
    }
  }

  async listRequests(): Promise<WorkspaceRequest[]> {
    const rows = await this.listRows(REQUESTS)
    return rows.map((row) => this.toRequest(row)).sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  }

  async getRequest(id: string): Promise<WorkspaceRequest | null> {
    const row = await this.getRow(REQUESTS, id)
    return row ? this.toRequest(row) : null
  }

  async createRequest(input: {
    userId: string
    email: string
    name: string
    slug: string
    description: string
    platform: string
  }): Promise<WorkspaceRequest> {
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
    const row = await this.getRow(REQUESTS, String(created.id))
    return this.toRequest(row ?? { id: created.id, data: {} })
  }

  async updateRequest(id: string, patch: Partial<WorkspaceRequest>): Promise<WorkspaceRequest> {
    const request = await this.getRequest(id)
    if (!request) throw new GatewayError(404, `unknown request "${id}"`)
    const data: Record<string, unknown> = { updated_at: new Date().toISOString() }
    if (patch.status !== undefined) data.status = patch.status
    if (patch.adminNote !== undefined) data.admin_note = patch.adminNote
    if (patch.appUid !== undefined) data.app_uid = patch.appUid
    if (patch.decidedAt !== undefined) data.decided_at = patch.decidedAt
    await $db.records.update(REQUESTS, request.id, data)
    this.rows.delete(String(request.id))
    const row = await this.getRow(REQUESTS, request.id)
    return this.toRequest(row ?? { id: request.id, data: {} })
  }

  private toComplaint(row: Row): Complaint {
    const data = row.data ?? {}
    const fallback = toIso(row.updated ?? row.created, new Date(0).toISOString())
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

  async listComplaints(): Promise<Complaint[]> {
    const rows = await this.listRows(COMPLAINTS)
    return rows.map((row) => this.toComplaint(row)).sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  }

  async getComplaint(id: string): Promise<Complaint | null> {
    const row = await this.getRow(COMPLAINTS, id)
    return row ? this.toComplaint(row) : null
  }

  async createComplaint(input: {
    userId: string
    email: string
    subject: string
    message: string
    category: string
    severity: Complaint['severity']
    appUid: string | null
  }): Promise<Complaint> {
    const now = new Date().toISOString()
    const created = await $db.records.create(COMPLAINTS, {
      user_id: input.userId,
      email: input.email,
      subject: input.subject,
      message: input.message,
      category: input.category,
      severity: input.severity,
      app_uid: input.appUid,
      status: 'open',
      admin_note: '',
      created_at: now,
      updated_at: now,
    })
    const row = await this.getRow(COMPLAINTS, String(created.id))
    return this.toComplaint(row ?? { id: created.id, data: {} })
  }

  async updateComplaint(id: string, patch: Partial<Complaint>): Promise<Complaint> {
    const complaint = await this.getComplaint(id)
    if (!complaint) throw new GatewayError(404, `unknown complaint "${id}"`)
    const data: Record<string, unknown> = { updated_at: new Date().toISOString() }
    if (patch.status !== undefined) data.status = patch.status
    if (patch.adminNote !== undefined) data.admin_note = patch.adminNote
    await $db.records.update(COMPLAINTS, complaint.id, data)
    this.rows.delete(String(complaint.id))
    const row = await this.getRow(COMPLAINTS, complaint.id)
    return this.toComplaint(row ?? { id: complaint.id, data: {} })
  }

  async listUsers(): Promise<UserRecord[]> {
    const result = await this.adminGet<{
      items: Array<{
        id: string | number
        email: string
        role?: string
        metadata?: Record<string, unknown> | null
      }>
    }>('/admin/users?per_page=200')
    return (result.items ?? []).map((user) => ({
      id: String(user.id),
      email: user.email,
      role: user.role ?? 'user',
      metadata: user.metadata ?? null,
      createdAt: null,
    }))
  }

  async createUser(input: {
    email: string
    password: string
    role: string
    metadata: Record<string, unknown>
  }): Promise<UserRecord> {
    const created = await $db.users.create(input.email, input.password, input.role)
    return {
      id: String(created.id),
      email: created.email ?? input.email,
      role: created.role ?? input.role,
      metadata: (created.metadata as Record<string, unknown>) ?? input.metadata,
      createdAt: null,
    }
  }

  async loginUser(email: string, password: string): Promise<{ user: UserRecord; token: string }> {
    const response = await this.fetchImpl(`${this.deps.baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password }),
    })
    const body = await response.text()
    if (!response.ok) {
      throw new GatewayError(
        response.status === 401 || response.status === 400 ? 401 : response.status,
        'email or password is incorrect',
      )
    }
    const payload = JSON.parse(body) as {
      token: string
      user: {
        id: string | number
        email: string
        role?: string
        metadata?: Record<string, unknown> | null
      }
    }
    return {
      token: payload.token,
      user: {
        id: String(payload.user.id),
        email: payload.user.email,
        role: payload.user.role ?? 'user',
        metadata: payload.user.metadata ?? null,
        createdAt: null,
      },
    }
  }

  async storeJson(bytes: Uint8Array, filename: string): Promise<string> {
    const stored = await $files.save(filename, toBase64(bytes), 'application/json')
    return stored.filename
  }

  async readJson(schema: SchemaRecord): Promise<string> {
    if (!schema.jsonFile) throw new GatewayError(500, `schema ${schema.id} has no stored document`)
    const base64 = await $files.read(schema.jsonFile)
    return decoder.decode(fromBase64(base64))
  }
}
