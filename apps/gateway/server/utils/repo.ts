import { ApexKitClient, type ApexKitRecord } from './apexkit'
import type {
  AppRecord,
  AppRepository,
  Complaint,
  ComplaintStatus,
  RequestStatus,
  SchemaRecord,
  UserRecord,
  WebhookDelivery,
  WebhookEndpoint,
  WorkspaceRequest,
} from './types'

const APPS = 'apps'
const SCHEMAS = 'json_schemas'
const REQUESTS = 'workspace_requests'
const COMPLAINTS = 'complaints'

interface AppData {
  uid?: string
  name?: string
  description?: string
  version?: string | null
  schema_id?: string | null
  verified?: boolean
  manifest_id?: string | null
  workspace_key?: string | null
  webhooks?: WebhookEndpoint[] | null
  webhook_log?: WebhookDelivery[] | null
  published_at?: string | null
  owner_id?: string | null
  owner_email?: string | null
  expires_at?: string | null
  revoked?: boolean | null
  plan?: string | null
}

interface RequestData {
  user_id?: string
  email?: string
  name?: string
  slug?: string
  description?: string
  platform?: string
  status?: RequestStatus
  admin_note?: string
  app_uid?: string | null
  created_at?: string
  updated_at?: string
  decided_at?: string | null
}

interface ComplaintData {
  user_id?: string
  email?: string
  subject?: string
  message?: string
  category?: string
  severity?: Complaint['severity']
  app_uid?: string | null
  status?: ComplaintStatus
  admin_note?: string
  created_at?: string
  updated_at?: string
}

interface SchemaData {
  app_id?: string
  name?: string
  version?: string
  json_file?: string
  sha256?: string
  size?: number
  verified?: boolean
  verified_at?: string | null
  notes?: string
  uploaded_at?: string
}

/**
 * The `apps` / `json_schemas` collections, stored in ApexKit.
 *
 * `apps` is the catalogue: one row per workspace, with the published version pointer
 * (`schema_id`) and the webhook configuration. `json_schemas` is the version ledger: one row
 * per uploaded plaintext document, pointing at the ApexKit storage file that holds it.
 */
export class ApexKitRepository implements AppRepository {
  constructor(private readonly client: ApexKitClient) {}

  ensure(): Promise<void> {
    return this.client.ensureCollections()
  }

  async listApps(): Promise<AppRecord[]> {
    const records = await this.client.listAllRecords<AppData>(APPS)
    return records.map(toApp).sort((a, b) => a.uid.localeCompare(b.uid))
  }

  async getApp(uid: string): Promise<AppRecord | null> {
    const apps = await this.listApps()
    return apps.find((app) => app.uid === uid) ?? null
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
    const record = await this.client.createRecord<AppData>(APPS, {
      uid: input.uid,
      name: input.name,
      description: input.description,
      version: null,
      schema_id: null,
      verified: false,
      manifest_id: input.manifestId ?? null,
      workspace_key: input.workspaceKey ?? null,
      webhooks: [],
      webhook_log: [],
      published_at: null,
      owner_id: input.ownerId ?? null,
      owner_email: input.ownerEmail ?? null,
      expires_at: input.expiresAt ?? null,
      revoked: false,
      plan: input.plan ?? 'standard',
    })
    return toApp(record)
  }

  async updateApp(uid: string, patch: Partial<AppRecord>): Promise<AppRecord> {
    const current = (await this.requireRecord(APPS, await this.recordIdFor(uid)))!
    const data: AppData = {
      ...(current.data as AppData),
      uid: patch.uid ?? current.data.uid,
      name: patch.name ?? current.data.name,
      description: patch.description ?? current.data.description,
      version: patch.version !== undefined ? patch.version : (current.data.version ?? null),
      schema_id: patch.schemaId !== undefined ? patch.schemaId : (current.data.schema_id ?? null),
      verified: patch.verified !== undefined ? patch.verified : Boolean(current.data.verified),
      manifest_id: patch.manifestId !== undefined ? patch.manifestId : (current.data.manifest_id ?? null),
      workspace_key: patch.workspaceKey !== undefined ? patch.workspaceKey : (current.data.workspace_key ?? null),
      webhooks: patch.webhooks ?? current.data.webhooks ?? [],
      webhook_log: patch.webhookLog ?? current.data.webhook_log ?? [],
      published_at: patch.publishedAt !== undefined ? patch.publishedAt : (current.data.published_at ?? null),
      owner_id: patch.ownerId !== undefined ? patch.ownerId : (current.data.owner_id ?? null),
      owner_email: patch.ownerEmail !== undefined ? patch.ownerEmail : (current.data.owner_email ?? null),
      expires_at: patch.expiresAt !== undefined ? patch.expiresAt : (current.data.expires_at ?? null),
      revoked: patch.revoked !== undefined ? patch.revoked : Boolean(current.data.revoked),
      plan: patch.plan ?? current.data.plan ?? 'standard',
    }
    const updated = await this.client.updateRecord<AppData>(APPS, current.id, data)
    return toApp(updated)
  }

