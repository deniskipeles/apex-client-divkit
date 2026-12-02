import { createError, defineEventHandler, getRouterParam, setHeader } from 'h3'
import { gatewayHeaders, workspaceBinConfigured, workspaceBinFor } from '../../../../utils/workspaceGateway.ts'

/**
 * `/api/workspaces/<slug>/workspace.bin` — the `APXW` container the prod channel expects.
 *
 * A dev-only deployment has no workspace key, and a plaintext body here would be rejected by
 * the device anyway (`WorkspaceCipher.isEncrypted`), so the answer is 404 and
 * `WorkspaceUpdate.apply` falls through to `index.json`.
 */
export default defineEventHandler((event) => {
  const id = getRouterParam(event, 'id')
  if (!workspaceBinConfigured()) {
    throw createError({
      statusCode: 404,
      statusMessage: 'this gateway serves plaintext bundles; set APEX_WORKSPACE_KEY to publish workspace.bin',
    })
  }
  const bin = workspaceBinFor(id)
  if (!bin) {
    throw createError({ statusCode: 404, statusMessage: `Unknown workspace "${id}"` })
  }
  gatewayHeaders(event)
  setHeader(event, 'Content-Type', 'application/octet-stream')
  return bin
})
