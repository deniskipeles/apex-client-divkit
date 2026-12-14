import { createError, defineEventHandler } from 'h3'
import { gatewayContext } from '../../utils/context'

/** Liveness + ApexKit reachability. Public: it is what a deploy check probes. */
export default defineEventHandler(async (event) => {
  const ctx = gatewayContext(event)
  const started = Date.now()
  try {
    await ctx.repo.ensure()
  } catch (cause) {
    throw createError({
      statusCode: 503,
      statusMessage: 'ApexKit unreachable',
      data: { message: cause instanceof Error ? cause.message : String(cause) },
    })
  }
  return {
    status: 'ok',
    apexkit: ctx.env?.apexkitUrl,
    collections: ['apps', 'json_schemas'],
    binKeyConfigured: Boolean(ctx.key),
    latencyMs: Date.now() - started,
    time: new Date().toISOString(),
  }
})
