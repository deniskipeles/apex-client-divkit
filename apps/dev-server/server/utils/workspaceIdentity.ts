import { createHmac } from 'node:crypto'

/**
 * Mirrors `engine/crypto/WorkspaceIdentity.kt`.
 *
 * Three identifiers, one HMAC-SHA256 grammar, so the handset and the gateway derive the same
 * bytes without ever exchanging a secret:
 *
 *   app id        HMAC(key = appKey, msg = "app-id:v1:" + deviceId)   → app_<32 hex>
 *   workspace id  HMAC(key = appId,  msg = "client-id:v1:" + uid)     → workspace://<32 hex>
 *   workspace key HMAC(key = appKey, msg = "ws-key:v1:" + uid)        → wskey_<32 hex>
 *
 * `appKey` is `APEX_APP_KEY` (`-PapexAppKey` on the handset). A blank key fails closed: no
 * identifier is derived, because a blank HMAC key makes every id forgeable.
 */
export const WORKSPACE_KEY_PREFIX = 'wskey_'
export const WORKSPACE_KEY_PATTERN = /^wskey_[0-9a-f]{16,64}$/i

function hmacHex(key: string, message: string): string | null {
  if (!key.trim()) return null
  return createHmac('sha256', key).update(message, 'utf8').digest('hex')
}

export function appId(deviceId: string, appKey: string): string | null {
  if (!deviceId.trim()) return null
  const digest = hmacHex(appKey, `app-id:v1:${deviceId}`)
  return digest ? `app_${digest.slice(0, 32)}` : null
}

export function clientId(appIdValue: string, workspaceUid: string): string | null {
  if (!appIdValue.trim() || !workspaceUid.trim()) return null
  const digest = hmacHex(appIdValue, `client-id:v1:${workspaceUid}`)
  return digest ? `workspace://${digest.slice(0, 32)}` : null
}

export function workspaceKey(workspaceUid: string, appKey: string): string | null {
  if (!workspaceUid.trim()) return null
  const digest = hmacHex(appKey, `ws-key:v1:${workspaceUid}`)
  return digest ? `${WORKSPACE_KEY_PREFIX}${digest.slice(0, 32)}` : null
}

/** The key this deployment signs workspace identifiers with, or null when unset. */
export function appKeyFromEnv(env: NodeJS.ProcessEnv = process.env): string | null {
  const key = (env.APEX_APP_KEY ?? '').trim()
  return key || null
}

/** Public workspace key for a manifest id, or null when the deployment has no `APEX_APP_KEY`. */
export function workspaceKeyFor(manifestId: string, env: NodeJS.ProcessEnv = process.env): string | null {
  const key = appKeyFromEnv(env)
  return key ? workspaceKey(manifestId, key) : null
}
