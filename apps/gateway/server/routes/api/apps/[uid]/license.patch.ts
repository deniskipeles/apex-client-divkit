import { defineEventHandler, getRouterParam, readBody } from 'h3'
import { gatewayContext } from '../../../../utils/context'
import { background } from '../../../../utils/http'
import { setAppLicense } from '../../../../utils/service'

/** Owner, expiry, revocation and plan. The middleware already required an admin. */
export default defineEventHandler(async (event) => {
  const ctx = gatewayContext(event)
  const body = (await readBody(event)) ?? {}
  const { app, notify } = await setAppLicense(ctx, getRouterParam(event, 'uid') ?? '', body)
  background(event, notify())
  return { app }
})
