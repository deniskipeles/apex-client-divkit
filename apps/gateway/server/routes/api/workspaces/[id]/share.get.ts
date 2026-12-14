import { defineEventHandler, getRouterParam } from 'h3'
import { gatewayContext } from '../../../../utils/context'
import { requestOrigin } from '../../../../utils/http'
import { workspaceShare } from '../../../../utils/service'

/** `{ url, qr }` for the workspace view's QR panel: the verified bundle's import link. */
export default defineEventHandler(async (event) => {
  return workspaceShare(
    gatewayContext(event),
    getRouterParam(event, 'id') ?? '',
    requestOrigin(event),
  )
})
