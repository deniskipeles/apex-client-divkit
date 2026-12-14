import { ApexKitClient, type ApexKitRecord } from './apexkit'
import type { AppRecord, AppRepository, SchemaRecord, WebhookDelivery, WebhookEndpoint } from './types'

const APPS = 'apps'
const SCHEMAS = 'json_schemas'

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
    })
    return toApp(record)
  }

  async updateApp(uid: string, patch: Partial<AppRecord>): Promise<AppRecord> {
    const current = await this.requireRecord(APPS, await this.recordIdFor(uid))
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
    const current = await this.requireRecord(SCHEMAS, id)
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

  async storeJson(bytes: Buffer, filename: string): Promise<string> {
    const uploaded = await this.client.uploadFile(filename, bytes)
    return uploaded.filename
  }

  async readJson(schema: SchemaRecord): Promise<string> {
    return (await this.client.downloadFile(schema.jsonFile)).toString('utf8')
  }

  private async recordIdFor(uid: string): Promise<string> {
    const apps = await this.client.listAllRecords<AppData>(APPS)
    const match = apps.find((record) => record.data.uid === uid)
    if (!match) throw new Error(`app ${uid} not found`)
    return String(match.id)
  }

  private async requireRecord(collection: string, id: string): Promise<ApexKitRecord<any>> {
    const records = await this.client.listAllRecords<any>(collection)
    const match = records.find((record) => String(record.id) === String(id))
    if (!match) throw new Error(`${collection}/${id} not found`)
    return match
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
    publishedAt: data.published_at ?? null,
    createdAt: record.created ?? '',
    updatedAt: record.updated ?? '',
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
