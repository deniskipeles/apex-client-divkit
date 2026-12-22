#!/usr/bin/env node
/**
 * Answers one question before a handset does: would this link install?
 *
 * Fetches a `workspace.bin` (or reads a file), checks the `APXW` container, and — given the key
 * the APK was built with — decrypts it and prints the manifest, so a mismatch is visible here
 * instead of on a phone that only says "rejected".
 *
 *   node apps/gateway/scripts/probe-workspace-bin.mjs <url|--file path> [--key <text>]
 *        [--app-key <APP_KEY> --app-id app_… | --device-id <android id>]
 *
 * The key accepts what `WorkspaceCipher.keyFrom` accepts: 64 hex chars, 32-byte base64
 * (`…43 chars…=`), or a passphrase (SHA-256 of the text). No dependencies.
 */

import { createHash, createHmac, createDecipheriv } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { gunzipSync } from 'node:zlib'

const MAGIC = 'APXW'
const NONCE_BYTES = 12
const TAG_BYTES = 16

function parseArgs(argv) {
  const options = { url: '', file: '', key: '', appKey: '', appId: '', deviceId: '' }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    const take = () => argv[(index += 1)]
    if (arg === '--key') options.key = take()
    else if (arg === '--file') options.file = take()
    else if (arg === '--app-key') options.appKey = take()
    else if (arg === '--app-id') options.appId = take()
    else if (arg === '--device-id') options.deviceId = take()
    else if (arg === '--help' || arg === '-h') options.help = true
    else options.url = arg
  }
  return options
}

/** Mirrors `WorkspaceCipher.keyFrom`: hex, base64, else a passphrase. */
function keyFrom(text) {
  const trimmed = (text ?? '').trim()
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) return Buffer.from(trimmed, 'hex')
  if (/^[A-Za-z0-9+/]{43}=$/.test(trimmed)) return Buffer.from(trimmed, 'base64')
  if (trimmed) return createHash('sha256').update(trimmed, 'utf8').digest()
  throw new Error('a key is needed to decrypt: --key <64 hex | base64 | passphrase>')
}

/** `app_<32 hex>` — the identifier a licence's `pinnedAppIds` compares against. */
function appIdFor(appKey, deviceId) {
  return `app_${createHmac('sha256', appKey).update(`app-id:v1:${deviceId}`).digest('hex').slice(0, 32)}`
}

async function load(options) {
  if (options.file) return { bytes: await readFile(options.file), source: options.file, status: 200, type: 'file' }
  if (!options.url) throw new Error('give a URL or --file <path>')
  const response = await fetch(options.url, { redirect: 'follow' })
  const bytes = Buffer.from(await response.arrayBuffer())
  return { bytes, source: options.url, status: response.status, type: response.headers.get('content-type') ?? '' }
}

function describeFailure({ bytes, status, type }) {
  const body = bytes.subarray(0, 300).toString('utf8').replace(/\s+/g, ' ').trim()
  const lines = [`  container    FAILED — the response is not an APXW bundle`,
                 `  http         ${status} ${type || '(no content type)'} ${bytes.length} bytes`,
                 `  body         ${body || '(empty)'}`]
  let json = null
  try {
    json = body ? JSON.parse(body) : null
  } catch {
    json = null
  }
  if (status === 401 || status === 403) {
    lines.push('  cause        the URL is behind a session or an auth gate: the request never reached',
               '               the gateway, so the workspace key never mattered',
               '               (a studio/proxy URL expires with its session — host the gateway elsewhere)')
  } else if (status === 404) {
    lines.push('  cause        the route or the script is not deployed at this origin')
  } else if (json) {
    lines.push(`  cause        a JSON answer${json.error ? ` (${json.error})` : ''} — not the sealed file`)
  } else {
    lines.push('  cause        the bytes are not the APXW container the app requires')
  }
  return lines.join('\n')
}

