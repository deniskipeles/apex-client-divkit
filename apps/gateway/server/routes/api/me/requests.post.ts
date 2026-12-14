import { defineEventHandler, readBody, setResponseStatus } from 'h3'
import { gatewayContext } from '../../../utils/context'
import { requireUser } from '../../../utils/http'
import { submitRequest } from '../../../utils/service'

export default defineEventHandler(async (event) => {
  const ctx = gatewayContext(event)
  const user = await requireUser(event, ctx)
  const body = (await readBody(event)) ?? {}
  const { request } = await submitRequest(ctx, user, body)
  setResponseStatus(event, 201)
  return request
})
