import { defineEventHandler } from 'h3'
import { gatewayContext } from '../../../utils/context'
import { workspaceCatalogue } from '../../../utils/service'

export default defineEventHandler(async () => workspaceCatalogue(gatewayContext()))
