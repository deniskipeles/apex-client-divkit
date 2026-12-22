#!/usr/bin/env node
/**
 * Publishes `gateway.ts` to ApexKit: collections first, then the script itself.
 *
 *   APEXKIT_URL=http://127.0.0.1:8090 APEXKIT_EMAIL=admin@apexkit.io APEXKIT_PASSWORD=password \
 *     node apps/gateway/v2/deploy.mjs
 *
 * `APEXKIT_TOKEN` skips the login. The script is upserted by name, so re-running deploys the
 * current source without touching the data. There is no build step: ApexKit transpiles the
 * TypeScript on every invocation and resolves the `https://` imports itself.
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const SCRIPT_NAME = process.env.GATEWAY_SCRIPT_NAME ?? 'gateway'
const COLLECTIONS = JSON.parse(readFileSync(join(here, 'collections.json'), 'utf8'))

const baseUrl = (process.env.APEXKIT_URL ?? 'http://127.0.0.1:8090').replace(/\/+$/, '')
const email = process.env.APEXKIT_EMAIL ?? 'admin@apexkit.io'
const password = process.env.APEXKIT_PASSWORD ?? 'password'

async function login() {
  if (process.env.APEXKIT_TOKEN) return process.env.APEXKIT_TOKEN.trim()
  const response = await fetch(`${baseUrl}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  })
  if (!response.ok) throw new Error(`ApexKit login failed (${response.status}); set APEXKIT_TOKEN instead`)
  return (await response.json()).token
}

const token = await login()

async function call(method, path, body) {
  const response = await fetch(`${baseUrl}/api/v1${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  const text = await response.text()
  if (!response.ok) {
    throw new Error(`ApexKit ${method} ${path} failed (${response.status}): ${text.slice(0, 300)}`)
  }
  return text ? JSON.parse(text) : undefined
}

/** Creates a missing collection and adds fields a stored schema predates. */
async function ensureCollections() {
  const existing = (await call('GET', '/collections')) ?? []
  const byName = new Map(existing.map((collection) => [collection.name, collection]))
  for (const collection of COLLECTIONS) {
    const current = byName.get(collection.name)
    if (!current) {
      await call('POST', '/collections', collection)
      console.log(`created collection ${collection.name}`)
      continue
    }
    const fields = current.schema?.fields ?? {}
    const missing = Object.entries(collection.schema.fields).filter(([name]) => !(name in fields))
    if (missing.length === 0) continue
    await call('PATCH', `/collections/${collection.name}`, {
      schema: { ...current.schema, fields: { ...fields, ...Object.fromEntries(missing) } },
    })
    console.log(`added ${missing.map(([name]) => name).join(', ')} to ${collection.name}`)
  }
}

/**
 * Creates the script, or replaces it when the name is taken. The deployment is confirmed by
 * reading the script back, because the upsert answers with a different id when it updated one.
 */
async function upsertScript(code) {
  await call('POST', '/admin/scripts', {
    name: SCRIPT_NAME,
    description: 'Apex Client workspace gateway v2: Hono + node:crypto edge function.',
    code,
    trigger_type: 'manual',
    active: true,
    visibility: 'public',
  })
  const payload = (await call('GET', '/admin/scripts')) ?? {}
  const scripts = payload.local ?? payload.scripts ?? (Array.isArray(payload) ? payload : [])
  const stored = scripts.find((script) => script.name === SCRIPT_NAME)
  if (!stored) throw new Error(`ApexKit did not store the ${SCRIPT_NAME} script`)
  if (stored.code !== code) throw new Error(`ApexKit stored a different body for ${SCRIPT_NAME} (id ${stored.id})`)
  return stored.id
}

/**
 * ApexKit stores one script, so the shared workspace packer is inlined here.
 *
 * `gateway.ts` imports `../shared/workspace-bundle` for `tsc`; the deployed body replaces that
 * import with the module's source and its `export` keywords stripped. The replacement happens in
 * place, after the `https://`/`node:` imports, because the sandbox only resolves imports that
 * lead the file.
 */
function inlineShared(code) {
  const pattern = /^import \{[^}]*\} from '\.\.\/shared\/workspace-bundle'\n/m
  if (!pattern.test(code)) throw new Error('gateway.ts no longer imports ../shared/workspace-bundle')
  const shared = readFileSync(join(here, '..', 'shared', 'workspace-bundle.ts'), 'utf8')
    .replace(/^export /gm, '')
  return code.replace(pattern, () => `// --- inlined shared/workspace-bundle.ts ---\n${shared}\n`)
}

const code = inlineShared(readFileSync(join(here, 'gateway.ts'), 'utf8'))
await ensureCollections()
const id = await upsertScript(code)

console.log(`deployed ${SCRIPT_NAME} v2 (id ${id}, ${code.length} bytes) to ${baseUrl}`)
console.log(`  dashboard API : ${baseUrl}/api/v1/run/${SCRIPT_NAME}`)
console.log(`  handset URL   : ${baseUrl}/api/v1/run/${SCRIPT_NAME}/api/workspaces`)

/**
 * Warms the module cache. ApexKit resolves the script's `https://esm.sh/hono@4.6.14` import on the
 * first request and charges that fetch to the same 1000 ms evaluation budget the script runs
 * under, so on a slow network the very first request of a cold process can be interrupted. Every
 * request after it is served from the per-process cache, so one tolerated call here is enough.
 */
async function warm() {
  const url = `${baseUrl}/api/v1/run/${SCRIPT_NAME}/api/health`
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const response = await fetch(url)
      if (response.ok) {
        console.log(`  warmed        : ${url} (attempt ${attempt})`)
        return
      }
      console.log(`  warming       : attempt ${attempt} answered ${response.status}`)
    } catch (error) {
      console.log(`  warming       : attempt ${attempt} failed (${error.message})`)
    }
    await new Promise((resolve) => setTimeout(resolve, 500))
  }
  console.log('  cold          : the first request may 500 while esm.sh is fetched')
}

await warm()
