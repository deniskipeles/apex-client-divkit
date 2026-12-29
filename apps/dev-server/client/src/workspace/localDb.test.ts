import { describe, expect, it } from 'vitest'
import { WorkspaceMemoryDb, isV2Query } from '@apex/pos-ui/android-runtime'
import { dispatchWorkspaceUrl } from './toolRuntime'
import { inventory, orderLines, orders } from '../../../workspaces/apex-kiosk/src/collections.ts'
import { salesLedgerActions } from '../../../workspaces/apex-kiosk/src/cards/sales-history-card.ts'
import {
  inventoryByStock,
  inventoryList,
  inventoryLowCount,
  inventorySearch,
  inventoryStockValue,
  paymentMethodTotal,
  paymentTotalsQuery,
  salesList,
} from '../../../workspaces/apex-kiosk/src/queries.ts'

/** A handoff ledger for the doc-transfer flow; no workspace ships it. */
const custHistory = {
  name: 'cust_history',
  schema: {
    fields: {
      shop_terminal: { type: 'string', required: true },
      shop_name: { type: 'string', required: true },
      order_id: { type: 'string', required: true },
      payload_json: { type: 'string', required: true },
      checksum: { type: 'string' },
      item_count: { type: 'number', min: 0 },
      total: { type: 'string' },
      received_at: { type: 'string' },
    },
  },
  seed: [],
}

const ownerDb = () => new WorkspaceMemoryDb([inventory, orderLines, orders] as never)

async function run(db: WorkspaceMemoryDb, url: string, payload: Record<string, unknown>) {
  return dispatchWorkspaceUrl(url, payload, {}, { db })
}

