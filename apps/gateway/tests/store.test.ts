import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { EdgeRepository } from '../edge/src/store'

interface Row {
  id: number
  data: Record<string, unknown>
  created: string
  updated: string
}

/** The `$db` surface the repository uses, with ApexKit's page/per_page semantics. */
function fakeDb() {
  const tables = new Map<string, Row[]>()
  let sequence = 0
  const table = (name: string) => {
    if (!tables.has(name)) tables.set(name, [])
    return tables.get(name)!
  }
  const matches = (row: Row, filter: Record<string, unknown>) =>
    Object.entries(filter).every(([key, value]) => row.data[key] === value)

  return {
    tables,
    records: {
      async list(collection: string, options: { page?: number; per_page?: number; filter?: Record<string, unknown> } = {}) {
        const filter = options.filter ?? {}
        const rows = table(collection).filter((row) => matches(row, filter))
        const perPage = options.per_page ?? 30
        const page = options.page ?? 1
        return { items: rows.slice((page - 1) * perPage, page * perPage), total: rows.length }
      },
      async get(collection: string, id: string | number) {
        return table(collection).find((row) => row.id === Number(id)) ?? null
      },
      async create(collection: string, data: Record<string, unknown>) {
        const id = ++sequence
        const now = '2026-12-18 09:00:00'
        table(collection).push({ id, data: { ...data }, created: now, updated: now })
        return { id }
      },
      async update(collection: string, id: string | number, data: Record<string, unknown>) {
        const row = table(collection).find((entry) => entry.id === Number(id))
        if (!row) throw new Error('missing record')
        row.data = { ...row.data, ...data }
        row.updated = '2026-12-18T09:30:00.000Z'
        return row
      },
      async delete(collection: string, id: string | number) {
        const rows = table(collection)
        const index = rows.findIndex((row) => row.id === Number(id))
        if (index >= 0) rows.splice(index, 1)
        return index >= 0
      },
    },
    users: {
      async create(email: string, _password: string, role?: string) {
        return { id: ++sequence, email, role: role ?? 'user', metadata: {} }
      },
      async get(email: string) {
        return { id: 1, email, role: 'user', metadata: {} }
      },
    },
  }
}

function fakeFiles() {
  const stored = new Map<string, string>()
  return {
    stored,
    async save(name: string, base64: string) {
      const filename = `file-${stored.size + 1}-${name}`
      stored.set(filename, base64)
      return { id: stored.size, filename, url: `/api/v1/files/${filename}` }
    },
    async read(filename: string) {
      const value = stored.get(filename)
      if (value === undefined) throw new Error('missing file')
      return value
    },
  }
}

const globals = globalThis as unknown as { $db: unknown; $files: unknown }
let db: ReturnType<typeof fakeDb>
let files: ReturnType<typeof fakeFiles>

beforeEach(() => {
  db = fakeDb()
  files = fakeFiles()
  globals.$db = db
  globals.$files = files
})

afterEach(() => {
  delete globals.$db
  delete globals.$files
})

const repo = (token?: string) =>
  new EdgeRepository({
    baseUrl: 'http://127.0.0.1:8090',
    token,
    fetchImpl: (async (input: string) =>
      new Response(
        String(input).includes('/admin/users')
          ? JSON.stringify({ items: [{ id: 5, email: 'u@apex.local', role: 'user', metadata: {} }] })
          : JSON.stringify({ token: 'jwt-from-apexkit', user: { id: 5, email: 'u@apex.local', role: 'user' } }),
        { status: 200 },
      )) as unknown as typeof fetch,
  })

describe('EdgeRepository over $db', () => {
  it('round-trips an app and normalises SQLite timestamps', async () => {
    const store = repo()
    const created = await store.createApp({ uid: 'owner-pos', name: 'Owner POS', description: 'demo' })
    expect(created).toMatchObject({ uid: 'owner-pos', plan: 'standard', revoked: false, verified: false })
    expect(created.createdAt).toBe('2026-12-18T09:00:00.000Z')

    const updated = await store.updateApp('owner-pos', { version: '1.2.3', webhooks: [] })
    expect(updated.version).toBe('1.2.3')
    expect(updated.updatedAt).toBe('2026-12-18T09:30:00.000Z')

    expect((await store.listApps()).map((app) => app.uid)).toEqual(['owner-pos'])
    await store.deleteApp('owner-pos')
    expect(await store.getApp('owner-pos')).toBeNull()
  })

  it('walks every page instead of truncating at one', async () => {
    const store = repo()
    for (let index = 0; index < 250; index += 1) {
      await $db.records.create('apps', { uid: `app-${String(index).padStart(3, '0')}`, name: 'x' })
    }
    expect(await store.listApps()).toHaveLength(250)
  })

  it('filters schemas by app and keeps the upload order', async () => {
    const store = repo()
    await store.createSchema({
      appId: 'owner-pos',
      name: 'bundle',
      version: '1.0.0',
      jsonFile: 'a.json',
      sha256: 'a'.repeat(64),
      size: 12,
      uploadedAt: '2026-12-01T00:00:00.000Z',
    })
    await store.createSchema({
      appId: 'owner-pos',
      name: 'bundle',
      version: '1.1.0',
      jsonFile: 'b.json',
      sha256: 'b'.repeat(64),
      size: 13,
      uploadedAt: '2026-12-02T00:00:00.000Z',
    })
    await store.createSchema({
      appId: 'motorbike',
      name: 'other',
      version: '1.0.0',
      jsonFile: 'c.json',
      sha256: 'c'.repeat(64),
      size: 14,
    })

    const schemas = await store.listSchemas('owner-pos')
    expect(schemas.map((schema) => schema.version)).toEqual(['1.1.0', '1.0.0'])
  })

  it('stores documents in $files and reads them back as text', async () => {
    const store = repo()
    const bytes = new TextEncoder().encode('{"manifest":{"id":"x"}}')
    const filename = await store.storeJson(bytes, 'bundle.json')
    expect(filename).toMatch(/bundle\.json$/)
    const schema = await store.createSchema({
      appId: 'x',
      name: 'bundle',
      version: '1.0.0',
      jsonFile: filename,
      sha256: 'a'.repeat(64),
      size: bytes.length,
    })
    expect(await store.readJson(schema)).toBe('{"manifest":{"id":"x"}}')
  })

  it('forwards the caller token for the account list and login', async () => {
    const store = repo('caller-jwt')
    const users = await store.listUsers()
    expect(users[0]).toMatchObject({ email: 'u@apex.local' })

    const login = await store.loginUser('u@apex.local', 'secret')
    expect(login.token).toBe('jwt-from-apexkit')
    expect(login.user.email).toBe('u@apex.local')
  })

  it('refuses to list accounts without a token', async () => {
    await expect(repo().listUsers()).rejects.toMatchObject({ status: 401 })
  })
})
