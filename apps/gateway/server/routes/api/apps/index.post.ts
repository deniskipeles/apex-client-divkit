import { defineEventHandler, readBody } from 'h3'
import { gatewayContext } from '../../../utils/context'
import { background } from '../../../utils/http'
import { createAppRecord } from '../../../utils/service'

export default defineEventHandler(async (event) => {
  const ctx = gatewayContext(event)
  await ctx.repo.ensure()
  const { app, notify } = await createAppRecord(ctx, (await readBody(event)) ?? {})
  background(event, notify())
  return app
})
