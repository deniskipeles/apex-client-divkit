import { defineEventHandler } from 'h3'
import { gatewayContext } from '../../../utils/context'
import { listApps } from '../../../utils/service'

export default defineEventHandler(async (event) => listApps(gatewayContext(event)))
