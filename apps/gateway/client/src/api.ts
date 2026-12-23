export type Role = 'admin' | 'developer' | 'client'
export type AppStatus = 'draft' | 'active' | 'expired' | 'revoked'
export type RequestStatus = 'pending' | 'approved' | 'rejected'
export type ComplaintStatus = 'open' | 'in_progress' | 'resolved' | 'closed'

function toBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunk = 0x8000
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk))
  }
  return btoa(binary)
}

export interface SessionUser {
  id: string
  email: string
  name?: string
  role: Role
}

/** What a workspace owner may still spend: licence-days and how many workspaces. */
export interface DeveloperQuota {
  id: string
  email: string
  userId: string
  credits: number
  maxWorkspaces: number
  maxLicenceDays: number
  active: boolean
  usedWorkspaces: number
}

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

/** What the gateway re-scans a stored version for, and the controls it will stamp on it. */
export interface SchemaStructure {
  schema: SchemaRecord
  structure: WorkspaceStructure
  published: boolean
  access: Record<string, unknown> | null
  served: { index: string; bin: string | null }
  status: AppStatus
}

export interface SchemaRecord {
  id: string
  appId: string
  name: string
  version: string
  jsonFile: string
  sha256: string
  size: number
  verified: boolean
  verifiedAt: string | null
  notes: string
  uploadedAt: string
}

/** The gateway's scan of the uploaded tree, echoed by the upload route. */
export interface WorkspaceStructure {
  source: 'zip' | 'json'
  root: string | null
  files: string[]
  manifestId: string | null
  title: string | null
  version: string | null
  hub: string | null
  cards: string[]
  collections: string[]
  icons: string | null
  errors: string[]
  warnings: string[]
  bytes: number
}

export type UploadedSchema = SchemaRecord & { structure?: WorkspaceStructure }

export interface WebhookEndpoint {
  id: string
  url: string
  events: string[]
  secret: string
  active: boolean
  createdAt: string
}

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

export interface AppDetail {
  app: AppSummary
  schemas: SchemaRecord[]
  webhooks: WebhookEndpoint[]
  deliveries: WebhookDelivery[]
}

/**
 * `GET /api/health`, identical in v1 and v2 — the dashboard is served by either, so it reads the
 * fields both functions answer and never a generation-specific one.
 */
export interface Health {
  status: string
  runtime: string
  baseUrl?: string
  collections: string[]
  binKeyConfigured: boolean
  latencyMs: number
  time: string
}

export interface MyWorkspace {
  uid: string
  name: string
  description: string
  manifestId: string | null
  version: string | null
  status: AppStatus
  plan: string
  expiresAt: string | null
  daysLeft: number | null
  verified: boolean
  sha256: string | null
  size: number | null
  publishedAt: string | null
  urls: { index: string; bin: string; share: string }
}

export type ShareFormat = 'bin' | 'json'

/** `GET /api/workspaces/<slug>/share`: the two install links a handset understands. */
export interface ShareDocument {
  slug: string
  manifestId: string
  version: string
  /** Plaintext bundle: the dev import path. */
  url: string
  qr: string
  /** Sealed APXW container: the prod update path. `qr` is null when the gateway has no key. */
  bin?: { url: string; qr: string | null; sealed: boolean }
}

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
  appUid: string | null
  createdAt: string
  updatedAt: string
  decidedAt: string | null
}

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

/** An ApexKit account as `GET /api/admin/users` reports it. */
export interface UserRecord {
  id: string
  email: string
  role: string
  name: string | null
}

export interface Overview {
  workspaces: number
  activeWorkspaces: number
  pendingRequests: number
  openComplaints: number
  role: Role
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message)
  }
}

/**
 * The ApexKit edge function that serves this dashboard.
 *
 * There is no Node server behind the SPA any more: every call goes to the `gateway` script at
 * `<apexkit>/api/v1/run/gateway`. `VITE_APEX_EDGE_URL` overrides the base at build time; the
 * default keeps working when the SPA is served from the same origin as ApexKit.
 */
const EDGE_BASE = ((import.meta.env?.VITE_APEX_EDGE_URL as string | undefined) ?? '/api/v1/run/gateway').replace(
  /\/+$/,
  '',
)

const TOKEN_KEY = 'apex.gateway.token'

/** ApexKit's token is the session: the dashboard keeps it and sends it as a bearer. */
export const session = {
  token: (): string => localStorage.getItem(TOKEN_KEY) ?? '',
  set(token: string | null | undefined): void {
    if (token) localStorage.setItem(TOKEN_KEY, token)
    else localStorage.removeItem(TOKEN_KEY)
  },
}