  async deleteApp(uid: string): Promise<void> {
    const app = await this.getApp(uid)
    if (!app) return
    for (const schema of await this.listSchemas(app.uid)) {
      await this.client.deleteRecord(SCHEMAS, schema.id)
    }
    await this.client.deleteRecord(APPS, app.id)
  }

  async listSchemas(appId: string): Promise<SchemaRecord[]> {
    const records = await this.client.listAllRecords<SchemaData>(SCHEMAS)
    return records
      .map(toSchema)
      .filter((schema) => schema.appId === appId)
      .sort((a, b) => compareVersions(b.version, a.version) || b.uploadedAt.localeCompare(a.uploadedAt))
  }

  async getSchema(id: string): Promise<SchemaRecord | null> {
    const records = await this.client.listAllRecords<SchemaData>(SCHEMAS)
    const match = records.find((record) => String(record.id) === String(id))
    return match ? toSchema(match) : null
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
    const record = await this.client.createRecord<SchemaData>(SCHEMAS, {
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
    return toSchema(record)
  }

  async updateSchema(id: string, patch: Partial<SchemaRecord>): Promise<SchemaRecord> {
    const current = (await this.requireRecord(SCHEMAS, id))!
    const data = current.data as SchemaData
    const updated = await this.client.updateRecord<SchemaData>(SCHEMAS, id, {
      ...data,
      verified: patch.verified !== undefined ? patch.verified : Boolean(data.verified),
      verified_at: patch.verifiedAt !== undefined ? patch.verifiedAt : (data.verified_at ?? null),
      notes: patch.notes ?? data.notes ?? '',
      name: patch.name ?? data.name,
      version: patch.version ?? data.version,
    })
    return toSchema(updated)
  }

  async deleteSchema(id: string): Promise<void> {
    await this.client.deleteRecord(SCHEMAS, id)
  }

  async listRequests(): Promise<WorkspaceRequest[]> {
    const records = await this.client.listAllRecords<RequestData>(REQUESTS)
    return records.map(toRequest).sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  }

  async getRequest(id: string): Promise<WorkspaceRequest | null> {
    const record = await this.requireRecord(REQUESTS, id)
    return record ? toRequest(record) : null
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
    const record = await this.client.createRecord<RequestData>(REQUESTS, {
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
    return toRequest(record)
  }

  async updateRequest(id: string, patch: Partial<WorkspaceRequest>): Promise<WorkspaceRequest> {
    const current = await this.requireRecord(REQUESTS, id)
    if (!current) throw new Error(`request ${id} not found`)
    const data = current.data as RequestData
    const updated = await this.client.updateRecord<RequestData>(REQUESTS, String(current.id), {
      ...data,
      status: patch.status ?? data.status ?? 'pending',
      admin_note: patch.adminNote ?? data.admin_note ?? '',
      app_uid: patch.appUid !== undefined ? patch.appUid : (data.app_uid ?? null),
      decided_at: patch.decidedAt !== undefined ? patch.decidedAt : (data.decided_at ?? null),
      updated_at: new Date().toISOString(),
    })
    return toRequest(updated)
  }

  async listComplaints(): Promise<Complaint[]> {
    const records = await this.client.listAllRecords<ComplaintData>(COMPLAINTS)
    return records.map(toComplaint).sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  }

  async getComplaint(id: string): Promise<Complaint | null> {
    const record = await this.requireRecord(COMPLAINTS, id)
    return record ? toComplaint(record) : null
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
    const record = await this.client.createRecord<ComplaintData>(COMPLAINTS, {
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
    return toComplaint(record)
  }

  async updateComplaint(id: string, patch: Partial<Complaint>): Promise<Complaint> {
    const current = await this.requireRecord(COMPLAINTS, id)
    if (!current) throw new Error(`complaint ${id} not found`)
    const data = current.data as ComplaintData
    const updated = await this.client.updateRecord<ComplaintData>(COMPLAINTS, String(current.id), {
      ...data,
      status: patch.status ?? data.status ?? 'open',
      admin_note: patch.adminNote ?? data.admin_note ?? '',
      updated_at: new Date().toISOString(),
    })
    return toComplaint(updated)
  }

  async listUsers(): Promise<UserRecord[]> {
    const users = await this.client.listUsers()
    return users
      .map((user) => ({
        id: String(user.id),
        email: user.email,
        role: user.role,
        metadata: user.metadata ?? null,
        createdAt:
          typeof (user.metadata as Record<string, unknown> | null)?.createdAt === 'string'
            ? String((user.metadata as Record<string, unknown>).createdAt)
            : null,
      }))
      .sort((a, b) => a.email.localeCompare(b.email))
  }

  async createUser(input: {
    email: string
    password: string
    role: string
    metadata: Record<string, unknown>
  }): Promise<UserRecord> {
    const user = await this.client.registerUser(input)
    return { id: user.id, email: user.email, role: user.role, metadata: user.metadata, createdAt: null }
  }

  async loginUser(email: string, password: string): Promise<UserRecord> {
    const user = await this.client.loginUser(email, password)
    return { id: user.id, email: user.email, role: user.role, metadata: user.metadata, createdAt: null }
  }

  async storeJson(bytes: Uint8Array, filename: string): Promise<string> {
    const uploaded = await this.client.uploadFile(filename, bytes)
    return uploaded.filename
  }

  async readJson(schema: SchemaRecord): Promise<string> {
    return new TextDecoder().decode(await this.client.downloadFile(schema.jsonFile))
  }

  private async recordIdFor(uid: string): Promise<string> {
    const apps = await this.client.listAllRecords<AppData>(APPS)
    const match = apps.find((record) => record.data.uid === uid)
    if (!match) throw new Error(`app ${uid} not found`)
    return String(match.id)
  }

  private async requireRecord(collection: string, id: string): Promise<ApexKitRecord<any> | null> {
    const records = await this.client.listAllRecords<any>(collection)
    return records.find((record) => String(record.id) === String(id)) ?? null
  }
}

function toApp(record: ApexKitRecord<AppData>): AppRecord {
  const data = record.data ?? {}
  return {
    id: String(record.id),
    uid: data.uid ?? '',
    name: data.name ?? data.uid ?? '',
    description: data.description ?? '',
    version: data.version ?? null,
    schemaId: data.schema_id ?? null,
    verified: Boolean(data.verified),
    manifestId: data.manifest_id ?? null,
    workspaceKey: data.workspace_key ?? null,
    webhooks: Array.isArray(data.webhooks) ? data.webhooks : [],
    webhookLog: Array.isArray(data.webhook_log) ? data.webhook_log : [],
    ownerId: data.owner_id ?? null,
    ownerEmail: data.owner_email ?? null,
    expiresAt: data.expires_at ?? null,
    revoked: Boolean(data.revoked),
    plan: data.plan ?? 'standard',
    publishedAt: data.published_at ?? null,
    createdAt: record.created ?? '',
    updatedAt: record.updated ?? '',
  }
}

function toRequest(record: ApexKitRecord<RequestData>): WorkspaceRequest {
  const data = record.data ?? {}
  return {
    id: String(record.id),
    userId: data.user_id ?? '',
    email: data.email ?? '',
    name: data.name ?? '',
    slug: data.slug ?? '',
    description: data.description ?? '',
    platform: data.platform ?? '',
    status: data.status ?? 'pending',
    adminNote: data.admin_note ?? '',
    appUid: data.app_uid ?? null,
    createdAt: data.created_at ?? record.created ?? '',
    updatedAt: data.updated_at ?? record.updated ?? '',
    decidedAt: data.decided_at ?? null,
  }
}

function toComplaint(record: ApexKitRecord<ComplaintData>): Complaint {
  const data = record.data ?? {}
  return {
    id: String(record.id),
    userId: data.user_id ?? '',
    email: data.email ?? '',
    subject: data.subject ?? '',
    message: data.message ?? '',
    category: data.category ?? 'general',
    severity: data.severity ?? 'normal',
    appUid: data.app_uid ?? null,
    status: data.status ?? 'open',
    adminNote: data.admin_note ?? '',
    createdAt: data.created_at ?? record.created ?? '',
    updatedAt: data.updated_at ?? record.updated ?? '',
  }
}

function toSchema(record: ApexKitRecord<SchemaData>): SchemaRecord {
  const data = record.data ?? {}
  return {
    id: String(record.id),
    appId: data.app_id ?? '',
    name: data.name ?? '',
    version: data.version ?? '',
    jsonFile: data.json_file ?? '',
    sha256: data.sha256 ?? '',
    size: Number(data.size ?? 0),
    verified: Boolean(data.verified),
    verifiedAt: data.verified_at ?? null,
    notes: data.notes ?? '',
    uploadedAt: data.uploaded_at ?? record.created ?? '',
  }
}

/** Numeric-aware compare so `1.10.0` sorts above `1.9.0`; non-numeric suffixes fall back to text. */
export function compareVersions(a: string, b: string): number {
  const split = (value: string) => value.split(/[.+-]/)
  const left = split(a)
  const right = split(b)
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    const l = left[index] ?? '0'
    const r = right[index] ?? '0'
    const ln = Number(l)
    const rn = Number(r)
    if (Number.isFinite(ln) && Number.isFinite(rn)) {
      if (ln !== rn) return ln - rn
    } else if (l !== r) {
      return l < r ? -1 : 1
    }
  }
  return 0
}
