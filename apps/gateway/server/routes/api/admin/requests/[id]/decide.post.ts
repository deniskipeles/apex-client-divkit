import { defineEventHandler, getRouterParam, readBody } from 'h3'
import { gatewayContext } from '../../../../../utils/context'
import { background, requireAdminUser } from '../../../../../utils/http'
import { decideRequest } from '../../../../../utils/service'

export default defineEventHandler(async (event) => {
  const ctx = gatewayContext(event)
  await requireAdminUser(event, ctx)
  const body = (await readBody(event)) ?? {}
  const result = await decideRequest(ctx, getRouterParam(event, 'id') ?? '', body)
  background(event, result.notify?.())
  return { request: result.request, app: result.app }
})
