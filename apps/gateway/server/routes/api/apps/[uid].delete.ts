import { defineEventHandler, getRouterParam } from 'h3'
import { gatewayContext } from '../../../utils/context'
import { background } from '../../../utils/http'
import { deleteApp } from '../../../utils/service'

export default defineEventHandler(async (event) => {
  const ctx = gatewayContext(event)
  const { notify } = await deleteApp(ctx, getRouterParam(event, 'uid') ?? '')
  background(event, notify())
  return { deleted: true }
})
