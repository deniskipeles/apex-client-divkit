import type {
  AppRecord,
  AppRepository,
  Complaint,
  SchemaRecord,
  UserRecord,
  WorkspaceRequest,
} from '../../edge/src/types'

/**
 * In-memory `apps` + `json_schemas` store with the same semantics as the ApexKit
 * repository. Tests drive the real service layer through it, so verification gating and
 * webhook fan-out are exercised end to end without a network.
 */
export class MemoryRepository implements AppRepository {
  readonly apps = new Map<string, AppRecord>()
  readonly schemas = new Map<string, SchemaRecord>()
  readonly files = new Map<string, string>()
  readonly requests = new Map<string, WorkspaceRequest>()
  readonly complaints = new Map<string, Complaint>()
  readonly users = new Map<string, UserRecord>()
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
    ownerId?: string | null
    ownerEmail?: string | null
    expiresAt?: string | null
    plan?: string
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
      ownerId: input.ownerId ?? null,
      ownerEmail: input.ownerEmail ?? null,
      expiresAt: input.expiresAt ?? null,
      revoked: false,
      plan: input.plan ?? 'standard',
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

  async listRequests(): Promise<WorkspaceRequest[]> {
    return [...this.requests.values()].map(clone).sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  }

  async getRequest(id: string): Promise<WorkspaceRequest | null> {
    const request = this.requests.get(id)
    return request ? clone(request) : null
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
    const request: WorkspaceRequest = {
      id: `req-${++this.sequence}`,
      userId: input.userId,
      email: input.email,
      name: input.name,
      slug: input.slug,
      description: input.description,
      platform: input.platform,
      status: 'pending',
      adminNote: '',
      appUid: null,
      createdAt: now,
      updatedAt: now,
      decidedAt: null,
    }
    this.requests.set(request.id, request)
    return clone(request)
  }

  async updateRequest(id: string, patch: Partial<WorkspaceRequest>): Promise<WorkspaceRequest> {
    const request = this.requests.get(id)
    if (!request) throw new Error(`request ${id} not found`)
    const next: WorkspaceRequest = {
      ...request,
      ...defined(patch),
      updatedAt: new Date().toISOString(),
    }
    this.requests.set(id, next)
    return clone(next)
  }

  async listComplaints(): Promise<Complaint[]> {
    return [...this.complaints.values()].map(clone).sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  }

  async getComplaint(id: string): Promise<Complaint | null> {
    const complaint = this.complaints.get(id)
    return complaint ? clone(complaint) : null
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
    const complaint: Complaint = {
      id: `cmp-${++this.sequence}`,
      ...input,
      status: 'open',
      adminNote: '',
      createdAt: now,
      updatedAt: now,
    }
    this.complaints.set(complaint.id, complaint)
    return clone(complaint)
  }

  async updateComplaint(id: string, patch: Partial<Complaint>): Promise<Complaint> {
    const complaint = this.complaints.get(id)
    if (!complaint) throw new Error(`complaint ${id} not found`)
    const next: Complaint = { ...complaint, ...defined(patch), updatedAt: new Date().toISOString() }
    this.complaints.set(id, next)
    return clone(next)
  }

  async listUsers(): Promise<UserRecord[]> {
    return [...this.users.values()].map(clone)
  }

  async createUser(input: {
    email: string
    password: string
    role: string
    metadata: Record<string, unknown>
  }): Promise<UserRecord> {
    if ([...this.users.values()].some((user) => user.email === input.email)) {
      throw new Error('User exists')
    }
    const user: UserRecord = {
      id: String(++this.sequence),
      email: input.email,
      role: input.role,
      metadata: input.metadata,
      createdAt: new Date().toISOString(),
    }
    this.users.set(user.id, user)
    return clone(user)
  }

  async loginUser(email: string, password: string): Promise<{ user: UserRecord; token: string }> {
    const user = [...this.users.values()].find((candidate) => candidate.email === email)
    if (!user || password !== 'correct-horse') throw new Error('Bad creds')
    return { user: clone(user), token: `token-${user.id}` }
  }

  async storeJson(bytes: Uint8Array, filename: string): Promise<string> {
    const stored = `${filename}.stored`
    this.files.set(stored, new TextDecoder().decode(bytes))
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
