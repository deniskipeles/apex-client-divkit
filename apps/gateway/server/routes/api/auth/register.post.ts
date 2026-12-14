import { defineEventHandler, readBody, setHeader } from 'h3'
import { registerAccount } from '../../../utils/auth'
import { gatewayContext } from '../../../utils/context'
import { isSecure } from '../../../utils/http'
import { createSessionToken, sessionCookie } from '../../../utils/session'

export default defineEventHandler(async (event) => {
  const ctx = gatewayContext(event)
  const body = (await readBody(event)) ?? {}
  const { user } = await registerAccount(ctx, body)
  const token = await createSessionToken(user, ctx.env!.sessionSecret)
  setHeader(event, 'set-cookie', sessionCookie(token, isSecure(event)))
  return { user }
})
