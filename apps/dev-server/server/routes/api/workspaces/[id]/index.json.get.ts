import { createError, defineEventHandler, getRouterParam } from 'h3'
import { gatewayHeaders, workspacePayloadFor } from '../../../../utils/workspaceGateway.ts'
import { WORKSPACES } from '../../../../../workspaces/core/registry.ts'

/**
 * `/api/workspaces/<slug>/index.json` — the document `DevWorkspaceImport.importFromUrl` and
 * `WorkspaceUpdate.apply` decode (`WorkspaceBundleCodec.decodeAny`): manifest, hub, catalog,
 * collections, cards and their order, built from the TypeScript sources per request.
 */
export default defineEventHandler((event) => {
  const id = getRouterParam(event, 'id')
  const payload = workspacePayloadFor(id)
  if (!payload) {
    throw createError({
      statusCode: 404,
      statusMessage: `Unknown workspace "${id}". Available: ${WORKSPACES.map((w) => w.slug).join(', ')}`,
    })
  }
  gatewayHeaders(event)
  return payload
})
