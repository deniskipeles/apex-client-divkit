import { defineEventHandler, getRouterParam } from 'h3'
import { gatewayContext } from '../../../../../../utils/context'
import { background } from '../../../../../../utils/http'
import { verifySchema } from '../../../../../../utils/service'

/** Marks a version verified and publishes it: from here on `.bin` and `index.json` serve it. */
export default defineEventHandler(async (event) => {
  const ctx = gatewayContext(event)
  const { app, schema, notify } = await verifySchema(
    ctx,
    getRouterParam(event, 'uid') ?? '',
    getRouterParam(event, 'sid') ?? '',
  )
  background(event, notify())
  return { app, schema }
})
