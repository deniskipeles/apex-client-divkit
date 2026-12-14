import { defineEventHandler, getRouterParam, setHeader,
  setResponseStatus,
} from 'h3'
import { gatewayContext } from '../../../../utils/context'
import { ifNoneMatch } from '../../../../utils/http'
import { workspaceDocument } from '../../../../utils/service'

/**
 * The plaintext bundle for the published, verified version — what
 * `WorkspaceBundleCodec.decodeAny` reads on the handset. An unverified version is never
 * reachable: `resolvePublished` answers 404 instead.
 */
export default defineEventHandler(async (event) => {
  const { text, etag, schema } = await workspaceDocument(
    gatewayContext(event),
    getRouterParam(event, 'id') ?? '',
  )
  setHeader(event, 'cache-control', 'no-cache')
  setHeader(event, 'etag', etag)
  setHeader(event, 'x-apex-version', schema.version)
  setHeader(event, 'x-apex-sha256', schema.sha256)
  if (ifNoneMatch(event, etag)) {
    setResponseStatus(event, 304)
    return null
  }
  setHeader(event, 'content-type', 'application/json; charset=utf-8')
  return text
})
