import { defineEventHandler, getRouterParam } from 'h3'
import { gatewayContext } from '../../../../../utils/context'
import { background } from '../../../../../utils/http'
import { deleteSchema } from '../../../../../utils/service'

export default defineEventHandler(async (event) => {
  const ctx = gatewayContext(event)
  const { notify } = await deleteSchema(
    ctx,
    getRouterParam(event, 'uid') ?? '',
    getRouterParam(event, 'sid') ?? '',
  )
  background(event, notify())
  return { deleted: true }
})
