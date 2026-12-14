import { decodeBase64UrlText } from './runtime'

/**
 * Minimal ApexKit REST client.
 *
 * The gateway never touches SQLite: every read and write goes through ApexKit's HTTP API, so
 * the BaaS stays the single source of truth and the gateway can run anywhere next to it.
 * `fetchImpl` is injectable so tests exercise the real request/response handling against a
 * stub instead of the network.
 */
export class ApexKitError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly body?: unknown,
  ) {
    super(message)
    this.name = 'ApexKitError'
  }
}

export interface ApexKitRecord<T = Record<string, unknown>> {
  id: string
  data: T
  created: string
  updated: string
}

export interface ApexKitClientOptions {
  baseUrl: string
  email?: string
  password?: string
  token?: string
  fetchImpl?: typeof fetch
  now?: () => number
}

interface RequestInitLite {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE'
  body?: unknown
  raw?: BodyInit
  contentType?: string
  auth?: boolean
  query?: Record<string, string | number | undefined>
}

const APPS_COLLECTION = {
  name: 'apps',
  schema: {
    fields: {
      uid: { type: 'string', required: true, unique: true, sql_indexed: true, auto: false },
      name: { type: 'string', required: true, auto: false },
      description: { type: 'text', required: false, auto: false },
      version: { type: 'string', required: false, auto: false },
      schema_id: { type: 'string', required: false, auto: false },
      verified: { type: 'boolean', required: false, auto: false },
      manifest_id: { type: 'string', required: false, auto: false },
      workspace_key: { type: 'string', required: false, auto: false },
      webhooks: { type: 'json', required: false, auto: false },
      webhook_log: { type: 'json', required: false, auto: false },
      published_at: { type: 'string', required: false, auto: false },
      owner_id: { type: 'string', required: false, sql_indexed: true, auto: false },
      owner_email: { type: 'string', required: false, auto: false },
      expires_at: { type: 'string', required: false, auto: false },
      revoked: { type: 'boolean', required: false, auto: false },
      plan: { type: 'string', required: false, auto: false },
    },
  },
}

const SCHEMAS_COLLECTION = {
  name: 'json_schemas',
  schema: {
    fields: {
      app_id: { type: 'string', required: true, sql_indexed: true, auto: false },
      name: { type: 'string', required: true, auto: false },
      version: { type: 'string', required: true, auto: false },
      json_file: { type: 'string', required: true, auto: false },
      sha256: { type: 'string', required: true, auto: false },
      size: { type: 'number', required: false, auto: false },
      verified: { type: 'boolean', required: false, auto: false },
      verified_at: { type: 'string', required: false, auto: false },
      notes: { type: 'text', required: false, auto: false },
      uploaded_at: { type: 'string', required: false, auto: false },
    },
  },
}

const REQUESTS_COLLECTION = {
  name: 'workspace_requests',
  schema: {
    fields: {
      user_id: { type: 'string', required: true, sql_indexed: true, auto: false },
      email: { type: 'string', required: true, auto: false },
      name: { type: 'string', required: true, auto: false },
      slug: { type: 'string', required: false, auto: false },
      description: { type: 'text', required: false, auto: false },
      platform: { type: 'string', required: false, auto: false },
      status: { type: 'string', required: false, sql_indexed: true, auto: false },
      admin_note: { type: 'text', required: false, auto: false },
      app_uid: { type: 'string', required: false, auto: false },
      created_at: { type: 'string', required: false, auto: false },
      updated_at: { type: 'string', required: false, auto: false },
      decided_at: { type: 'string', required: false, auto: false },
    },
  },
}

const COMPLAINTS_COLLECTION = {
  name: 'complaints',
  schema: {
    fields: {
      user_id: { type: 'string', required: true, sql_indexed: true, auto: false },
      email: { type: 'string', required: true, auto: false },
      subject: { type: 'string', required: true, auto: false },
      message: { type: 'text', required: true, auto: false },
      category: { type: 'string', required: false, auto: false },
      severity: { type: 'string', required: false, auto: false },
      app_uid: { type: 'string', required: false, auto: false },
      status: { type: 'string', required: false, sql_indexed: true, auto: false },
      admin_note: { type: 'text', required: false, auto: false },
      created_at: { type: 'string', required: false, auto: false },
      updated_at: { type: 'string', required: false, auto: false },
    },
  },
}

