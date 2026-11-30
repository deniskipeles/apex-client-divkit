import type { WorkspaceMemoryDb } from '@apex/pos-ui/android-runtime'
import { createOperationRegistry } from '../../../workspaces/apex-kiosk/src/operations.ts'
import { workspaceExistingOps, workspaceStorage } from '../../../workspaces/apex-kiosk/src/storage.ts'

const registries = new WeakMap<WorkspaceMemoryDb, ReturnType<typeof createOperationRegistry>>()

function registryFor(db: WorkspaceMemoryDb) {
  let registry = registries.get(db)
  if (!registry) {
    registry = createOperationRegistry(workspaceStorage(db), workspaceExistingOps(db))
    registries.set(db, registry)
  }
  return registry
}

const asText = (value: unknown): string => (value === null || value === undefined ? '' : String(value))

/**
 * Adapter between the generic `local-db://op/*` dispatcher and the owner/customer
 * operation registry. The registry returns domain results; this maps them onto the
 * `owner.*` / `cust.*` / `product.*` variables the cards read.
 */
export async function dispatchOwnerPosOperation(
  operation: string,
  args: Record<string, unknown>,
  db: WorkspaceMemoryDb,
  variables: Record<string, unknown> = {},
): Promise<{ updates: Record<string, unknown>; data?: unknown } | null> {
  if (!/^(pos|inventory|cust)\./.test(operation)) return null
  const registry = registryFor(db)
  const handler = (registry as unknown as Record<string, (payload: Record<string, unknown>) => Promise<unknown>>)[operation]

  switch (operation) {
    case 'cust.scan_append': {
      const result = (await handler(args)) as {
        accepted: boolean
        collected?: number[]
        total?: number
        reason?: string
      }
      const collected = result.collected?.length ?? 0
      const total = result.total ?? 0
      return {
        data: result,
        updates: {
          'cust.scan_current': collected,
          'cust.scan_total': total,
          'cust.scan_ring_label': `${collected} / ${total}`,
          'cust.scan_state': result.accepted ? 'scanning' : 'error',
          'cust.scan_error_msg': result.reason ?? '',
          'cust.scan_chunks': Array.from({ length: total }, (_, i) => ({
            chunk: String(i + 1),
            collected: result.collected?.includes(i + 1) ?? false,
          })),
        },
      }
    }
    case 'cust.assemble': {
      const result = (await handler(args)) as {
        ok: boolean
        order?: Record<string, unknown>
        reason?: string
      }
      return {
        data: result,
        updates: {
          'cust.scan_state': result.ok ? 'verified' : 'error',
          'cust.scan_error_msg': result.reason ?? '',
          'cust.received_order': result.order ?? {},
        },
      }
    }
    case 'cust.save_order': {
      const result = (await handler(args)) as { ok: boolean; id: string }
      const history = db.query('cust_history', { limit: 100 })
      return {
        data: result,
        updates: {
          'cust.history': history.map((row) => ({
            id: asText(row.id),
            short_id: asText(row.order_id).slice(0, 8),
            meta_line: `${asText(row.shop_name)} · ${asText(row.received_at).slice(0, 10)}`,
            total: asText(row.total),
          })),
          'cust.history_count': history.length,
        },
      }
    }
    case 'cust.scan_reset':
      return {
        updates: {
          'cust.scan_chunks': [],
          'cust.scan_collected': [],
          'cust.scan_corrupt': [],
          'cust.scan_state': 'idle',
          'cust.scan_current': 0,
          'cust.scan_total': 0,
          'cust.scan_ring_label': '0 / 0',
          'cust.scan_error_msg': '',
        },
      }
    case 'cust.open_history_detail': {
      const row = db.query('cust_history', { where: { id: asText(args.id) }, limit: 1 })[0]
      return { updates: { 'cust.detail_order': row ?? {} } }
    }
    default:
      if (!handler) return null
      return { data: await handler(args), updates: {} }
  }
}
