import { defineEventHandler } from 'h3'
import { gatewayContext } from '../../../utils/context'
import { requireUser } from '../../../utils/http'
import { userOverview } from '../../../utils/service'

export default defineEventHandler(async (event) => {
  const ctx = gatewayContext(event)
  const user = await requireUser(event, ctx)
  return { user, summary: await userOverview(ctx, user) }
})
