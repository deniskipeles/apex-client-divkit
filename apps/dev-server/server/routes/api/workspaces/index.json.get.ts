import { defineEventHandler } from 'h3'
import { gatewayHeaders, workspaceCatalogue } from '../../../utils/workspaceGateway.ts'

/**
 * `/api/workspaces/index.json` — the catalogue `DevWorkspaceTools` fetches when the dev APK's
 * base URL is `<origin>/api/workspaces`. `DevWorkspaceImport.parseCatalogue` reads `slug`,
 * `title` and `subtitle`; the rest is for the browser preview.
 */
export default defineEventHandler((event) => {
  gatewayHeaders(event)
  return workspaceCatalogue()
})
