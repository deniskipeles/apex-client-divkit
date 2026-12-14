import { describe, expect, it, vi } from 'vitest'
import { ApexKitClient, ApexKitError, COLLECTIONS } from '../server/utils/apexkit'

const token = 'header.' + Buffer.from(JSON.stringify({ exp: 4102444800 })).toString('base64url') + '.sig'

interface Call {
  method: string
  path: string
  body: string
}

/** A route-aware stub so the client's real request building is what gets exercised. */
function stubFetch(routes: (call: Call) => Response | undefined) {
  const calls: Call[] = []
  const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input))
    const call: Call = {
      method: init?.method ?? 'GET',
      path: url.pathname + url.search,
      body: typeof init?.body === 'string' ? init.body : '',
    }
    calls.push(call)
    const response = routes(call)
    if (!response) throw new Error(`unrouted ${call.method} ${call.path}`)
    return response
  }) as unknown as typeof fetch
  return { fetchImpl, calls }
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

describe('ApexKitClient', () => {
  it('logs in once and reuses the token', async () => {
    const { fetchImpl, calls } = stubFetch((call) => {
      if (call.path === '/api/v1/auth/login') return json({ token })
      if (call.path === '/api/v1/collections') return json([])
      return undefined
    })
    const client = new ApexKitClient({ baseUrl: 'http://apex', email: 'a@b.c', password: 'p', fetchImpl })
    await client.ensureCollections()
    await client.ensureCollections()

    expect(calls.filter((call) => call.path === '/api/v1/auth/login')).toHaveLength(1)
    expect(calls.some((call) => call.body.includes('"email":"a@b.c"'))).toBe(true)
  })

  it('creates only the collections that are missing', async () => {
    const created: string[] = []
    const apps = COLLECTIONS.find((collection) => collection.name === 'apps')!
    const { fetchImpl } = stubFetch((call) => {
      if (call.path === '/api/v1/auth/login') return json({ token })
      if (call.path === '/api/v1/collections' && call.method === 'GET') {
        return json([{ id: 1, name: 'apps', schema: apps.schema }])
      }
      if (call.path === '/api/v1/collections' && call.method === 'POST') {
        created.push(JSON.parse(call.body).name)
        return json({ id: 2 })
      }
      return undefined
    })
    const client = new ApexKitClient({ baseUrl: 'http://apex', token, fetchImpl })
    await client.ensureCollections()
    expect(created).toEqual(['json_schemas', 'workspace_requests', 'complaints'])
    expect(COLLECTIONS.map((collection) => collection.name)).toEqual([
      'apps',
      'json_schemas',
      'workspace_requests',
      'complaints',
    ])
  })

  it('adds fields a stored collection schema predates, keeping the existing ones', async () => {
    const apps = COLLECTIONS.find((collection) => collection.name === 'apps')!
    const { fields } = apps.schema
    const [kept, ...rest] = Object.keys(fields)
    const patched: Array<Record<string, any>> = []
    const { fetchImpl } = stubFetch((call) => {
      if (call.path === '/api/v1/collections' && call.method === 'GET') {
        return json([
          { id: 1, name: 'apps', schema: { fields: { [kept]: { ...fields[kept], uid: 'kept-uid' } } } },
          { id: 2, name: 'json_schemas', schema: { fields: COLLECTIONS[1].schema.fields } },
          { id: 3, name: 'workspace_requests', schema: { fields: COLLECTIONS[2].schema.fields } },
          { id: 4, name: 'complaints', schema: { fields: COLLECTIONS[3].schema.fields } },
        ])
      }
      if (call.path === '/api/v1/collections/apps' && call.method === 'PATCH') {
        patched.push(JSON.parse(call.body))
        return json({ id: 1 })
      }
      return undefined
    })
    const client = new ApexKitClient({ baseUrl: 'http://apex', token, fetchImpl })
    await client.ensureCollections()

    expect(patched).toHaveLength(1)
    const merged = patched[0].schema.fields
    expect(merged[kept].uid).toBe('kept-uid')
    for (const name of rest) expect(merged[name]).toMatchObject({ type: fields[name].type })
  })

  it('walks every page instead of truncating at the default page size', async () => {
    const { fetchImpl, calls } = stubFetch((call) => {
      if (call.path.startsWith('/api/v1/collections/apps/records')) {
        const page = Number(new URL(`http://x${call.path}`).searchParams.get('page'))
        const items = page === 1 ? Array.from({ length: 200 }, (_, index) => ({ id: String(index), data: {} })) : [{ id: '200', data: {} }]
        return json({ items, total: 201 })
      }
      return undefined
    })
    const client = new ApexKitClient({ baseUrl: 'http://apex', token, fetchImpl })
    const records = await client.listAllRecords('apps')
    expect(records).toHaveLength(201)
    expect(calls.map((call) => call.path)).toEqual([
      '/api/v1/collections/apps/records?page=1&per_page=200',
      '/api/v1/collections/apps/records?page=2&per_page=200',
    ])
  })

  it('surfaces ApexKit failures with their status and body', async () => {
    const { fetchImpl } = stubFetch((call) => {
      if (call.path === '/api/v1/collections/apps/records' && call.method === 'POST') {
        return json({ statusMessage: 'duplicate uid' }, 409)
      }
      return undefined
    })
    const client = new ApexKitClient({ baseUrl: 'http://apex', token, fetchImpl })
    const failure = await client.createRecord('apps', { uid: 'x' }).catch((error) => error)
    expect(failure).toBeInstanceOf(ApexKitError)
    expect(failure).toMatchObject({ status: 409, body: { statusMessage: 'duplicate uid' } })
  })

  it('uploads as multipart and downloads bytes', async () => {
    const { fetchImpl, calls } = stubFetch((call) => {
      if (call.path === '/api/v1/storage/upload') return json({ id: 1, filename: 'doc.json', url: '/f' })
      if (call.path === '/api/v1/storage/file/doc.json') return new Response(Buffer.from('{"ok":true}'))
      return undefined
    })
    const client = new ApexKitClient({ baseUrl: 'http://apex', token, fetchImpl })
    const uploaded = await client.uploadFile('doc.json', new TextEncoder().encode('{"ok":true}'))
    expect(uploaded.filename).toBe('doc.json')
    expect(new TextDecoder().decode(await client.downloadFile('doc.json'))).toBe('{"ok":true}')
    expect(calls[0].method).toBe('POST')
  })
})
