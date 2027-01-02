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
const UNKNOWN_CODE = '0000000000000'

/** The scan is the one thing a test cannot do, so the injected answer is what it "reads". */
let nextScan = SCANNED_CODE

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
        Object.assign(
          variables,
          applyOutputMapping({ raw_value: nextScan, status: 'SUCCESS' }, args.output as Record<string, string>),
        )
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
  'owner.scan_add': 'auto',
  'owner.pref_scan_add_id': '',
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
  it('adds a hit straight to the ticket in auto mode, with no second tap', async () => {
    nextScan = SCANNED_CODE
    const db = ownerDb()
    const vars = await run(chain('pos_scan_barcode'), db, seedVariables())

    expect(vars['owner.cart_items']).toBe(1)
    expect(String(vars['owner.cart_lines_json'])).toContain('"sku":"MUF-01"')
    expect(vars['owner.sale_status']).toBe('Added Blueberry Muffin')
    expect(vars['owner.pos_view']).toBe('cart')
    expect(vars['owner.scan_state']).toBe('idle')
    expect(vars['user.engine_error']).toBe('')
    expect(db.query('order_lines')).toHaveLength(1)
  })

  it('adds a second item on a second scan in the same session', async () => {
    // The first add leaves a draft order and a line behind; the second scan must append to that
    // ticket rather than decide it already has one and stop.
    nextScan = SCANNED_CODE
    const db = ownerDb()
    const vars = await run(chain('pos_scan_barcode'), db, seedVariables())
    expect(vars['owner.cart_items']).toBe(1)

    nextScan = '0123456789043'
    await run(chain('pos_scan_barcode'), db, vars)
    expect(vars['owner.cart_items']).toBe(2)
    expect(db.query('order_lines')).toHaveLength(2)
    expect(vars['user.engine_error']).toBe('')
  })

  it('writes nothing on a miss, and leaves the banner to explain it', async () => {
    nextScan = UNKNOWN_CODE
    const db = ownerDb()
    const vars = await run(chain('pos_scan_barcode'), db, seedVariables())

    expect(vars['owner.cart_items']).toBe(0)
    expect(db.query('order_lines')).toHaveLength(0)
    expect(vars['owner.scan_state']).toBe('missing')
    expect(vars['owner.sale_status']).toBe('No match for 0000000000000')
    expect(vars['user.engine_error']).toBe('')
  })

  it('waits on the banner in manual mode, then adds from it', async () => {
    nextScan = SCANNED_CODE
    const db = ownerDb()
    const vars = seedVariables()
    // The workspace setting is the database row, which is what the scan reads.
    await run(chain('scan_settings_manual_set'), db, vars)

    await run(chain('pos_scan_barcode'), db, vars)
    expect(vars['owner.cart_items']).toBe(0)
    expect(vars['owner.scan_state']).toBe('found')

    await run(chain('cart_scan_add_append'), db, vars)
    expect(vars['owner.cart_items']).toBe(1)
    expect(db.query('order_lines')).toHaveLength(1)
  })

  it('reads the barcode, resolves it and lands on the stored view', async () => {
    const db = ownerDb()
    const vars = await run(chain('pos_scan_barcode'), db, seedVariables())

    // The scan resolved the code, and auto mode consumed the banner by adding the line.
    expect(vars['owner.scan_sku']).toBe('MUF-01')
    expect(vars['owner.scan_state']).toBe('idle')
    // `preferences.scan_view` seeds to `cart`, so the scan lands on the ticket.
    expect(vars['owner.pos_view']).toBe('cart')
  })

  it('stores the landing view in the workspace database, not in a card variable', async () => {
    const db = ownerDb()
    const vars = seedVariables()

    await run(chain('scan_settings_quick_set'), db, vars)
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

    await run(chain('cart_scan_add_append'), db, vars)

    expect(vars['owner.cart_items']).toBe(1)
    expect(String(vars['owner.cart_lines_json'])).toContain('"sku":"MUF-01"')
    expect(vars['owner.sale_status']).toBe('Added Blueberry Muffin')
    // The banner is cleared, and the operator is looking at the line they just added.
    expect(vars['owner.scan_state']).toBe('idle')
    expect(vars['owner.pos_view']).toBe('cart')

    const lines = db.query('order_lines', { where: { order_id: String(vars['owner.cart_id']) } })
    expect(lines).toHaveLength(1)
  })

  it('guards the auto-add in the payload, not with DivKit is_enabled', () => {
    // DivKit evaluates `is_enabled` before the host handler, so a guard on `owner.scan_found`
    // (written by the lookup earlier in this chain) is still false and the action is dropped.
    // The guard has to ride in the payload, which the engine resolves at dispatch time.
    const remote = chain('pos_scan_barcode').filter(
      (action) => String(action.log_id ?? '').startsWith('pos_scan_auto_') && typeof action.url === 'string',
    )
    expect(remote.map((action) => action.log_id)).toEqual(['pos_scan_auto_upsert', 'pos_scan_auto_append'])
    for (const action of remote) {
      expect(action.is_enabled).toBeUndefined()
      expect((action.payload as Record<string, unknown>).when).toBe(
        "@{owner.scan_found && owner.scan_add == 'auto'}",
      )
    }
  })

  it('answers a false payload guard without running the op', async () => {
    const db = ownerDb()
    const report = await dispatchWorkspaceUrl(
      'local-db://op/db.append_child',
      { when: false, collection: 'order_lines', parent_id: '', data: { sku: 'MUF-01' } },
      {},
      { db },
    )
    expect(report.status).toBe('skipped')
    expect(db.query('order_lines')).toHaveLength(0)
  })
})
