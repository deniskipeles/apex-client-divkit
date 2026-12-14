import { defineEventHandler, getRouterParam, readBody } from 'h3'
import { gatewayContext } from '../../../../utils/context'
import { requireAdminUser } from '../../../../utils/http'
import { updateComplaint } from '../../../../utils/service'

export default defineEventHandler(async (event) => {
  const ctx = gatewayContext(event)
  await requireAdminUser(event, ctx)
  const body = (await readBody(event)) ?? {}
  return updateComplaint(ctx, getRouterParam(event, 'id') ?? '', body)
})
