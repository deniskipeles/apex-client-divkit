import { defineEventHandler, setHeader } from 'h3'
import { gatewayContext } from '../../../utils/context'
import { isSecure } from '../../../utils/http'
import { clearSessionCookie } from '../../../utils/session'

export default defineEventHandler((event) => {
  gatewayContext(event)
  setHeader(event, 'set-cookie', clearSessionCookie(isSecure(event)))
  return { ok: true }
})