describe('local-db:// owner-pos flow', () => {
  it('creates an order, adds lines and keeps the roll-ups in step', async () => {
    const db = ownerDb()

    const created = await run(db, 'local-db://op/db.upsert', {
      collection: 'orders',
      data: { status: 'draft', shop_terminal: 'POS-001' },
      output: { id: 'user.order_id', status: 'user.order_status', item_count: 'user.order_item_count', total_display: 'user.order_total' },
    })
    expect(created.status).toBe('ok')
    const orderId = String(created.updates['user.order_id'])
    expect(orderId).not.toBe('')
    expect(created.updates['user.order_status']).toBe('draft')
    expect(created.updates['user.order_item_count']).toBe(0)
    expect(created.updates['user.order_total']).toBe('0.00')

    const added = await run(db, 'local-db://op/db.append_child', {
      collection: 'order_lines',
      parent_id: orderId,
      data: { sku: 'LAT-01', item_name: 'Latte', unit_price: 4.5, quantity: 2 },
      output: {
        child_id: 'user.order_line_id',
        item_count: 'user.order_item_count',
        total: 'user.order_total_value',
        total_display: 'user.order_total',
        lines_json: 'user.order_lines',
      },
    })
    expect(added.status).toBe('ok')
    expect(added.updates['user.order_item_count']).toBe(1)
    expect(added.updates['user.order_total_value']).toBe(9)
    expect(added.updates['user.order_total']).toBe('9.00')
    const lines = JSON.parse(String(added.updates['user.order_lines'])) as Array<Record<string, unknown>>
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatchObject({ sku: 'LAT-01', quantity: 2, line_total_display: '9.00' })

    const merged = await run(db, 'local-db://op/db.append_child', {
      collection: 'order_lines',
      parent_id: orderId,
      data: { sku: 'LAT-01', item_name: 'Latte', unit_price: 4.5, quantity: 1 },
      output: { item_count: 'user.order_item_count', total: 'user.order_total_value' },
    })
    expect(merged.updates['user.order_item_count']).toBe(1)
    expect(merged.updates['user.order_total_value']).toBe(13.5)
  })

  it('refuses more than the stock on hand', async () => {
    const db = ownerDb()
    const created = await run(db, 'local-db://op/db.upsert', {
      collection: 'orders',
      data: { status: 'draft' },
      output: { id: 'user.order_id' },
    })
    const report = await run(db, 'local-db://op/db.append_child', {
      collection: 'order_lines',
      parent_id: String(created.updates['user.order_id']),
      data: { sku: 'LAT-01', item_name: 'Latte', unit_price: 4.5, quantity: 999 },
    })
    expect(report.status).toBe('failed')
    expect(report.message).toBe('Only 24 left — quantity unchanged')
    expect(report.updates['user.engine_error']).toBe('Only 24 left — quantity unchanged')
  })

  it('applies the balance rule inside db.commit and refuses a second commit', async () => {
    const db = ownerDb()
    const stock = () =>
      (db.query('inventory', { where: { sku: 'LAT-01' }, limit: 1 })[0] as Record<string, unknown>).stock
    expect(stock()).toBe(24)

    const created = await run(db, 'local-db://op/db.upsert', {
      collection: 'orders',
      data: { status: 'draft' },
      output: { id: 'user.order_id' },
    })
    const orderId = String(created.updates['user.order_id'])
    await run(db, 'local-db://op/db.append_child', {
      collection: 'order_lines',
      parent_id: orderId,
      data: { sku: 'LAT-01', item_name: 'Latte', unit_price: 4.5, quantity: 3 },
    })
    // Appending checks the rule but never moves the balance.
    expect(stock()).toBe(24)

    const committed = await run(db, 'local-db://op/db.commit', { collection: 'orders', id: orderId })
    expect(committed.status).toBe('ok')
    expect(stock()).toBe(21)

    // `editable_status: ['draft']` blocks the second commit, so the balance cannot move twice.
    const again = await run(db, 'local-db://op/db.commit', { collection: 'orders', id: orderId })
    expect(again.status).toBe('failed')
    expect(again.message).toBe('This record is submitted and can no longer change')
    expect(stock()).toBe(21)
  })

  it('rolls back every balance when a later line breaks the rule', async () => {
    const db = ownerDb()
    const stock = (sku: string) =>
      (db.query('inventory', { where: { sku }, limit: 1 })[0] as Record<string, unknown>).stock
    // Pump one sku below the quantity the cart asks for *after* the write check ran, so only the
    // commit-time rule can catch it — the same shape as two lines where the second is stale.
    const created = await run(db, 'local-db://op/db.upsert', {
      collection: 'orders',
      data: { status: 'draft' },
      output: { id: 'user.order_id' },
    })
    const orderId = String(created.updates['user.order_id'])
    for (const sku of ['LAT-01', 'TEA-01']) {
      await run(db, 'local-db://op/db.append_child', {
        collection: 'order_lines',
        parent_id: orderId,
        data: { sku, item_name: sku, unit_price: 4.5, quantity: 2 },
      })
    }
    // Ran out between cart and confirm: only the commit-time rule can catch this now.
    const teaId = String(db.query('inventory', { where: { sku: 'TEA-01' }, limit: 1 })[0]?.id)
    db.updateRecord('inventory', teaId, { stock: 1 })

    const before = { late: stock('LAT-01'), tea: stock('TEA-01') }
    const committed = await run(db, 'local-db://op/db.commit', { collection: 'orders', id: orderId })
    expect(committed.status).toBe('failed')
    expect(committed.message).toBe('Only 1 left — quantity unchanged')
    // Line #1's sku was already valid, and the preview validates every delta before writing.
    expect(stock('LAT-01')).toBe(before.late)
    expect(stock('TEA-01')).toBe(before.tea)
  })

  it('queries orders as JSON for a json_list', async () => {
    const db = ownerDb()
    const created = await run(db, 'local-db://op/db.upsert', {
      collection: 'orders',
      data: { status: 'draft', shop_terminal: 'POS-001' },
      output: { id: 'user.order_id' },
    })
    const orderId = String(created.updates['user.order_id'])
    await run(db, 'local-db://op/db.append_child', {
      collection: 'order_lines',
      parent_id: orderId,
      data: { sku: 'LAT-01', item_name: 'Latte', unit_price: 4.5, quantity: 2 },
    })

    const listed = await run(db, 'local-db://op/db.query', {
      collection: 'orders',
      where: { status: 'draft' },
      sort: '-created',
      limit: 20,
      output: { _json: 'user.orders_json', _count: 'user.orders_count', id: 'user.order_ids' },
    })
    expect(listed.status).toBe('ok')
    expect(listed.updates['user.orders_count']).toBe(1)
    expect(listed.updates['user.order_ids']).toEqual([orderId])
    const rows = JSON.parse(String(listed.updates['user.orders_json'])) as Array<Record<string, unknown>>
    expect(rows[0]).toMatchObject({ id: orderId, status: 'draft', item_count: 1, total: 9 })
    expect(JSON.parse(String(rows[0].lines_json))).toHaveLength(1)
  })
})

