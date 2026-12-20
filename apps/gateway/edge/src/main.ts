/**
 * The ApexKit edge function that replaces the Nitro gateway.
 *
 * Deployed by `scripts/deploy.mjs` as the `gateway` script and reached at
 * `<origin>/api/v1/run/gateway/<path>`: the handset's `GATEWAY_URL` is
 * `<origin>/api/v1/run/gateway/api/workspaces`, and the dashboard's API base is
 * `<origin>/api/v1/run/gateway`.
 */
import { APEXW_WASM } from './generated/apexw-wasm'
import { createContext } from './context'
import { handle, toReply } from './router'
import { sealerFrom } from './wasm'
import { bearer } from './session'

const SCRIPT_NAME = 'gateway'

function originOf(url: string, headers: { get(name: string): string | null }): string {
  const parsed = new URL(url)
  const proto = headers.get('x-forwarded-proto')?.split(',')[0].trim() || parsed.protocol.replace(':', '')
  const host = headers.get('x-forwarded-host') ?? headers.get('host') ?? parsed.host
  return `${proto}://${host}`
}

export default async function (req: {
  url: string
  method: string
  headers: { get(name: string): string | null }
  auth?: { id?: unknown; email?: unknown; role?: unknown } | null
}) {
  const sealer = await sealerFrom(APEXW_WASM)
  const ctx = await createContext({
    scriptName: SCRIPT_NAME,
    origin: originOf(req.url, req.headers),
    sealer,
    token: bearer(req) || undefined,
  })

  try {
    const reply = await handle(ctx, req as never)
    return new Response(reply.body as never, { status: reply.status, headers: reply.headers })
  } catch (error) {
    const reply = toReply(error)
    return new Response(reply.body as never, { status: reply.status, headers: reply.headers })
  }
}
