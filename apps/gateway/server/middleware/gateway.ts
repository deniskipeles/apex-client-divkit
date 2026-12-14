import { defineEventHandler } from 'h3'
import { gatewayContext } from '../utils/context'
import { requireAdmin } from '../utils/http'

/**
 * One context per request and the admin gate.
 *
 * `/api/workspaces/**` stays public: a handset fetches it without credentials, and the
 * verification state is what decides whether a document is served at all.
 */
export default defineEventHandler((event) => {
  const path = event.path.split('?')[0]
  if (!path.startsWith('/api/')) return
  const ctx = gatewayContext()
  event.context.gateway = ctx
  if (path.startsWith('/api/apps')) requireAdmin(event, ctx.env?.adminToken ?? '')
})
