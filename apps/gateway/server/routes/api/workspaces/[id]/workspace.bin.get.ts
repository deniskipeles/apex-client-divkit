import { defineEventHandler, getRouterParam, setHeader,
  setResponseStatus,
} from 'h3'
import { gatewayContext } from '../../../../utils/context'
import { ifNoneMatch } from '../../../../utils/http'
import { workspaceBin } from '../../../../utils/service'

/**
 * The `APXW` container the prod channel expects (`WorkspaceCipher` layout). Sealed on read
 * from the published version only, with the gateway key or the app's own `workspaceKey`.
 */
export default defineEventHandler(async (event) => {
  const { bin, etag, schema } = await workspaceBin(gatewayContext(event), getRouterParam(event, 'id') ?? '')
  setHeader(event, 'cache-control', 'no-cache')
  setHeader(event, 'etag', etag)
  setHeader(event, 'x-apex-version', schema.version)
  setHeader(event, 'x-apex-sha256', schema.sha256)
  if (ifNoneMatch(event, etag)) {
    setResponseStatus(event, 304)
    return null
  }
  setHeader(event, 'content-type', 'application/octet-stream')
  setHeader(event, 'content-length', bin.length)
  return bin
})