/** Absolute URL for an edge route, for links and downloads outside the typed client. */
export function apiUrl(path: string): string {
  return `${EDGE_BASE}${path.startsWith('/') ? path : `/${path}`}`
}

export function createApi(initialToken = '') {
  // Read the token per request: `login` stores it after this object exists, and a token captured
  // at construction made every call after signing in anonymous.
  const bearer = () => session.token() || initialToken

  const call = async <T>(path: string, init: RequestInit = {}): Promise<T> => {
    const headers: Record<string, string> = { ...(init.headers as Record<string, string>) }
    const token = bearer()
    if (token) headers.authorization = `Bearer ${token}`
    if (init.body && !(init.body instanceof FormData)) headers['content-type'] = 'application/json'
    const response = await fetch(apiUrl(path), { ...init, headers })
    const text = await response.text()
    if (!response.ok) {
      let message = `${response.status} ${response.statusText}`
      try {
        const body = JSON.parse(text)
        message = body.statusMessage ?? body.message ?? message
      } catch {
        if (text) message = text
      }
      throw new ApiError(message, response.status)
    }
    if (!text) return undefined as T
    return JSON.parse(text) as T
  }

  return {
    health: () => call<Health>('/api/health'),

    // --- session -----------------------------------------------------------------------------
    //
    // Credentials, registration and the token belong to ApexKit: the SPA is served by ApexKit, so
    // its auth API is same-origin and there is nothing for the gateway to proxy.
    me: () => call<{ user: SessionUser | null; developer: DeveloperQuota | null }>('/api/me'),
    login: async (email: string, password: string) => {
      const response = await fetch('/api/v1/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: email.trim(), password }),
      })
      const text = await response.text()
      if (!response.ok) {
        let message = `${response.status} ${response.statusText}`
        try {
          const body = JSON.parse(text)
          message = body.message ?? body.statusMessage ?? message
        } catch {
          if (text) message = text
        }
        throw new ApiError(message, response.status)
      }
      const result = JSON.parse(text) as { token: string }
      session.set(result.token)
      const session_ = await call<{ user: SessionUser | null; developer: DeveloperQuota | null }>('/api/me')
      return { ...session_, token: result.token }
    },
    logout: async () => {
      session.set(null)
      return { ok: true }
    },

    // --- the signed-in user ------------------------------------------------------------------
    overview: () => call<{ user: SessionUser; summary: Overview }>('/api/me/overview'),
    myWorkspaces: () => call<{ count: number; workspaces: MyWorkspace[] }>('/api/me/workspaces'),
    myRequests: () => call<{ count: number; requests: WorkspaceRequest[] }>('/api/me/requests'),
    createRequest: (body: { name: string; slug: string; description: string; platform: string }) =>
      call<{ request: WorkspaceRequest }>('/api/me/requests', { method: 'POST', body: JSON.stringify(body) }),
    myComplaints: () => call<{ count: number; complaints: Complaint[] }>('/api/me/complaints'),
    createComplaint: (body: {
      subject: string
      message: string
      category: string
      severity: string
      appUid?: string
    }) => call<{ complaint: Complaint }>('/api/me/complaints', { method: 'POST', body: JSON.stringify(body) }),

    // --- admin -------------------------------------------------------------------------------
    listApps: () => call<{ count: number; apps: AppSummary[] }>('/api/apps'),
    getApp: (uid: string) => call<AppDetail>(`/api/apps/${encodeURIComponent(uid)}`),
    createApp: (body: {
      uid: string
      name: string
      description?: string
      manifestId?: string
      workspaceKey?: string
      days?: number
      expiresAt?: string
      ownerId?: string | null
      ownerEmail?: string | null
    }) => call<AppSummary>('/api/apps', { method: 'POST', body: JSON.stringify(body) }),
    updateApp: (
      uid: string,
      body: { name?: string; description?: string; manifestId?: string | null; workspaceKey?: string },
    ) => call<AppSummary>(`/api/apps/${encodeURIComponent(uid)}`, { method: 'PATCH', body: JSON.stringify(body) }),
    deleteApp: (uid: string) => call<{ deleted: boolean }>(`/api/apps/${encodeURIComponent(uid)}`, { method: 'DELETE' }),
    setLicense: (
      uid: string,
      body: {
        ownerId?: string | null
        ownerEmail?: string | null
        expiresAt?: string | null
        /** Licence-days to grant; the gateway charges the difference against the budget. */
        days?: number
        revoked?: boolean
        plan?: string
      },
    ) =>
      call<{ app: AppSummary }>(`/api/apps/${encodeURIComponent(uid)}/license`, {
        method: 'PATCH',
        body: JSON.stringify(body),
      }),
    upload: async (uid: string, file: File, version: string, notes: string, name = '') => {
      // The archive travels base64: ApexKit decodes a request body as UTF-8 and re-encodes it,
      // which rewrites every non-UTF-8 byte of a zip.
      const bundleBase64 = toBase64(new Uint8Array(await file.arrayBuffer()))
      return call<UploadedSchema>(`/api/apps/${encodeURIComponent(uid)}/schemas`, {
        method: 'POST',
        body: JSON.stringify({ bundleBase64, version, notes, name }),
      })
    },
    /** The stored bundle, as text — the inspector parses it, so no JSON round-trip here. */
    downloadSchemaText: async (uid: string, id: string): Promise<string> => {
      const response = await fetch(
        apiUrl(`/api/apps/${encodeURIComponent(uid)}/schemas/${encodeURIComponent(id)}/download`),
        { headers: bearer() ? { authorization: `Bearer ${bearer()}` } : {} },
      )
      if (!response.ok) throw new ApiError(`download failed (${response.status})`, response.status)
      return response.text()
    },
    /** Re-scans a stored version: the tree the gateway serves and the licence it attaches. */
    schemaStructure: (uid: string, id: string) =>
      call<SchemaStructure>(
        `/api/apps/${encodeURIComponent(uid)}/schemas/${encodeURIComponent(id)}/structure`,
      ),
    verify: (uid: string, id: string) =>
      call(`/api/apps/${encodeURIComponent(uid)}/schemas/${encodeURIComponent(id)}/verify`, { method: 'POST' }),
    reject: (uid: string, id: string, reason: string) =>
      call(`/api/apps/${encodeURIComponent(uid)}/schemas/${encodeURIComponent(id)}/reject`, {
        method: 'POST',
        body: JSON.stringify({ reason }),
      }),
    deleteSchema: (uid: string, id: string) =>
      call(`/api/apps/${encodeURIComponent(uid)}/schemas/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    addWebhook: (uid: string, body: { url: string; events: string[] }) =>
      call<WebhookEndpoint>(`/api/apps/${encodeURIComponent(uid)}/webhooks`, {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    removeWebhook: (uid: string, id: string) =>
      call(`/api/apps/${encodeURIComponent(uid)}/webhooks/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    testWebhook: (uid: string, id: string) =>
      call<{ deliveries: WebhookDelivery[] }>(
        `/api/apps/${encodeURIComponent(uid)}/webhooks/${encodeURIComponent(id)}/test`,
        { method: 'POST' },
      ),

    adminUsers: (search = '') =>
      call<{ count: number; users: UserRecord[] }>(
        `/api/admin/users${search ? `?search=${encodeURIComponent(search)}` : ''}`,
      ),
    developers: () => call<{ count: number; developers: DeveloperQuota[] }>('/api/admin/developers'),
    createDeveloper: (body: {
      email: string
      credits: number
      maxWorkspaces: number
      maxLicenceDays: number
    }) =>
      call<DeveloperQuota>('/api/admin/developers', { method: 'POST', body: JSON.stringify(body) }),
    updateDeveloper: (id: string, body: Partial<{ credits: number; maxWorkspaces: number; maxLicenceDays: number; active: boolean }>) =>
      call<DeveloperQuota>(`/api/admin/developers/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
    deactivateDeveloper: (id: string) =>
      call<{ deactivated: boolean }>(`/api/admin/developers/${id}`, { method: 'DELETE' }),
    adminRequests: () => call<{ count: number; requests: WorkspaceRequest[] }>('/api/admin/requests'),
    decideRequest: (id: string, body: { status: 'approved' | 'rejected'; note?: string; expiresAt?: string }) =>
      call<{ request: WorkspaceRequest; app: AppSummary | null }>(
        `/api/admin/requests/${encodeURIComponent(id)}/decide`,
        { method: 'POST', body: JSON.stringify(body) },
      ),
    adminComplaints: () => call<{ count: number; complaints: Complaint[] }>('/api/admin/complaints'),
    updateComplaint: (id: string, body: { status?: string; note?: string }) =>
      call<{ complaint: Complaint }>(`/api/admin/complaints/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: JSON.stringify(body),
      }),
  }
}

export type Api = ReturnType<typeof createApi>

export function when(value: string | null | undefined): string {
  if (!value) return 'never'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
}

export function day(value: string | null | undefined): string {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleDateString(undefined, { dateStyle: 'medium' })
}

export function bytes(value: number | null | undefined): string {
  if (!value) return '—'
  if (value < 1024) return `${value} B`
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`
  return `${(value / (1024 * 1024)).toFixed(2)} MB`
}
