import { defineEventHandler, getRouterParam, readBody } from 'h3'
import { gatewayContext } from '../../../../../../utils/context'
import { background } from '../../../../../../utils/http'
import { rejectSchema } from '../../../../../../utils/service'

/** Un-verifies a version; rejecting the published one takes the workspace offline. */
export default defineEventHandler(async (event) => {
  const ctx = gatewayContext(event)
  const body = (await readBody(event).catch(() => ({}))) ?? {}
  const { schema, unpublished, notify } = await rejectSchema(
    ctx,
    getRouterParam(event, 'uid') ?? '',
    getRouterParam(event, 'sid') ?? '',
    body.reason,
  )
  background(event, notify())
  return { schema, unpublished }
})
