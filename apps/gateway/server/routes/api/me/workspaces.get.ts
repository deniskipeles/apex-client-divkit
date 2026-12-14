import { defineEventHandler } from 'h3'
import { gatewayContext } from '../../../utils/context'
import { requireUser } from '../../../utils/http'
import { myWorkspaces } from '../../../utils/service'

export default defineEventHandler(async (event) => {
  const ctx = gatewayContext(event)
  return myWorkspaces(ctx, await requireUser(event, ctx))
})