function licenceLines(access, options) {
  if (!access) return '  licence      none declared (open and permanent)'
  const lines = []
  const now = Date.now()
  const expires = access.expiresAt ? Date.parse(access.expiresAt) : NaN
  if (access.ttlDays && !access.expiresAt) lines.push(`  licence      ttlDays=${access.ttlDays} (stamped at read time)`)
  if (!Number.isNaN(expires)) {
    lines.push(`  licence      expires ${new Date(expires).toISOString()} (${expires > now ? 'valid' : 'EXPIRED'})`)
  }
  const pinned = access.pinnedAppIds ?? []
  if (pinned.length) {
    let ours = options.appId
    if (!ours && options.appKey && options.deviceId) ours = appIdFor(options.appKey, options.deviceId)
    if (!ours) {
      lines.push(`  licence      pinned to ${pinned.join(', ')} — pass --app-id or --app-key + --device-id to compare`)
    } else {
      lines.push(`  licence      pinned to ${pinned.join(', ')} — this app id ${ours} ${pinned.includes(ours) ? 'matches' : 'does NOT match'}`)
    }
  }
  if (access.allowPeerShare === false) lines.push('  licence      peer share disabled')
  return lines.join('\n')
}

async function main() {
  const options = parseArgs(process.argv.slice(2))
  if (options.help) {
    console.log('usage: probe-workspace-bin.mjs <url|--file path> [--key <text>] [--app-id app_…]')
    return 0
  }
  const loaded = await load(options)
  const head = loaded.bytes.subarray(0, 4).toString('ascii')
  console.log(`  source       ${loaded.source}`)
  if (head !== MAGIC || loaded.bytes[4] !== 1) {
    console.log(describeFailure(loaded))
    return 1
  }
  const nonce = loaded.bytes.subarray(5, 5 + NONCE_BYTES)
  const sealed = loaded.bytes.subarray(5 + NONCE_BYTES)
  console.log(`  container    ok — APXW v${loaded.bytes[4]}, nonce ${nonce.length}B, sealed ${sealed.length}B`)

  if (!options.key) {
    console.log('  decrypt      skipped (pass --key to prove the APK can open it)')
    return 0
  }
  const key = keyFrom(options.key)
  let manifest
  try {
    // Java's Cipher emits ciphertext||tag, so the tag is the last 16 bytes and must be handed
    // to setAuthTag — feeding it to update() reads the tag as ciphertext and never authenticates.
    const body = sealed.subarray(0, sealed.length - TAG_BYTES)
    const tag = sealed.subarray(sealed.length - TAG_BYTES)
    const decipher = createDecipheriv('aes-256-gcm', key, nonce)
    decipher.setAuthTag(tag)
    const plain = gunzipSync(Buffer.concat([decipher.update(body), decipher.final()]))
    manifest = JSON.parse(plain.toString('utf8'))
  } catch (error) {
    console.log(`  decrypt      FAILED — ${error.message}`)
    console.log('  cause        the gateway sealed this with a different workspace key than the APK')
    console.log('               carries: `-PapexWorkspaceKey` / APEX_WORKSPACE_KEY at build time must')
    console.log('               equal the key this gateway seals with (an app\'s own workspaceKey wins)')
    return 1
  }
  console.log('  decrypt      ok — the APK\'s key opens it')
  // The sealed payload is a whole bundle: `manifest` carries identity, the maps carry content.
  const identity = manifest.manifest ?? manifest
  const meta = manifest.meta ?? {}
  const cards = manifest.order ?? Object.keys(manifest.cards ?? {})
  const collections = manifest.collections ?? {}
  const version = identity.version ?? meta.version
  console.log(`  manifest     ${identity.id ?? meta.manifestId} · ${identity.title ?? meta.title ?? '(no title)'} · v${version ? JSON.stringify(version) : '?'}`)
  console.log(`  contents     ${Array.isArray(cards) ? cards.length : Object.keys(cards).length} card(s), ${Object.keys(collections).length} collection(s)`)
  console.log(licenceLines(identity.access, options))
  return 0
}

main()
  .then((code) => process.exit(code))
  .catch((error) => {
    console.error(`  error        ${error.message}`)
    process.exit(2)
  })
