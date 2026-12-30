import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
  WorkspaceMemoryDb,
  applyOutputMapping,
  extractActions,
  runActions,
  type DivValue,
} from '@apex/pos-ui/android-runtime'
import { inventory, orderLines, orders, preferences } from '../workspaces/apex-kiosk/src/collections.ts'
import { dispatchWorkspaceUrl } from '../client/src/workspace/toolRuntime'

/**
 * The kiosk's scan flow, driven through the card the device actually renders.
 *
 * A workspace is data, so nothing type-checks the *order* of its actions: the card is the only
 * program that says "read the barcode, resolve it, then land on the view the workspace stored".
 * This walks the shipped POS card's own action lists through the same `runActions` chain the
 * preview uses, with `local-db://` against the workspace's real collections — so a chain that
 * lands on the wrong view, or an add that leaves the ticket behind another tab, fails here
 * instead of on a handset.
 */
const card = JSON.parse(
  readFileSync(
    fileURLToPath(new URL('../client/public/workspaces/client-1-pos/tools/owner_pos.json', import.meta.url)),
    'utf8',
  ),
) as Record<string, unknown>

/** Every node in the card that carries actions, keyed by the log id of one of them. */
function nodesByLogId(root: unknown, out = new Map<string, Record<string, unknown>>()): Map<string, Record<string, unknown>> {
  if (!root || typeof root !== 'object') return out
  if (Array.isArray(root)) {
    for (const item of root) nodesByLogId(item, out)
    return out
  }
  const node = root as Record<string, unknown>
  if (Array.isArray(node.actions)) {
    for (const action of node.actions as Record<string, unknown>[]) {
      const logId = typeof action.log_id === 'string' ? action.log_id : null
      if (logId) out.set(logId, node)
    }
  }
  for (const value of Object.values(node)) nodesByLogId(value, out)
  return out
}

const nodes = nodesByLogId(card)

function chain(logId: string): Record<string, unknown>[] {
  const node = nodes.get(logId)
  if (!node) throw new Error(`the POS card has no node carrying ${logId}`)
  return extractActions(node)
}

const SCANNED_CODE = '0123456789036' // Blueberry Muffin

/**
 * A stand-in for `NativeToolsSuite.executeScan`: the camera is the one thing a test cannot have,
 * so the scanner answers the code it was given. Everything else — the lookup, the ticket, the
 * view switch — is the card's own work.
 */
function scanHost(db: WorkspaceMemoryDb, variables: Record<string, DivValue>) {
  const host = {
    getVariables: () => variables,
    setVariable(name: string, value: DivValue) {
      variables[name] = value
    },
    async dispatchUrl(url: string, payload: unknown) {
      const args = (payload ?? {}) as Record<string, unknown>
      if (url.startsWith('tools://scan/scan')) {
        Object.assign(variables, applyOutputMapping({ raw_value: SCANNED_CODE, status: 'SUCCESS' }, args.output as Record<string, string>))
        return
      }
      const result = await dispatchWorkspaceUrl(url, args, {}, { db })
      Object.assign(variables, result.updates)
    },
  }
  return host
}

const ownerDb = () => new WorkspaceMemoryDb([inventory, orderLines, orders, preferences] as never)

const seedVariables = (): Record<string, DivValue> => ({
  'owner.pos_view': 'quick_items',
  'owner.scan_view': 'cart',
  'owner.pref_scan_view_id': '',
  'owner.scan_state': 'idle',
  'owner.scan_found': false,
  'owner.scan_sku': '',
  'owner.scan_name': '',
  'owner.scan_price': 0,
  'owner.scanned_code': '',
  'owner.pay_method': 'M-Pesa',
  'user.engine_error': '',
  'owner.cart_id': '',
  'owner.cart_items': 0,
  'owner.cart_total': '0.00',
  'owner.cart_lines_json': '[]',
  'owner.sale_status': 'Ready for checkout',
})

async function run(actions: Record<string, unknown>[], db: WorkspaceMemoryDb, variables: Record<string, DivValue>) {
  const host = scanHost(db, variables)
  await runActions(
    actions.map((node) => ({ node, row: undefined as never })),
    host,
  )
  return variables
}

describe('kiosk scan flow (owner_pos card)', () => {
  it('reads the barcode, resolves it and lands on the stored view', async () => {
    const db = ownerDb()
    const vars = await run(chain('pos_scan_barcode'), db, seedVariables())

    expect(vars['owner.scan_state']).toBe('found')
    expect(vars['owner.scan_sku']).toBe('MUF-01')
    // `preferences.scan_view` seeds to `cart`, so the scan lands on the ticket.
    expect(vars['owner.pos_view']).toBe('cart')
  })

  it('stores the landing view in the workspace database, not in a card variable', async () => {
    const db = ownerDb()
    const vars = seedVariables()

    await run(chain('scan_settings_quick_view'), db, vars)
    expect(vars['owner.scan_view']).toBe('quick_items')

    const stored = db.query('preferences', { where: { key: 'scan_view' } })
    expect(stored[0]?.value).toBe('quick_items')

    // The next scan reads it back — from a card that seeded the other value — and lands where
    // the operator chose, not one scan late.
    const afterScan = await run(chain('pos_scan_barcode'), db, seedVariables())
    expect(afterScan['owner.pos_view']).toBe('quick_items')
  })

  it('adds the scanned item and shows the ticket', async () => {
    const db = ownerDb()
    const vars = await run(chain('pos_scan_barcode'), db, seedVariables())

    await run(chain('cart_scan_add_line'), db, vars)

    expect(vars['owner.cart_items']).toBe(1)
    expect(String(vars['owner.cart_lines_json'])).toContain('"sku":"MUF-01"')
    expect(vars['owner.sale_status']).toBe('Added Blueberry Muffin')
    // The banner is cleared, and the operator is looking at the line they just added.
    expect(vars['owner.scan_state']).toBe('idle')
    expect(vars['owner.pos_view']).toBe('cart')

    const lines = db.query('order_lines', { where: { order_id: String(vars['owner.cart_id']) } })
    expect(lines).toHaveLength(1)
  })
})
