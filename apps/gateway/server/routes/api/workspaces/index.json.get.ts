import { defineEventHandler } from 'h3'
import { gatewayContext } from '../../../utils/context'
import { workspaceCatalogue } from '../../../utils/service'

/**
 * The catalogue `DevWorkspaceImport.parseCatalogue` reads when the dev APK's base URL is
 * `<origin>/api/workspaces`. Only apps with a verified version appear here.
 */
export default defineEventHandler(async (event) => workspaceCatalogue(gatewayContext(event)))
