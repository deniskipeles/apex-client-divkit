import { defineEventHandler, getRouterParam, readBody } from 'h3'
import { gatewayContext } from '../../../utils/context'
import { background } from '../../../utils/http'
import { updateApp } from '../../../utils/service'

export default defineEventHandler(async (event) => {
  const ctx = gatewayContext(event)
  const body = (await readBody(event)) ?? {}
  const { app, notify } = await updateApp(ctx, getRouterParam(event, 'uid') ?? '', body)
  background(event, notify())
  return app
})
