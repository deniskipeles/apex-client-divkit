/** One webhook endpoint registered on an app. */
export interface WebhookEndpoint {
  id: string
  url: string
  events: string[]
  secret: string
  active: boolean
  createdAt: string
}

/** One delivery attempt set, kept in a bounded per-app log. */
export interface WebhookDelivery {
  id: string
  event: string
  url: string
  ok: boolean
  status: number | null
  error: string | null
  attempts: number
  at: string
}

export interface AppRecord {
  id: string
  uid: string
  name: string
  description: string
  /** Version currently published to devices (`null` until a schema is verified). */
  version: string | null
  /** Record id of the published `json_schemas` row. */
  schemaId: string | null
  verified: boolean
  /** `manifest.id` of the uploaded bundle, which is what the handset stores it as. */
  manifestId: string | null
  /** Per-app APXW key override (64 hex / passphrase); falls back to `APEX_WORKSPACE_KEY`. */
  workspaceKey: string | null
  webhooks: WebhookEndpoint[]
  webhookLog: WebhookDelivery[]
  publishedAt: string | null
  createdAt: string
  updatedAt: string
}

export interface SchemaRecord {
  id: string
  appId: string
  name: string
  version: string
  /** ApexKit storage filename (`<uuid>.json`) holding the uploaded plaintext document. */
  jsonFile: string
  sha256: string
  size: number
  verified: boolean
  verifiedAt: string | null
  notes: string
  uploadedAt: string
}

export interface AppRepository {
  ensure(): Promise<void>
  listApps(): Promise<AppRecord[]>
  getApp(uid: string): Promise<AppRecord | null>
  createApp(input: {
    uid: string
    name: string
    description: string
    manifestId?: string | null
    workspaceKey?: string | null
  }): Promise<AppRecord>
  updateApp(uid: string, patch: Partial<AppRecord>): Promise<AppRecord>
  deleteApp(uid: string): Promise<void>

  listSchemas(appId: string): Promise<SchemaRecord[]>
  getSchema(id: string): Promise<SchemaRecord | null>
  createSchema(input: {
    appId: string
    name: string
    version: string
    jsonFile: string
    sha256: string
    size: number
    notes?: string
    uploadedAt?: string
  }): Promise<SchemaRecord>
  updateSchema(id: string, patch: Partial<SchemaRecord>): Promise<SchemaRecord>
  deleteSchema(id: string): Promise<void>

  /** Uploads a document to ApexKit storage and returns its stored filename. */
  storeJson(bytes: Buffer, filename: string): Promise<string>
  /** Reads a stored document back as UTF-8 text. */
  readJson(schema: SchemaRecord): Promise<string>
}
