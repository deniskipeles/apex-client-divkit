import { defineEventHandler, getRouterParam, readBody } from 'h3'
import { gatewayContext } from '../../../../../utils/context'
import { addWebhook } from '../../../../../utils/service'

/** Registers an endpoint. The response is the only time the signing secret is returned. */
export default defineEventHandler(async (event) => {
  const endpoint = await addWebhook(
    gatewayContext(),
    getRouterParam(event, 'uid') ?? '',
    (await readBody(event)) ?? {},
  )
  event.node.res.statusCode = 201
  return endpoint
})
