import { defineEventHandler, getRouterParam, readBody,
  setResponseStatus,
} from 'h3'
import { gatewayContext } from '../../../../../utils/context'
import { addWebhook } from '../../../../../utils/service'

/** Registers an endpoint. The response is the only time the signing secret is returned. */
export default defineEventHandler(async (event) => {
  const endpoint = await addWebhook(
    gatewayContext(event),
    getRouterParam(event, 'uid') ?? '',
    (await readBody(event)) ?? {},
  )
  setResponseStatus(event, 201)
  return endpoint
})
