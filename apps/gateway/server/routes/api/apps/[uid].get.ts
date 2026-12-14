import { defineEventHandler, getRouterParam } from 'h3'
import { gatewayContext } from '../../../utils/context'
import { appDetail } from '../../../utils/service'

export default defineEventHandler(async (event) => {
  return appDetail(gatewayContext(event), getRouterParam(event, 'uid') ?? '')
})