describe('local-db:// customer handoff flow', () => {
  it('accumulates chunks, decodes the transfer and stores the receipt', async () => {
    // The demo seeds receipts; the flow test starts empty so only the inserted row is counted.
    const db = new WorkspaceMemoryDb([inventory, orderLines, orders, { ...custHistory, seed: [] }] as never)

    const created = await run(db, 'local-db://op/db.upsert', {
      collection: 'orders',
      data: { status: 'draft', shop_name: 'APEX Market', shop_terminal: 'POS-001' },
      output: { id: 'owner.cart_id' },
    })
    const orderId = String(created.updates['owner.cart_id'])
    await run(db, 'local-db://op/db.append_child', {
      collection: 'order_lines',
      parent_id: orderId,
      data: { sku: 'LAT-01', item_name: 'Latte', unit_price: 4.5, quantity: 2 },
    })
    const committed = await run(db, 'local-db://op/db.commit', {
      collection: 'orders',
      id: orderId,
      output: { status: 'owner.qr_status', item_count: 'owner.qr_items', total: 'owner.qr_total_value' },
    })
    expect(committed.updates['owner.qr_items']).toBe(1)

    const packed = await run(db, 'local-db://op/doc.pack', {
      collection: 'orders',
      id: orderId,
      chunk_bytes: 500,
      output: { chunks_json: 'owner.qr_chunks', chunk_count: 'owner.qr_total' },
    })
    expect(packed.status).toBe('ok')
    const chunks = JSON.parse(String(packed.updates['owner.qr_chunks'])) as string[]
    expect(chunks.length).toBeGreaterThan(0)

    let state = '[]'
    for (const chunk of chunks) {
      const appended = await run(db, 'local-db://op/doc.append', {
        chunks_json: state,
        chunk,
        output: { reason: 'cust.scan_reason', chunks_json: 'cust.scan_chunks_json', chunk_count: 'cust.scan_count' },
      })
      expect(appended.status).toBe('ok')
      state = String(appended.updates['cust.scan_chunks_json'])
    }
    expect(JSON.parse(state)).toHaveLength(chunks.length)

    const corrupt = await run(db, 'local-db://op/doc.append', {
      chunks_json: state,
      chunk: 'AX1|1|2|A1B2|~~~BAD~~~',
      output: { reason: 'cust.scan_reason' },
    })
    expect(corrupt.updates['cust.scan_reason']).not.toBe('')

    const unpacked = await run(db, 'local-db://op/doc.unpack', {
      chunks_json: state,
      output: {
        reason: 'cust.received_reason',
        payload_json: 'cust.received_payload',
        id: 'cust.received_order_id',
        shop_name: 'cust.received_shop',
        shop_terminal: 'cust.received_terminal',
        total: 'cust.received_total',
        item_count: 'cust.received_items',
      },
    })
    expect(unpacked.status).toBe('ok')
    expect(unpacked.updates['cust.received_reason']).toBe('')
    expect(unpacked.updates['cust.received_order_id']).toBe(orderId)
    expect(unpacked.updates['cust.received_shop']).toBe('APEX Market')
    expect(unpacked.updates['cust.received_terminal']).toBe('POS-001')
    expect(unpacked.updates['cust.received_items']).toBe(2)
    expect(unpacked.updates['cust.received_total']).toBe(9)

    // The payload keys the child array by `canonical.child` (`order_lines`), not by the
    // receipt-shaped name `lines`; an unmapped column leaves the receipt with no line items.
    const lines = await run(db, 'local-db://op/doc.unpack', {
      chunks_json: state,
      output: { order_lines: 'cust.received_lines' },
    })
    const received = JSON.parse(String(lines.updates['cust.received_lines'])) as Array<Record<string, unknown>>
    expect(received).toHaveLength(1)
    expect(received[0]).toMatchObject({ sku: 'LAT-01', item_name: 'Latte' })

    const saved = await run(db, 'local-db://op/db.insert', {
      collection: 'cust_history',
      data: {
        shop_terminal: String(unpacked.updates['cust.received_terminal']),
        shop_name: String(unpacked.updates['cust.received_shop']),
        order_id: String(unpacked.updates['cust.received_order_id']),
        payload_json: String(unpacked.updates['cust.received_payload']),
        item_count: unpacked.updates['cust.received_items'],
        total: unpacked.updates['cust.received_total'],
        received_at: '2026-11-27 10:00',
      },
      output: { id: 'cust.saved_id' },
    })
    expect(saved.status).toBe('ok')
    const receiptId = String(saved.updates['cust.saved_id'])
    expect(receiptId).not.toBe('')

    const history = await run(db, 'local-db://op/db.query', {
      table: 'cust_history',
      limit: 50,
      json_list_var: 'cust.history',
      output: { _count: 'cust.history_count' },
    })
    expect(history.updates['cust.history_count']).toBe(1)

    const detail = await run(db, 'local-db://op/db.query_one', {
      collection: 'cust_history',
      where: [{ field: 'id', op: '=', value: receiptId }],
      output: { order_id: 'cust.detail_order_id', total: 'cust.detail_total', received_at: 'cust.detail_received' },
    })
    expect(detail.updates['cust.detail_order_id']).toBe(orderId)
    expect(detail.updates['cust.detail_total']).toBe(9)
    expect(detail.updates['cust.detail_received']).toBe('2026-11-27 10:00')
  })
})

