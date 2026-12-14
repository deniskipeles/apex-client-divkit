import { defineEventHandler } from 'h3'
import { gatewayContext } from '../../../utils/context'
import { sessionUser } from '../../../utils/http'

export default defineEventHandler(async (event) => {
  const ctx = gatewayContext(event)
  return { user: await sessionUser(event, ctx) }
})
