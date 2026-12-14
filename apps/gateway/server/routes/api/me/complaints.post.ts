import { defineEventHandler, readBody, setResponseStatus } from 'h3'
import { gatewayContext } from '../../../utils/context'
import { requireUser } from '../../../utils/http'
import { submitComplaint } from '../../../utils/service'

export default defineEventHandler(async (event) => {
  const ctx = gatewayContext(event)
  const user = await requireUser(event, ctx)
  const body = (await readBody(event)) ?? {}
  const { complaint } = await submitComplaint(ctx, user, body)
  setResponseStatus(event, 201)
  return complaint
})
