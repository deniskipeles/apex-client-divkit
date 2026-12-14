import {
  createError,
  defineEventHandler,
  getHeader,
  getQuery,
  getRouterParam,
  readMultipartFormData,
  readRawBody,
  setResponseStatus,
} from 'h3'
import { gatewayContext } from '../../../../../utils/context'
import { background } from '../../../../../utils/http'
import { publishSchema } from '../../../../../utils/service'

/**
 * Uploads a plain JSON document.
 *
 * Two shapes, same effect: `multipart/form-data` with a `file` part plus `version`/`name`/
 * `notes` fields (the dashboard), or a raw `application/json` body with `?version=` and
 * optional `?name=` (curl and CI). Nothing is served until the version is verified.
 */
export default defineEventHandler(async (event) => {
  const ctx = gatewayContext(event)
  const uid = getRouterParam(event, 'uid') ?? ''
  const contentType = (getHeader(event, 'content-type') ?? '').toLowerCase()
  const query = getQuery(event)

  let bytes: Uint8Array
  let version: unknown = query.version
  let name: unknown = query.name
  let notes: unknown = query.notes

  if (contentType.includes('multipart/form-data')) {
    const parts = (await readMultipartFormData(event)) ?? []
    const file = parts.find((part) => part.name === 'file' && part.data)
    if (!file) throw createError({ statusCode: 422, statusMessage: 'missing "file" part' })
    bytes = new Uint8Array(file.data)
    const field = (key: string) => parts.find((part) => part.name === key)?.data?.toString('utf8')
    version = field('version') ?? version
    name = field('name') ?? name
    notes = field('notes') ?? notes
  } else {
    const raw = await readRawBody(event, false)
    bytes = raw instanceof Uint8Array ? raw : new TextEncoder().encode(String(raw ?? ''))
  }

  const { schema, notify } = await publishSchema(ctx, uid, { bytes, version, name, notes })
  background(event, notify())
  setResponseStatus(event, 201)
  return schema
})
