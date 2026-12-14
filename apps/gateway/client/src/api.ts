export interface AppSummary {
  uid: string
  name: string
  description: string
  manifestId: string | null
  version: string | null
  verified: boolean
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

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message)
  }
}

export function createApi(token: string) {
  const call = async <T>(path: string, init: RequestInit = {}): Promise<T> => {
    const headers: Record<string, string> = { ...(init.headers as Record<string, string>) }
    if (token) headers.authorization = `Bearer ${token}`
    if (init.body && !(init.body instanceof FormData)) headers['content-type'] = 'application/json'
    const response = await fetch(path, { ...init, headers })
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
    listApps: () => call<{ count: number; apps: AppSummary[] }>('/api/apps'),
    getApp: (uid: string) => call<AppDetail>(`/api/apps/${encodeURIComponent(uid)}`),
    createApp: (body: { uid: string; name: string; description?: string }) =>
      call<AppSummary>('/api/apps', { method: 'POST', body: JSON.stringify(body) }),
    deleteApp: (uid: string) => call(`/api/apps/${encodeURIComponent(uid)}`, { method: 'DELETE' }),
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
  }
}

export type Api = ReturnType<typeof createApi>
