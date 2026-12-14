import { defineEventHandler, getRouterParam, setHeader } from 'h3'
import { gatewayContext } from '../../../../../../utils/context'
import { schemaDocument } from '../../../../../../utils/service'

/** The stored plaintext, so an operator can diff what was uploaded against what ships. */
export default defineEventHandler(async (event) => {
  const { schema, text } = await schemaDocument(
    gatewayContext(event),
    getRouterParam(event, 'uid') ?? '',
    getRouterParam(event, 'sid') ?? '',
  )
  setHeader(event, 'content-type', 'application/json; charset=utf-8')
  setHeader(event, 'x-apex-sha256', schema.sha256)
  setHeader(event, 'x-apex-verified', String(schema.verified))
  setHeader(
    event,
    'content-disposition',
    `attachment; filename="${schema.name.replace(/[^\w.-]+/g, '_')}.json"`,
  )
  return text
})
