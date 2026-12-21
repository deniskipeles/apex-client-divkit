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

/** Derived, never stored: what the catalogue and the device see right now. */
export type AppStatus = 'draft' | 'active' | 'expired' | 'revoked'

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
  /** ApexKit user id of the account the workspace is licensed to. */
  ownerId: string | null
  ownerEmail: string | null
  /** ISO instant after which the workspace stops being served (`null` = no expiry). */
  expiresAt: string | null
  /** Admin kill switch, independent of the expiry date. */
  revoked: boolean
  plan: string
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

export type RequestStatus = 'pending' | 'approved' | 'rejected'

/** A user asking for a workspace to be provisioned for them. */
export interface WorkspaceRequest {
  id: string
  userId: string
  email: string
  name: string
  slug: string
  description: string
  platform: string
  status: RequestStatus
  adminNote: string
  /** App uid created when the request was approved. */
  appUid: string | null
  createdAt: string
  updatedAt: string
  decidedAt: string | null
}

export type ComplaintStatus = 'open' | 'in_progress' | 'resolved' | 'closed'

/** A support ticket raised from the dashboard. */
export interface Complaint {
  id: string
  userId: string
  email: string
  subject: string
  message: string
  category: string
  severity: 'low' | 'normal' | 'high'
  appUid: string | null
  status: ComplaintStatus
  adminNote: string
  createdAt: string
  updatedAt: string
}

/** An ApexKit account, as the gateway sees it. */
export interface UserRecord {
  id: string
  email: string
  role: string
  metadata: Record<string, unknown> | null
  createdAt: string | null
}

/**
 * Everything the service layer needs from storage. `EdgeRepository` (store.ts) implements it
 * over `$db` + `$files`; the tests implement it in memory.
 */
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
    ownerId?: string | null
    ownerEmail?: string | null
    expiresAt?: string | null
    plan?: string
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

  listRequests(): Promise<WorkspaceRequest[]>
  getRequest(id: string): Promise<WorkspaceRequest | null>
  createRequest(input: {
    userId: string
    email: string
    name: string
    slug: string
    description: string
    platform: string
  }): Promise<WorkspaceRequest>
  updateRequest(id: string, patch: Partial<WorkspaceRequest>): Promise<WorkspaceRequest>

  listComplaints(): Promise<Complaint[]>
  getComplaint(id: string): Promise<Complaint | null>
  createComplaint(input: {
    userId: string
    email: string
    subject: string
    message: string
    category: string
    severity: Complaint['severity']
    appUid: string | null
  }): Promise<Complaint>
  updateComplaint(id: string, patch: Partial<Complaint>): Promise<Complaint>

  listUsers(): Promise<UserRecord[]>
  createUser(input: {
    email: string
    password: string
    role: string
    metadata: Record<string, unknown>
  }): Promise<UserRecord>
  /** ApexKit verifies the password and mints the token that becomes the session. */
  loginUser(email: string, password: string): Promise<{ user: UserRecord; token: string }>

  /** Uploads a document to ApexKit storage and returns its stored filename. */
  storeJson(bytes: Uint8Array, filename: string): Promise<string>
  /** Reads a stored document back as UTF-8 text. */
  readJson(schema: SchemaRecord): Promise<string>
}
