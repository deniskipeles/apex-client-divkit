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

/** `WorkspaceAccessPolicy.expiry`: `expiresAt`, else `issuedAt + ttlDays|ttlHours`, else never. */
function expiryOf(access) {
  if (!access || typeof access !== 'object') return null
  const absolute = Date.parse(access.expiresAt ?? '')
  if (!Number.isNaN(absolute)) return absolute
  const issued = Date.parse(access.issuedAt ?? '')
  if (Number.isNaN(issued)) return null
  const days = Number(access.ttlDays ?? 0)
  const hours = Number(access.ttlHours ?? 0)
  if (days > 0) return issued + days * 86_400_000
  if (hours > 0) return issued + hours * 3_600_000
  return null
}

/**
 * The decision the handset reaches, in the handset's own words.
 *
 * `WorkspaceBundleCodec.decodeAny` refuses a bad `format`, a blank or malformed id, a missing hub
 * and a non-array `capabilities`; `WorkspaceAccessPolicy` refuses a foreign pin or a past expiry.
 * Both are silent on a phone ("Scan failed: …"), so they are spelled out here.
 */
function verdictOf(document, options) {
  const problems = []
  const format = document.format
  if (typeof format === 'string' && format !== 'apex.workspace.bundle/1') {
    problems.push(`unsupported bundle format '${format}'`)
  }
  const manifest = document.manifest && typeof document.manifest === 'object' ? document.manifest : null
  if (!manifest) {
    problems.push('missing manifest')
  } else {
    const id = typeof manifest.id === 'string' ? manifest.id.trim() : ''
    if (!id) problems.push("manifest is missing 'id'")
    else if (!/^[a-z0-9_]{2,40}$/.test(id)) {
      problems.push(`workspace id '${id}' must be 2-40 lowercase letters, digits or '_'`)
    }
    if (manifest.format && manifest.format !== 'apex.workspace/1') {
      problems.push(`unsupported manifest format '${manifest.format}'`)
    }
    if (manifest.capabilities !== undefined && !Array.isArray(manifest.capabilities)) {
      problems.push('"capabilities" must be an array')
    }
  }

  // `decodeAny` reads two shapes: the packed bundle (`cards` array) and the dev-server
  // `index.json` (`cards` object keyed by name, `order` naming the ones that count).
  const packed = Array.isArray(document.cards)
  if (packed) {
    if (!document.hub || typeof document.hub !== 'object') problems.push('missing hub card')
    const cards = document.cards ?? []
    const dropped = cards.filter((card) => !card || typeof card.name !== 'string' || !card.body || typeof card.body !== 'object')
    if (cards.length === 0) problems.push('no cards — the handset installs nothing')
    if (dropped.length) problems.push(`${dropped.length} card(s) without name/body are skipped`)
  } else {
    if (!document.hub?.card || typeof document.hub.card !== 'object') problems.push('missing hub card')
    const order = Array.isArray(document.order) ? document.order.filter((name) => typeof name === 'string') : []
    const map = document.cards && typeof document.cards === 'object' ? document.cards : {}
    if (order.length === 0) problems.push('the document names no cards in "order"')
    const missing = order.filter((name) => !map[name] || typeof map[name] !== 'object')
    if (missing.length) problems.push(`cards missing from the map: ${missing.join(', ')}`)
  }

  if (problems.length) return { accepted: false, line: `Rejected: not a workspace bundle (${problems.join('; ')})` }
  if (!manifest) return { accepted: true, line: 'accepted' }

  const access = manifest.access
  if (!access || typeof access !== 'object') return { accepted: true, line: 'accepted — no licence block, open and permanent' }
  const pinned = Array.isArray(access.pinnedAppIds) ? access.pinnedAppIds.filter((id) => typeof id === 'string' && id.trim()) : []
  if (pinned.length) {
    let ours = options.appId
    if (!ours && options.appKey && options.deviceId) ours = appIdFor(options.appKey, options.deviceId)
    if (!ours) {
      return { accepted: false, line: `pinned to ${pinned.join(', ')} — pass --app-id (⋮ → Developer diagnostics) to compare` }
    }
    if (!pinned.some((id) => id.toLowerCase() === ours.toLowerCase())) {
      return { accepted: false, line: `Rejected: workspace is pinned to another device (your App ID: ${ours})` }
    }
  }
  const expires = expiryOf(access)
  if (expires !== null && Date.now() >= expires) {
    return { accepted: false, line: `Rejected: workspace key expired on ${new Date(expires).toISOString().slice(0, 10)}` }
  }
  const until = expires === null ? 'no expiry' : `valid until ${new Date(expires).toISOString().slice(0, 10)}`
  return { accepted: true, line: `accepted — licence ${until}${pinned.length ? `, pinned to ${pinned.join(', ')}` : ''}` }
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
  let plain
  try {
    // Java's Cipher emits ciphertext||tag, so the tag is the last 16 bytes and must be handed
    // to setAuthTag — feeding it to update() reads the tag as ciphertext and never authenticates.
    const body = sealed.subarray(0, sealed.length - TAG_BYTES)
    const tag = sealed.subarray(sealed.length - TAG_BYTES)
    const decipher = createDecipheriv('aes-256-gcm', key, nonce)
    decipher.setAuthTag(tag)
    plain = gunzipSync(Buffer.concat([decipher.update(body), decipher.final()]))
  } catch (error) {
    console.log(`  decrypt      FAILED — ${error.message}`)
    console.log('  cause        the gateway sealed this with a different workspace key than the APK')
    console.log('               carries: `-PapexWorkspaceKey` / APEX_WORKSPACE_KEY at build time must')
    console.log('               equal the key this gateway seals with (an app\'s own workspaceKey wins)')
    return 1
  }
  console.log("  decrypt      ok — the APK's key opens it")
  // The sealed payload is a whole bundle: `manifest` carries identity, the maps carry content.
  let document
  try {
    document = JSON.parse(plain.toString('utf8'))
  } catch {
    const head = plain.subarray(0, 2).toString('latin1')
    console.log(
      head === 'PK'
        ? '  payload      a ZIP archive, not the bundle JSON — the gateway sealed the uploaded archive'
        : '  payload      not JSON — the gateway sealed something the handset cannot decode',
    )
    console.log('  verdict      Rejected: not a workspace bundle (not a JSON object)')
    return 1
  }
  const identity = document.manifest ?? document
  const meta = document.meta ?? {}
  const cards = Array.isArray(document.cards)
    ? document.cards
    : (document.order ?? Object.keys(document.cards ?? {}))
  const collections = document.collections ?? {}
  const collectionCount = Array.isArray(collections) ? collections.length : Object.keys(collections).length
  const cardCount = Array.isArray(cards) ? cards.length : Object.keys(cards).length
  const version = identity.version ?? meta.version
  console.log(`  manifest     ${identity.id ?? meta.manifestId} · ${identity.title ?? meta.title ?? '(no title)'} · v${version ? JSON.stringify(version) : '?'}`)
  console.log(`  contents     ${cardCount} card(s), ${collectionCount} collection(s)`)
  const verdict = verdictOf(document, options)
  console.log(`  verdict      ${verdict.line}`)
  return 0
}

main()
  .then((code) => process.exit(code))
  .catch((error) => {
    console.error(`  error        ${error.message}`)
    process.exit(2)
  })
