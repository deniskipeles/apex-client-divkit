import { defineEventHandler, getRouterParam } from 'h3'
import { gatewayContext } from '../../../../../../utils/context'
import { testWebhook } from '../../../../../../utils/service'

/** Sends one signed `ping` so an operator can check the receiver end to end. */
export default defineEventHandler(async (event) => {
  return testWebhook(
    gatewayContext(event),
    getRouterParam(event, 'uid') ?? '',
    getRouterParam(event, 'hid') ?? '',
  )
})
