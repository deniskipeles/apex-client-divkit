import { defineEventHandler, getRouterParam } from 'h3'
import { gatewayContext } from '../../../../../utils/context'
import { removeWebhook } from '../../../../../utils/service'

export default defineEventHandler(async (event) => {
  return removeWebhook(
    gatewayContext(),
    getRouterParam(event, 'uid') ?? '',
    getRouterParam(event, 'hid') ?? '',
  )
})
