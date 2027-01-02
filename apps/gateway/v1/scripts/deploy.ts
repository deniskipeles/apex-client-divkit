#!/usr/bin/env node
/**
 * Publishes the edge function to ApexKit: collections first, then the script itself.
 *
 *   APEXKIT_URL=http://127.0.0.1:8090 APEXKIT_EMAIL=admin@apexkit.io APEXKIT_PASSWORD=password \
 *     node apps/gateway/v1/scripts/deploy.ts
 *
 * `APEXKIT_TOKEN` skips the login. The script is upserted by name, so re-running deploys the
 * current bundle without touching the data.
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { COLLECTIONS } from '../edge/src/collections.ts'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..')
const SCRIPT_NAME = process.env.GATEWAY_SCRIPT_NAME ?? 'gateway'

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
  if (!response.ok) {
    throw new Error(`ApexKit login failed (${response.status}); set APEXKIT_TOKEN instead`)
  }
  const payload = await response.json()
  return payload.token
}

const token = await login()

async function call(method: string, path: string, body?: unknown) {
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
  const existing: any[] = (await call('GET', '/collections')) ?? []
  const byName = new Map<string, any>(existing.map((collection: any) => [collection.name, collection]))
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
 * Creates the script, or replaces it when the name is taken.
 *
 * `POST /api/v1/admin/scripts` upserts by name, so a redeploy never leaves two `gateway` scripts
 * behind — but the id it answers with is not the stored record's id when it updated one, so the
 * deployment is confirmed by reading the script back and comparing the code.
 */
async function upsertScript(code: string) {
  await call('POST', '/admin/scripts', {
    name: SCRIPT_NAME,
    description: 'Apex Client workspace gateway: catalogue, publishing, licensing and APXW bundles.',
    code,
    trigger_type: 'manual',
    active: true,
    visibility: 'public',
  })
  const payloadList: any = (await call('GET', '/admin/scripts')) ?? {}
  const scripts: any[] = payloadList.local ?? payloadList.scripts ?? (Array.isArray(payloadList) ? payloadList : [])
  const stored = scripts.find((script: any) => script.name === SCRIPT_NAME)
  if (!stored) throw new Error(`ApexKit did not store the ${SCRIPT_NAME} script`)
  if (stored.code !== code) throw new Error(`ApexKit stored a different body for ${SCRIPT_NAME} (id ${stored.id})`)
  return stored.id
}

const code = readFileSync(join(root, 'edge/dist/gateway.js'), 'utf8')
await ensureCollections()
const id = await upsertScript(code)

console.log(`deployed script ${SCRIPT_NAME} (id ${id}) to ${baseUrl}`)
console.log(`  dashboard API : ${baseUrl}/api/v1/run/${SCRIPT_NAME}`)
console.log(`  handset URL   : ${baseUrl}/api/v1/run/${SCRIPT_NAME}/api/workspaces`)
