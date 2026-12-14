import { defineEventHandler, getRouterParam } from 'h3'
import { gatewayContext } from '../../../../../utils/context'
import { appDetail } from '../../../../../utils/service'

export default defineEventHandler(async (event) => {
  const detail = await appDetail(gatewayContext(event), getRouterParam(event, 'uid') ?? '')
  return { count: detail.schemas.length, schemas: detail.schemas, app: detail.app }
})
