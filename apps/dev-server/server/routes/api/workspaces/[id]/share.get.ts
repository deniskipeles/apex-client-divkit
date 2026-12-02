import { createError, defineEventHandler, getRouterParam } from 'h3'
import { gatewayHeaders, workspaceShare } from '../../../../utils/workspaceGateway.ts'
import { WORKSPACES } from '../../../../../workspaces/core/registry.ts'

/**
 * `/api/workspaces/<slug>/share` — the link the dev APK scans.
 *
 * The QR encodes the bundle URL for whatever host the browser used, so a phone on the same
 * LAN only has to point its camera at the screen: `DevWorkspaceTools` → **Scan share link**
 * fetches the document and materialises the workspace under `filesDir/workspaces/<id>`.
 */
export default defineEventHandler((event) => {
  const id = getRouterParam(event, 'id')
  const share = workspaceShare(event, id)
  if (!share) {
    throw createError({
      statusCode: 404,
      statusMessage: `Unknown workspace "${id}". Available: ${WORKSPACES.map((w) => w.slug).join(', ')}`,
    })
  }
  gatewayHeaders(event)
  return share
})
