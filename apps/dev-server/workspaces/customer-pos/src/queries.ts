import { agg, fn, query, type Accessor, type Row } from '@apex/query'
import { CustomerProfile, CustomerReceipts } from './collections.ts'

export type PaymentMethod = 'M-Pesa' | 'Cash' | 'Card'

const receiptRow = (r: Accessor<Row<typeof CustomerReceipts>>) => ({
  id: r.id,
  receipt_no: r.receipt_no,
  shop_name: r.shop_name,
  shop_terminal: r.shop_terminal,
  order_id: r.order_id,
  payment_method: r.payment_method,
  status: r.status,
  total: r.total,
  total_display: r.total_display,
  item_count: r.item_count,
  lines_json: r.lines_json,
  payload_json: r.payload_json,
  checksum: r.checksum,
  received_at: r.received_at,
})

export const receiptsListQuery = (paymentMethod?: PaymentMethod) => {
  const q = query(CustomerReceipts).select(receiptRow)
  if (paymentMethod) q.filter((r) => r.payment_method.eq(paymentMethod))
  return q.orderBy((r) => r.id.desc()).limit(50).toJSON()
}

export const receiptsSearchQuery = (term: string) =>
  query(CustomerReceipts)
    .select(receiptRow)
    .filter((r) =>
      r.receipt_no.contains(term).or(r.shop_name.contains(term)).or(r.payment_method.contains(term)),
    )
    .orderBy((r) => r.id.desc())
    .limit(50)
    .toJSON()

const receiptTotalsByKind = () =>
  query(CustomerReceipts)
    .select((r) => ({ id: r.id, kind: r.kind, total: r.total }))
    .group({
      by: { kind: (r) => r.kind },
      aggregate: { receipt_count: agg.count((r) => r.id), total_spent: agg.sum((r) => r.total) },
    })
    .select((g) => ({
      kind: g.kind,
      receipt_count: g.receipt_count,
      total_spent: fn('coalesce', g.total_spent, 0),
    }))
    .toJSON()

/** Zero-filled total spent + receipt count over `cust_receipts`. */
export const receiptSummaryQuery = () => ({
  queries: {
    buckets: { '@values': { columns: ['kind'], rows: [['receipt']] } },
    totals: receiptTotalsByKind(),
  },
  collection: { '@ref': 'buckets' },
  select: {
    total_spent: {
      $coalesce: [
        { '@query': { collection: { '@ref': 'totals' }, field: 'total_spent', filter: { kind: { $eq: 'receipt' } } } },
        0,
      ],
    },
    receipt_count: {
      $coalesce: [
        { '@query': { collection: { '@ref': 'totals' }, field: 'receipt_count', filter: { kind: { $eq: 'receipt' } } } },
        0,
      ],
    },
  },
  single: true,
})

export const profileGetQuery = () => ({
  ...query(CustomerProfile)
    .select((p) => ({
      id: p.id,
      full_name: p.full_name,
      phone: p.phone,
      email: p.email,
      loyalty_id: p.loyalty_id,
      city: p.city,
      notes: p.notes,
      updated_at: p.updated_at,
    }))
    .limit(1)
    .toJSON(),
  single: true,
})