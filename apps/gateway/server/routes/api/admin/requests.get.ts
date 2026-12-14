import { defineEventHandler } from 'h3'
import { gatewayContext } from '../../../utils/context'
import { requireAdminUser } from '../../../utils/http'
import { allRequests } from '../../../utils/service'

export default defineEventHandler(async (event) => {
  const ctx = gatewayContext(event)
  await requireAdminUser(event, ctx)
  return allRequests(ctx)
})