describe('local-db:// owner-pos v2 queries', () => {
  it('lists the catalog through the v2 compiler, in name order', async () => {
    const result = await run(ownerDb(), 'local-db://op/db.query', {
      ...inventoryList(50),
      output: { _json: 'owner.catalog_json', _count: 'owner.catalog_count' },
    })

    expect(result.status).toBe('ok')
    expect(result.updates['owner.catalog_count']).toBe(5)
    const rows = JSON.parse(String(result.updates['owner.catalog_json'])) as Array<Record<string, unknown>>
    expect(rows.map((row) => row.name)).toEqual([
      'Blueberry Muffin',
      'Croissant',
      'Green Tea',
      'Latte',
      'Mineral Water',
    ])
    expect(rows[0]).toMatchObject({ sku: 'MUF-01', price: 2.8, stock: 8 })
    expect(rows[0].photo_url).toBeTruthy()
  })

  it('narrows by stock band and counts the low rows', async () => {
    const db = ownerDb()
    const low = await run(db, 'local-db://op/db.query', {
      ...inventoryByStock('low', 100),
      output: { _json: 'owner.inventory_json', _count: 'owner.inventory_count' },
    })
    expect(low.updates['owner.inventory_count']).toBe(1)
    expect(JSON.parse(String(low.updates['owner.inventory_json']))).toMatchObject([{ sku: 'CRO-01' }])

    const healthy = await run(db, 'local-db://op/db.query', {
      ...inventoryByStock('healthy', 100),
      output: { _json: 'owner.inventory_json' },
    })
    expect(JSON.parse(String(healthy.updates['owner.inventory_json']))).toHaveLength(4)

    const counted = await run(db, 'local-db://op/db.query', {
      ...inventoryLowCount(),
      output: { _count: 'owner.inv_low_count' },
    })
    expect(counted.updates['owner.inv_low_count']).toBe(1)
  })

  it('matches a search term against name, sku and barcode', async () => {
    const search = await run(ownerDb(), 'local-db://op/db.query', {
      ...inventorySearch('lat', 100),
      output: { _json: 'owner.inventory_json' },
    })
    const rows = JSON.parse(String(search.updates['owner.inventory_json'])) as Array<Record<string, unknown>>
    expect(rows.map((row) => row.sku)).toEqual(['LAT-01'])

    const byBarcode = await run(ownerDb(), 'local-db://op/db.query', {
      ...inventorySearch('0123456789043', 100),
      output: { _json: 'owner.inventory_json' },
    })
    expect(JSON.parse(String(byBarcode.updates['owner.inventory_json']))).toMatchObject([{ sku: 'WAT-01' }])
  })

  it('lists the committed ledger and filters it by payment method', async () => {
    const all = await run(ownerDb(), 'local-db://op/db.query', {
      ...salesList(),
      output: { _json: 'owner.sales_json', _count: 'owner.sales_count' },
    })
    expect(all.updates['owner.sales_count']).toBe(4)
    const rows = JSON.parse(String(all.updates['owner.sales_json'])) as Array<Record<string, unknown>>
    expect(rows.map((row) => row.receipt_no)).toEqual(['#RCP-1004', '#RCP-1003', '#RCP-1002', '#RCP-1001'])
    expect(rows[0]).toMatchObject({ total_display: '3.60', item_count: 1, status: 'void' })

    const cash = await run(ownerDb(), 'local-db://op/db.query', {
      ...salesList('Cash'),
      output: { _json: 'owner.sales_json' },
    })
    expect(JSON.parse(String(cash.updates['owner.sales_json']))).toMatchObject([{ receipt_no: '#RCP-1004' }])
  })

  // Opening Sales re-reads the whole ledger. `owner.pay_filter` is a workspace variable, so it
  // still holds the pill the operator tapped before the charge: with the chip left on M-Pesa the
  // screen read "PAYMENT FILTER: M-Pesa" and "4 receipts" over a list holding the cash and card
  // ones as well — a filtered view reporting a count no filter produced.
  it('reloads the ledger with the chip it clears', async () => {
    const db = ownerDb()
    let chip = 'M-Pesa'
    let rows: Array<Record<string, unknown>> = []

    for (const action of salesLedgerActions('sales_tab_open') as Array<Record<string, any>>) {
      if (action.typed?.variable_name === 'owner.pay_filter') {
        chip = String(action.typed.value.value)
        continue
      }
      const result = await run(db, String(action.url), action.payload as Record<string, unknown>)
      rows = JSON.parse(String(result.updates['owner.sales_json']))
      expect(result.updates['owner.sales_count']).toBe(rows.length)
    }

    expect(chip).toBe('All')
    expect(rows.map((row) => row.payment_method).sort()).toEqual(['Card', 'Cash', 'M-Pesa', 'M-Pesa'])
  })

  it('removes a line by the key append_child merges on', async () => {
    const db = ownerDb()
    const created = await run(db, 'local-db://op/db.upsert', {
      collection: 'orders',
      data: { status: 'draft' },
      output: { id: 'user.order_id' },
    })
    const orderId = String(created.updates['user.order_id'])
    await run(db, 'local-db://op/db.append_child', {
      collection: 'order_lines',
      parent_id: orderId,
      data: { sku: 'LAT-01', item_name: 'Latte', unit_price: 4.5, quantity: 2 },
    })

    // A catalogue row knows the sku, not the child's row id.
    const removed = await run(db, 'local-db://op/db.remove_child', {
      collection: 'order_lines',
      parent_id: orderId,
      data: { sku: 'LAT-01' },
      output: { item_count: 'owner.cart_items', lines_json: 'owner.cart_lines_json' },
    })
    expect(removed.status).toBe('ok')
    expect(removed.updates['owner.cart_items']).toBe(0)
    expect(JSON.parse(String(removed.updates['owner.cart_lines_json']))).toEqual([])

    const again = await run(db, 'local-db://op/db.remove_child', {
      collection: 'order_lines',
      parent_id: orderId,
      data: { sku: 'LAT-01' },
    })
    expect(again.status).toBe('failed')
  })

  it('totals paid orders per payment method', async () => {
    const result = await run(ownerDb(), 'local-db://op/db.query', {
      ...paymentTotalsQuery(),
      output: { _json: 'owner.paytotals_json', _count: 'owner.paytotals_count' },
    })
    expect(result.status).toBe('ok')
    const rows = JSON.parse(String(result.updates['owner.paytotals_json'])) as Array<Record<string, unknown>>
    const byMethod = Object.fromEntries(rows.map((row) => [row.method, row]))
    // Only paid orders count: #RCP-1003 is `submitted` and #RCP-1004 is `void`.
    expect(Object.keys(byMethod).sort()).toEqual(['Card', 'M-Pesa'])
    expect(byMethod['M-Pesa']).toMatchObject({ order_count: 1, total: 12.4 })
    expect(byMethod['Card']).toMatchObject({ order_count: 1, total: 7.2 })
  })

  it('answers one settled total per method, zero-filled', async () => {
    // The Sales footer runs one of these per tile; a method that took no money must still answer
    // a row, or its tile would keep the seed and never show the real figure.
    const db = ownerDb()
    const keys = { 'M-Pesa': 'mpesa', Cash: 'cash', Card: 'card' } as const
    const tile = async (method: keyof typeof keys) => {
      const key = keys[method]
      const result = await run(db, 'local-db://op/db.query', {
        ...paymentMethodTotal(method),
        output: { total: `owner.total_${key}`, order_count: `owner.count_${key}` },
      })
      expect(result.status).toBe('ok')
      return { total: result.updates[`owner.total_${key}`], count: result.updates[`owner.count_${key}`] }
    }

    expect(await tile('M-Pesa')).toEqual({ total: 12.4, count: 1 })
    expect(await tile('Card')).toEqual({ total: 7.2, count: 1 })
    expect(await tile('Cash')).toEqual({ total: 0, count: 0 })
  })

  it('keeps the group-less roll-up on the v1 projection', () => {
    // v2 needs a `groupBy` for every aggregate, and no column is constant across the rows a
    // grand total spans, so the stock value stays on the v1 `fn: 'sum'` projection.
    expect(isV2Query(inventoryStockValue)).toBe(false)
  })

  it('sums a raw SQL projection over the whole collection', async () => {
    const result = await run(ownerDb(), 'local-db://op/db.query', {
      ...inventoryStockValue,
      output: { stock_value: 'owner.inv_total_value' },
    })

    expect(result.status).toBe('ok')
    expect(Number(result.updates['owner.inv_total_value'])).toBeCloseTo(255.2, 2)
  })
})
