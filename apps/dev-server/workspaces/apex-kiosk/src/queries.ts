import { agg, fn, query, type Accessor, type Row } from '@apex/query'
import { Inventory, Orders } from './collections.ts'

/**
 * The kiosk's read queries, as ApexQuery v2 documents.
 *
 * A card action spreads one of these into `payload` and adds its own `output` map. Every
 * document carries an explicit `select`, which is also what marks the payload as v2: the
 * engine dispatches on presence, so a document without a `select` object would take the v1
 * path and ignore `orderBy`.
 */

export type PaymentMethod = 'M-Pesa' | 'Cash' | 'Card'

/** The columns an inventory/catalog row renders: tile, price, stock badge and the row id. */
const inventoryRow = (o: Accessor<Row<typeof Inventory>>) => ({
  id: o.id,
  name: o.name,
  sku: o.sku,
  price: o.price,
  stock: o.stock,
  photo_url: o.photo_url,
})

/** Alphabetical inventory page — the catalog list and the inventory list share it. */
export const inventoryList = (limit: number) =>
  query(Inventory)
    .select(inventoryRow)
    .orderBy((o) => o.name.asc())
    .limit(limit)
    .toJSON()

/** Name / SKU / barcode contains-match. `term` is a card expression (`@{owner.pos_search}`). */
export const inventorySearch = (term: string, limit: number) =>
  query(Inventory)
    .select(inventoryRow)
    .filter((o) => o.name.contains(term).or(o.sku.contains(term)).or(o.barcode.contains(term)))
    .orderBy((o) => o.name.asc())
    .limit(limit)
    .toJSON()

/** The stock pill: `low` is at or below 5, `healthy` above it. */
export const inventoryByStock = (band: 'low' | 'healthy', limit: number) =>
  query(Inventory)
    .select(inventoryRow)
    .filter((o) => (band === 'low' ? o.stock.lte(5) : o.stock.gt(5)))
    .orderBy((o) => o.name.asc())
    .limit(limit)
    .toJSON()

/** Count of low/out-of-stock rows; the card reads `output._count`. */
export const inventoryLowCount = () =>
  query(Inventory)
    .select((o) => ({ id: o.id }))
    .filter((o) => o.stock.lte(5))
    .limit(100)
    .toJSON()

/**
 * The sales ledger: everything committed (never a draft), newest first, optionally narrowed to
 * one payment method. Only the columns the receipt row renders are projected.
 */
export const salesList = (paymentMethod?: PaymentMethod) =>
  query(Orders)
    .select((o) => ({
      id: o.id,
      receipt_no: o.receipt_no,
      created_at: o.created_at,
      payment_method: o.payment_method,
      total_display: o.total_display,
      item_count: o.item_count,
      status: o.status,
    }))
    .filter((o) =>
      paymentMethod ? o.status.ne('draft').and(o.payment_method.eq(paymentMethod)) : o.status.ne('draft'),
    )
    .orderBy((o) => o.id.desc())
    .limit(50)
    .toJSON()

/**
 * Stock value roll-up. Stays on the v1 projection: v2's aggregate needs a `groupBy`, and there
 * is no column to group a grand total by.
 */
export const inventoryStockValue = {
  collection: 'inventory',
  select: [
    {
      expr: "json_extract(records.data, '$.price') * json_extract(records.data, '$.stock')",
      fn: 'sum',
      as: 'stock_value',
    },
  ],
  single: true,
}

/**
 * Paid totals per payment method — the aggregation the per-method footer reads.
 *
 * `total` is coalesced because `SUM` over no rows is `NULL`, which would render as an empty
 * chip instead of `KES 0`. A method with no paid orders has no row at all.
 */
export const paymentTotalsQuery = () =>
  query(Orders)
    .select((o) => ({ id: o.id, payment_method: o.payment_method, total: o.total }))
    .filter((o) => o.status.eq('paid'))
    .group({
      by: { method: (o) => o.payment_method },
      aggregate: { order_count: agg.count((o) => o.id), total: agg.sum((o) => o.total) },
    })
    .select((g) => ({
      method: g.method,
      order_count: g.order_count,
      total: fn('coalesce', g.total, 0),
    }))
    .toJSON()

/**
 * One payment method's paid total, always exactly one row.
 *
 * v2 cannot aggregate without a `groupBy` and a grouped aggregate yields no row for a method
 * that took no money, so the method names come from a one-row `@values` table and each total is
 * a correlated `@query` into `paymentTotalsQuery` (`coalesce` → 0). The card binds `total` and
 * `order_count` as scalars, which is what a fixed footer tile needs.
 */
export const paymentMethodTotal = (method: PaymentMethod) => ({
  queries: {
    methods: { '@values': { columns: ['method'], rows: [[method]] } },
    paid_methods: paymentTotalsQuery(),
  },
  collection: { '@ref': 'methods' },
  select: {
    method: 'method',
    order_count: {
      $coalesce: [
        { '@query': { collection: { '@ref': 'paid_methods' }, field: 'order_count', filter: { method: { $eq: method } } } },
        0,
      ],
    },
    total: {
      $coalesce: [
        { '@query': { collection: { '@ref': 'paid_methods' }, field: 'total', filter: { method: { $eq: method } } } },
        0,
      ],
    },
  },
  single: true,
})
