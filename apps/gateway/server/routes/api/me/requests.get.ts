import { defineEventHandler } from 'h3'
import { gatewayContext } from '../../../utils/context'
import { requireUser } from '../../../utils/http'
import { requestsFor } from '../../../utils/service'

export default defineEventHandler(async (event) => {
  const ctx = gatewayContext(event)
  return requestsFor(ctx, await requireUser(event, ctx))
})
