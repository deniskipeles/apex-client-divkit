import { describe, expect, it } from 'vitest'
import { WorkspaceMemoryDb } from '@apex/pos-ui/android-runtime'
import { collections } from '../../../workspaces/apex-kiosk/src/collections.ts'
import { buildDeterministicQrChunks } from '../../../workspaces/apex-kiosk/src/operations.ts'
import { dispatchOwnerPosOperation } from './ownerPosOps.ts'

const db = () => new WorkspaceMemoryDb(collections as never)

const order = {
  id: 'order_42',
  shop_name: 'APEX Market',
  shop_terminal: 'Register',
  items: [{ sku: 'TEA-01', name: 'Green tea', qty: 1, unit_cents: 350 }],
  total_cents: 350,
}

describe('owner-pos operation adapter', () => {
  it('resolves a scanned code to the seeded product', async () => {
    const result = await dispatchOwnerPosOperation('inventory.scan_resolve', { raw: 'TEA-01' }, db())
    expect(result).not.toBeNull()
    expect((result!.data as { ok: boolean }).ok).toBe(true)
  })

  it('collects and assembles the QR chunks back into an order', async () => {
    const database = db()
    const { chunks, checksum } = buildDeterministicQrChunks(order)

    for (const chunk of chunks) {
      const scanned = await dispatchOwnerPosOperation('cust.scan_append', { chunk_string: chunk }, database)
      expect(scanned).not.toBeNull()
      expect(scanned!.updates['cust.scan_state']).toBe('scanning')
    }

    const assembled = await dispatchOwnerPosOperation('cust.assemble', {}, database)
    expect(assembled).not.toBeNull()
    expect(assembled!.updates['cust.scan_state']).toBe('verified')
    const received = assembled!.updates['cust.received_order'] as { checksum: string; id: string }
    expect(received.id).toBe(order.id)
    expect(received.checksum).toBe(checksum)
  })

  it('refuses a chunk that is not part of the transfer envelope', async () => {
    const result = await dispatchOwnerPosOperation(
      'cust.scan_append',
      { chunk_string: 'not-a-chunk' },
      db(),
    )
    expect(result!.updates['cust.scan_state']).toBe('error')
    expect(String(result!.updates['cust.scan_error_msg'])).toContain('Unrecognized QR format')
  })

  it('ignores an operation outside the owner/customer families', async () => {
    expect(await dispatchOwnerPosOperation('db.insert', {}, db())).toBeNull()
  })
})