export const COLLECTIONS = [
  APPS_COLLECTION,
  SCHEMAS_COLLECTION,
  REQUESTS_COLLECTION,
  COMPLAINTS_COLLECTION,
] as const

export class ApexKitClient {
  private cachedToken?: { value: string; expiresAt: number }
  private collectionsReady?: Promise<void>

  constructor(private readonly options: ApexKitClientOptions) {}

  get baseUrl(): string {
    return this.options.baseUrl.replace(/\/+$/, '')
  }

  private get fetchImpl(): typeof fetch {
    // Workers reject a `fetch` call whose receiver is not the global: always invoke through a
    // wrapper, even for an injected implementation.
    const impl = this.options.fetchImpl
    return impl ? (input, init) => impl(input, init) : (input, init) => globalThis.fetch(input, init)
  }

  private get now(): number {
    return (this.options.now ?? Date.now)()
  }

  /** Admin token: the configured one, or a cached login refreshed a minute before expiry. */
  async token(): Promise<string> {
    if (this.options.token) return this.options.token
    if (this.cachedToken && this.cachedToken.expiresAt > this.now) return this.cachedToken.value
    if (!this.options.email || !this.options.password) {
      throw new ApexKitError('APEXKIT_EMAIL/APEXKIT_PASSWORD or APEXKIT_TOKEN is required', 500)
    }
    const response = await this.fetchImpl(`${this.baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: this.options.email, password: this.options.password }),
    })
    const text = await response.text()
    if (!response.ok) {
      throw new ApexKitError(`ApexKit login failed (${response.status})`, response.status, text)
    }
    const payload = JSON.parse(text) as { token: string }
    this.cachedToken = { value: payload.token, expiresAt: expiryOf(payload.token, this.now) }
    return payload.token
  }

  async request<T>(path: string, init: RequestInitLite = {}): Promise<T> {
    const url = new URL(`${this.baseUrl}/api/v1${path}`)
    for (const [key, value] of Object.entries(init.query ?? {})) {
      if (value !== undefined) url.searchParams.set(key, String(value))
    }
    const headers: Record<string, string> = {}
    if (init.auth !== false) headers.authorization = `Bearer ${await this.token()}`
    let body = init.raw
    if (init.body !== undefined) {
      headers['content-type'] = 'application/json'
      body = JSON.stringify(init.body)
    }
    if (init.contentType) headers['content-type'] = init.contentType

    const response = await this.fetchImpl(url, { method: init.method ?? 'GET', headers, body })
    const text = await response.text()
    if (!response.ok) {
      throw new ApexKitError(
        `ApexKit ${init.method ?? 'GET'} ${path} failed (${response.status})`,
        response.status,
        safeJson(text),
      )
    }
    if (!text) return undefined as T
    return (safeJson(text) ?? text) as T
  }

  /** Creates `apps` and `json_schemas` on first use; memoised so a request pays for it once. */
  async ensureCollections(): Promise<void> {
    this.collectionsReady ??= this.createMissingCollections()
    return this.collectionsReady
  }

  private async createMissingCollections(): Promise<void> {
    const existing = await this.request<
      Array<{ id: number | string; name: string; schema?: { fields?: Record<string, unknown> } }>
    >('/collections')
    const byName = new Map((existing ?? []).map((collection) => [collection.name, collection]))
    for (const collection of COLLECTIONS) {
      const current = byName.get(collection.name)
      if (!current) {
        await this.request('/collections', { method: 'POST', body: collection })
        continue
      }
      // Add fields the gateway needs but the stored schema predates; existing definitions
      // (and their generated uids) are kept as they are.
      const currentFields = current.schema?.fields ?? {}
      const missing = Object.entries(collection.schema.fields).filter(([name]) => !(name in currentFields))
      if (missing.length === 0) continue
      await this.request(`/collections/${collection.name}`, {
        method: 'PATCH',
        body: { schema: { ...current.schema, fields: { ...currentFields, ...Object.fromEntries(missing) } } },
      })
    }
  }

  async listRecords<T>(collection: string, query: Record<string, string | number | undefined> = {}) {
    return this.request<{ items: ApexKitRecord<T>[]; total: number }>(
      `/collections/${collection}/records`,
      { query },
    )
  }

  /** Walks every page, so the gateway never silently truncates at ApexKit's default 30. */
  async listAllRecords<T>(collection: string): Promise<ApexKitRecord<T>[]> {
    const perPage = 200
    const items: ApexKitRecord<T>[] = []
    for (let page = 1; ; page += 1) {
      const result = await this.listRecords<T>(collection, { page, per_page: perPage })
      items.push(...(result.items ?? []))
      if (!result.items || result.items.length < perPage) return items
      if (items.length >= (result.total ?? 0)) return items
    }
  }

  async createRecord<T>(collection: string, data: T): Promise<ApexKitRecord<T>> {
    return this.request(`/collections/${collection}/records`, { method: 'POST', body: { data } })
  }

  async updateRecord<T>(collection: string, id: string, data: Partial<T>): Promise<ApexKitRecord<T>> {
    return this.request(`/collections/${collection}/records/${id}`, { method: 'PATCH', body: { data } })
  }

  async deleteRecord(collection: string, id: string): Promise<void> {
    await this.request(`/collections/${collection}/records/${id}`, { method: 'DELETE' })
  }

  async uploadFile(filename: string, bytes: Uint8Array, type = 'application/json') {
    const form = new FormData()
    form.append('file', new Blob([bytes.buffer as ArrayBuffer], { type }), filename)
    const response = await this.fetchImpl(`${this.baseUrl}/api/v1/storage/upload`, {
      method: 'POST',
      headers: { authorization: `Bearer ${await this.token()}` },
      body: form,
    })
    const text = await response.text()
    if (!response.ok) {
      throw new ApexKitError(`ApexKit upload failed (${response.status})`, response.status, text)
    }
    return JSON.parse(text) as { id: number; filename: string; url: string }
  }

  // --- accounts (ApexKit is the user store: hashing, uniqueness, sessions) -------------------

  /** Creates an account through the admin token, so registration does not depend on ApexKit's
   *  public-registration flag (the gateway owns who may sign up). */
  async registerUser(input: {
    email: string
    password: string
    role?: string
    metadata?: Record<string, unknown>
  }): Promise<{ id: string; email: string; role: string; metadata: Record<string, unknown> | null }> {
    const response = await this.request<{
      token: string
      user: { id: number | string; email: string; role: string; metadata?: Record<string, unknown> | null }
    }>('/auth/register', {
      method: 'POST',
      body: {
        email: input.email,
        password: input.password,
        role: input.role ?? 'user',
        metadata: input.metadata ?? {},
      },
    })
    return {
      id: String(response.user.id),
      email: response.user.email,
      role: response.user.role,
      metadata: response.user.metadata ?? null,
    }
  }

  /** Password check against ApexKit; throws `ApexKitError` 401 for bad credentials. */
  async loginUser(
    email: string,
    password: string,
  ): Promise<{ id: string; email: string; role: string; metadata: Record<string, unknown> | null }> {
    const response = await this.request<{
      token: string
      user: { id: number | string; email: string; role: string; metadata?: Record<string, unknown> | null }
    }>('/auth/login', { method: 'POST', body: { email, password }, auth: false })
    return {
      id: String(response.user.id),
      email: response.user.email,
      role: response.user.role,
      metadata: response.user.metadata ?? null,
    }
  }

  async listUsers(): Promise<
    Array<{ id: number | string; email: string; role: string; metadata?: Record<string, unknown> | null }>
  > {
    const perPage = 200
    const items: Array<{
      id: number | string
      email: string
      role: string
      metadata?: Record<string, unknown> | null
    }> = []
    for (let page = 1; ; page += 1) {
      const result = await this.request<{ items: typeof items; total: number }>('/admin/users', {
        query: { page, per_page: perPage },
      })
      items.push(...(result.items ?? []))
      if (!result.items || result.items.length < perPage || items.length >= (result.total ?? 0)) return items
    }
  }

  async downloadFile(filename: string): Promise<Uint8Array> {
    const response = await this.fetchImpl(
      `${this.baseUrl}/api/v1/storage/file/${encodeURIComponent(filename)}`,
      { headers: { authorization: `Bearer ${await this.token()}` } },
    )
    if (!response.ok) {
      throw new ApexKitError(`ApexKit file ${filename} failed (${response.status})`, response.status)
    }
    return new Uint8Array(await response.arrayBuffer())
  }
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

/** JWT `exp` in ms, or 30 minutes from now when the token is opaque. */
function expiryOf(token: string, now: number): number {
  const part = token.split('.')[1]
  if (!part) return now + 30 * 60_000
  try {
    const payload = JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as { exp?: number }
    return payload.exp ? payload.exp * 1000 - 60_000 : now + 30 * 60_000
  } catch {
    return now + 30 * 60_000
  }
}
