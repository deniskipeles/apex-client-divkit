export type Role = 'admin' | 'client'
export type AppStatus = 'draft' | 'active' | 'expired' | 'revoked'
export type RequestStatus = 'pending' | 'approved' | 'rejected'
export type ComplaintStatus = 'open' | 'in_progress' | 'resolved' | 'closed'

export interface SessionUser {
  id: string
  email: string
  name?: string
  role: Role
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

export interface Health {
  status: string
  apexkit: string
  binKeyConfigured: boolean
  latencyMs: number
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

export interface UserRecord {
  id: string
  email: string
  role: string
  metadata: Record<string, unknown> | null
  createdAt: string | null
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

export function createApi(token = '') {
  const call = async <T>(path: string, init: RequestInit = {}): Promise<T> => {
    const headers: Record<string, string> = { ...(init.headers as Record<string, string>) }
    if (token) headers.authorization = `Bearer ${token}`
    if (init.body && !(init.body instanceof FormData)) headers['content-type'] = 'application/json'
    const response = await fetch(path, { ...init, headers, credentials: 'same-origin' })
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
    me: () => call<{ user: SessionUser | null }>('/api/auth/me'),
    login: (email: string, password: string) =>
      call<{ user: SessionUser }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      }),
    register: (body: { email: string; password: string; name: string; company: string }) =>
      call<{ user: SessionUser }>('/api/auth/register', { method: 'POST', body: JSON.stringify(body) }),
    logout: () => call<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),

    // --- the signed-in user ------------------------------------------------------------------
    overview: () => call<{ user: SessionUser; summary: Overview }>('/api/me/overview'),
    myWorkspaces: () => call<{ count: number; workspaces: MyWorkspace[] }>('/api/me/workspaces'),
    myRequests: () => call<{ count: number; requests: WorkspaceRequest[] }>('/api/me/requests'),
    createRequest: (body: { name: string; slug: string; description: string; platform: string }) =>
      call<WorkspaceRequest>('/api/me/requests', { method: 'POST', body: JSON.stringify(body) }),
    myComplaints: () => call<{ count: number; complaints: Complaint[] }>('/api/me/complaints'),
    createComplaint: (body: {
      subject: string
      message: string
      category: string
      severity: string
      appUid?: string
    }) => call<Complaint>('/api/me/complaints', { method: 'POST', body: JSON.stringify(body) }),

    // --- admin -------------------------------------------------------------------------------
    listApps: () => call<{ count: number; apps: AppSummary[] }>('/api/apps'),
    getApp: (uid: string) => call<AppDetail>(`/api/apps/${encodeURIComponent(uid)}`),
    createApp: (body: { uid: string; name: string; description?: string }) =>
      call<{ app: AppSummary }>('/api/apps', { method: 'POST', body: JSON.stringify(body) }),
    deleteApp: (uid: string) => call(`/api/apps/${encodeURIComponent(uid)}`, { method: 'DELETE' }),
    setLicense: (
      uid: string,
      body: {
        ownerId?: string | null
        ownerEmail?: string | null
        expiresAt?: string | null
        revoked?: boolean
        plan?: string
      },
    ) =>
      call<{ app: AppSummary }>(`/api/apps/${encodeURIComponent(uid)}/license`, {
        method: 'PATCH',
        body: JSON.stringify(body),
      }),
    upload: (uid: string, file: File, version: string, notes: string) => {
      const form = new FormData()
      form.append('file', file)
      form.append('version', version)
      if (notes) form.append('notes', notes)
      return call<SchemaRecord>(`/api/apps/${encodeURIComponent(uid)}/schemas`, { method: 'POST', body: form })
    },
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

    adminUsers: () => call<{ count: number; users: UserRecord[] }>('/api/admin/users'),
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
