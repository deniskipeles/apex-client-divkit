import type { AppRecord, AppRepository, SchemaRecord } from '../../server/utils/types'

/**
 * In-memory `apps` + `json_schemas` store with the same semantics as the ApexKit
 * repository. Tests drive the real service layer through it, so verification gating and
 * webhook fan-out are exercised end to end without a network.
 */
export class MemoryRepository implements AppRepository {
  readonly apps = new Map<string, AppRecord>()
  readonly schemas = new Map<string, SchemaRecord>()
  readonly files = new Map<string, string>()
  private sequence = 0

  async ensure(): Promise<void> {}

  async listApps(): Promise<AppRecord[]> {
    return [...this.apps.values()].map(clone).sort((a, b) => a.uid.localeCompare(b.uid))
  }

  async getApp(uid: string): Promise<AppRecord | null> {
    const app = this.apps.get(uid)
    return app ? clone(app) : null
  }

  async createApp(input: {
    uid: string
    name: string
    description: string
    manifestId?: string | null
    workspaceKey?: string | null
  }): Promise<AppRecord> {
    const now = new Date().toISOString()
    const app: AppRecord = {
      id: `app-${++this.sequence}`,
      uid: input.uid,
      name: input.name,
      description: input.description,
      version: null,
      schemaId: null,
      verified: false,
      manifestId: input.manifestId ?? null,
      workspaceKey: input.workspaceKey ?? null,
      webhooks: [],
      webhookLog: [],
      publishedAt: null,
      createdAt: now,
      updatedAt: now,
    }
    this.apps.set(app.uid, app)
    return clone(app)
  }

  async updateApp(uid: string, patch: Partial<AppRecord>): Promise<AppRecord> {
    const app = this.apps.get(uid)
    if (!app) throw new Error(`app ${uid} not found`)
    const next: AppRecord = { ...app, ...defined(patch), updatedAt: new Date().toISOString() }
    this.apps.set(uid, next)
    return clone(next)
  }

  async deleteApp(uid: string): Promise<void> {
    for (const schema of [...this.schemas.values()]) {
      if (schema.appId === uid) this.schemas.delete(schema.id)
    }
    this.apps.delete(uid)
  }

  async listSchemas(appId: string): Promise<SchemaRecord[]> {
    return [...this.schemas.values()]
      .filter((schema) => schema.appId === appId)
      .map(clone)
      .sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt))
  }

  async getSchema(id: string): Promise<SchemaRecord | null> {
    const schema = this.schemas.get(id)
    return schema ? clone(schema) : null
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
    const schema: SchemaRecord = {
      id: `schema-${++this.sequence}`,
      appId: input.appId,
      name: input.name,
      version: input.version,
      jsonFile: input.jsonFile,
      sha256: input.sha256,
      size: input.size,
      verified: false,
      verifiedAt: null,
      notes: input.notes ?? '',
      uploadedAt: input.uploadedAt ?? new Date().toISOString(),
    }
    this.schemas.set(schema.id, schema)
    return clone(schema)
  }

  async updateSchema(id: string, patch: Partial<SchemaRecord>): Promise<SchemaRecord> {
    const schema = this.schemas.get(id)
    if (!schema) throw new Error(`schema ${id} not found`)
    const next: SchemaRecord = { ...schema, ...defined(patch) }
    this.schemas.set(id, next)
    return clone(next)
  }

  async deleteSchema(id: string): Promise<void> {
    this.schemas.delete(id)
  }

  async storeJson(bytes: Buffer, filename: string): Promise<string> {
    const stored = `${filename}.stored`
    this.files.set(stored, bytes.toString('utf8'))
    return stored
  }

  async readJson(schema: SchemaRecord): Promise<string> {
    const text = this.files.get(schema.jsonFile)
    if (text === undefined) throw new Error(`missing file ${schema.jsonFile}`)
    return text
  }
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function defined<T extends object>(patch: T): Partial<T> {
  return Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined)) as Partial<T>
}
