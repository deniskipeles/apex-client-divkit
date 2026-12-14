import { defineEventHandler, getRouterParam } from 'h3'
import { gatewayContext } from '../../../../../utils/context'
import { appDetail } from '../../../../../utils/service'
import { WEBHOOK_EVENTS } from '../../../../../utils/webhooks'

export default defineEventHandler(async (event) => {
  const detail = await appDetail(gatewayContext(event), getRouterParam(event, 'uid') ?? '')
  return { webhooks: detail.webhooks, deliveries: detail.deliveries, events: WEBHOOK_EVENTS }
})
