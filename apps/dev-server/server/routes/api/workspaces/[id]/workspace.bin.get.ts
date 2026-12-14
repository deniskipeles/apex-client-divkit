import { createError, defineEventHandler, getQuery, getRouterParam, setHeader } from 'h3'
import { gatewayHeaders, workspaceBinConfigured, workspaceBinFor } from '../../../../utils/workspaceGateway.ts'

/** `?ttlDays=1` → 1, `?ttlDays=abc` → undefined (the manifest's own access block still applies). */
function parseTtlDays(raw: unknown): number | undefined {
  const value = Number(Array.isArray(raw) ? raw[0] : raw)
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : undefined
}

/** `?pinnedAppIds=app_…,app_…` or a repeated `&pinnedAppIds=` parameter. */
function parsePinnedAppIds(raw: unknown): string[] | undefined {
  const list = (Array.isArray(raw) ? raw : [raw])
    .filter((value): value is string => typeof value === 'string')
    .flatMap((value) => value.split(','))
    .map((value) => value.trim())
    .filter((value) => value.length > 0)
  return list.length > 0 ? list : undefined
}

/**
 * `/api/workspaces/<slug>/workspace.bin` — the `APXW` container the prod channel expects.
 *
 * A dev-only deployment has no workspace key, and a plaintext body here would be rejected by
 * the device anyway (`WorkspaceCipher.isEncrypted`), so the answer is 404 and
 * `WorkspaceUpdate.apply` falls through to `index.json`.
 *
 * `?ttlDays=` / `?pinnedAppIds=` stamp a licence into the returned manifest, so one published
 * workspace can be handed out as a 24-hour single-device trial without rebuilding it.
 */
export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id')
  if (!workspaceBinConfigured()) {
    throw createError({
      statusCode: 404,
      statusMessage: 'this gateway serves plaintext bundles; set APEX_WORKSPACE_KEY to publish workspace.bin',
    })
  }
  const query = getQuery(event)
  const bin = await workspaceBinFor(id, undefined, {
    ttlDays: parseTtlDays(query.ttlDays),
    pinnedAppIds: parsePinnedAppIds(query.pinnedAppIds),
  })
  if (!bin) {
    throw createError({ statusCode: 404, statusMessage: `Unknown workspace "${id}"` })
  }
  gatewayHeaders(event)
  setHeader(event, 'Content-Type', 'application/octet-stream')
  return bin
})
