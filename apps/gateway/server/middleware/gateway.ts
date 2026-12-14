import { defineEventHandler } from 'h3'
import { gatewayContext } from '../utils/context'
import { requireAdminAccess } from '../utils/http'

/**
 * One context per request, plus the admin gate.
 *
 * `/api/workspaces/**` stays public: a handset fetches it without credentials, and the
 * verification/licence state is what decides whether a document is served at all. `/api/apps/**`
 * takes the machine token (CI) or an admin session (dashboard); the user and admin surfaces
 * check their own session in the route.
 */
export default defineEventHandler(async (event) => {
  const path = event.path.split('?')[0]
  if (!path.startsWith('/api/')) return
  const ctx = gatewayContext(event)
  event.context.gateway = ctx
  if (path === '/api/apps' || path.startsWith('/api/apps/')) {
    event.context.gatewayUser = await requireAdminAccess(event, ctx)
  }
})
