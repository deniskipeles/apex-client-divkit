import { describe, expect, it } from 'vitest'
import {
  agg,
  case_,
  col,
  defineCollection,
  field,
  lit,
  param,
  query,
  ref,
  recursive,
  scalarQuery,
  values,
  add,
} from '@apex/query'
import { WorkspaceMemoryDb, executeV2Query } from '@apex/pos-ui/android-runtime'

/**
 * `@apex/query` builds the ApexQuery v2 document. These tests pin two things at once: the
 * document the builder emits (the wire format the Android compiler reads) and the answer the
 * shared interpreter returns for it, so a builder change that would not run on a device fails
 * here instead of on a handset.
 */

const Customer = defineCollection(
  'customers',
  {
    name: field.text(),
    tier: field.enum('bronze', 'gold'),
    active: field.boolean(),
  },
  {
    id: 1,
    seed: [
      { id: 'c1', name: 'Ada', tier: 'gold', active: true },
      { id: 'c2', name: 'Bob', tier: 'bronze', active: true },
    ],
  },
)

const Order = defineCollection(
  'orders',
  {
    customer: field.ref(Customer),
    status: field.enum('open', 'closed'),
    total: field.number(),
    tags: field.array(field.text()),
  },
  {
    id: 2,
    lookup: { field: 'status', secondary: 'total' },
    seed: [
      { id: 'o1', customer: 'c1', status: 'open', total: 20, tags: ['vip'] },
      { id: 'o2', customer: 'c2', status: 'open', total: 300, tags: [] },
      { id: 'o3', customer: 'c1', status: 'closed', total: 50, tags: ['vip'] },
    ],
  },
)

const OrderItem = defineCollection(
  'order_items',
  {
    order: field.ref(Order),
    quantity: field.number(),
    unit_price: field.number(),
  },
  {
    id: 3,
    seed: [
      { id: 'i1', order: 'o1', quantity: 2, unit_price: 5 },
      { id: 'i2', order: 'o1', quantity: 1, unit_price: 10 },
    ],
  },
)

const Basket = defineCollection(
  'baskets',
  {
    label: field.text(),
    items: field.many(OrderItem),
  },
  {
    id: 4,
    seed: [{ id: 'b1', label: 'b1', items: ['i1', 'i2'] }],
  },
)

const db = (extra: unknown[] = []) =>
  new WorkspaceMemoryDb(
    [Customer, Order, OrderItem, Basket].map((c) => c.toJSON() as never).concat(extra as never[]),
  )

describe('defineCollection', () => {
  it('emits the engine schema: fields, relations, policies', () => {
    const json = Order.toJSON()
    expect(json.id).toBe(2)
    expect(json.name).toBe('orders')
    expect(json.schema.fields).toEqual({
      customer: { type: 'string' },
      status: { type: 'select', options: ['open', 'closed'] },
      total: { type: 'number' },
      tags: { type: 'json' },
    })
    expect(json.schema.relations).toEqual({
      customer: { target_collection: 'customers', relation_type: 'one', uid: 'orders_customer' },
    })
    expect(json.schema.policies).toEqual({
      read: 'public',
      create: 'public',
      update: 'public',
      delete: 'public',
    })
    expect(json.schema.lookup).toEqual({ field: 'status', secondary_field: 'total' })
  })

  it('splits a many relation into an id-array field and a many edge', () => {
    const json = Basket.toJSON()
    expect(json.schema.fields.items).toEqual({ type: 'json' })
    expect(json.schema.relations.items).toMatchObject({
      target_collection: 'order_items',
      relation_type: 'many',
    })
  })

  it('mirrors a denormalised ref as `<name>_id`', () => {
    const Mirror = defineCollection('mirrored', {
      customer: field.ref(Customer).denormalized(),
    })
    expect(Mirror.toJSON().schema.fields).toEqual({
      customer: { type: 'string' },
      customer_id: { type: 'string' },
    })
  })

  it('merges engine blocks the builder does not model', () => {
    const Ledger = defineCollection(
      'ledger',
      { total: field.number() },
      {
        schema: {
          aggregates: [{ target: 'lines', foreign_field: 'ledger_id', outputs: { total: 'sum(amount)' } }],
          canonical: { child: 'lines', child_json_key: 'lines_json' },
        },
      },
    )
    const json = Ledger.toJSON()
    expect(json.schema.aggregates).toEqual([
      { target: 'lines', foreign_field: 'ledger_id', outputs: { total: 'sum(amount)' } },
    ])
    expect(json.schema.canonical).toEqual({ child: 'lines', child_json_key: 'lines_json' })
    expect(Object.keys(json.schema.fields)).toEqual(['total'])
  })

  it('refuses a schema block that would shadow a derived key', () => {
    expect(() =>
      defineCollection('shadowed', { total: field.number() }, { schema: { fields: {} } }),
    ).toThrow(/derived from the field map/)
  })
})

describe('query builder', () => {
  it('serialises the stages in the fixed sibling order', () => {
    const doc = query(Order)
      .filter((o) => o.status.eq('open'))
      .expand('customer', Customer, { pick: (c) => ({ tier: c.tier }) })
      .select((o) => ({ id: o.id, tier: col('customer.tier') }))
      .orderBy((o) => o.total.desc())
      .limit(5)
      .offset(0)
      .toJSON()

    expect(Object.keys(doc)).toEqual([
      'collection',
      'filter',
      'expand',
      'select',
      'orderBy',
      'limit',
      'offset',
    ])
    expect(doc).toEqual({
      collection: 'orders',
      filter: { status: { $eq: 'open' } },
      expand: { customer: { select: { tier: 'tier' } } },
      select: { id: 'id', tier: 'customer.tier' },
      orderBy: [{ total: 'desc' }],
      limit: 5,
      offset: 0,
    })
  })

  it('ands repeated filters and keeps predicates composable', () => {
    const doc = query(Order)
      .filter((o) => o.status.eq('open').and(o.total.gt(100)))
      .filter((o) => o.tags.anyIn(['vip']))
      .toJSON()
    expect(doc.filter).toEqual({
      $and: [
        { status: { $eq: 'open' } },
        { total: { $gt: 100 } },
        { tags: { $anyIn: ['vip'] } },
      ],
    })
  })

  it('flattens a chain of the same boolean operator', () => {
    const doc = query(Order)
      .filter((o) => o.status.eq('open').or(o.status.eq('closed')).or(o.total.gt(0)))
      .toJSON()
    expect(doc.filter).toEqual({
      $or: [
        { status: { $eq: 'open' } },
        { status: { $eq: 'closed' } },
        { total: { $gt: 0 } },
      ],
    })
  })

  it('explains the stage list rather than emitting SQL', () => {
    const text = query(Order).filter((o) => o.status.eq('open')).limit(1).explain()
    expect(text.split('\n')[0]).toBe('collection orders')
    expect(text).toContain('filter')
    expect(text).toContain('limit 1')
  })
})

describe('builder documents run on the shared interpreter', () => {
  const run = (doc: Record<string, unknown>, extra: unknown[] = []) =>
    executeV2Query(db(extra), doc)

  it('filters, projects and sorts', () => {
    const doc = query(Order)
      .filter((o) => o.status.eq('open').and(o.total.gte(100)))
      .select((o) => ({ id: o.id, total: o.total }))
      .orderBy((o) => o.total.desc())
      .toJSON()
    expect(run(doc)).toEqual([{ id: 'o2', total: 300 }])
  })

  it('traverses a relation with expand and reads the renamed column', () => {
    const doc = query(Order)
      .expand('customer', Customer, { required: true, pick: (c) => ({ tier: c.tier }) })
      .select((o) => ({ id: o.id, tier: col('customer.tier') }))
      .orderBy((o) => o.id.asc())
      .toJSON()
    expect(run(doc)).toEqual([
      { id: 'o1', tier: 'gold' },
      { id: 'o2', tier: 'bronze' },
      { id: 'o3', tier: 'gold' },
    ])
  })

  it('traverses a many relation', () => {
    const doc = query(Basket)
      .expand('items', OrderItem, { pick: (i) => ({ qty: i.quantity }) })
      .select((b) => ({ label: b.label, qty: col('items.qty') }))
      .orderBy((b) => b.id.asc())
      .toJSON()
    // The expand fans one basket out into its items; the set is what matters, not the order.
    expect(run(doc).map((row) => row.qty).sort()).toEqual([1, 2])
  })

  it('groups, aggregates and filters groups with having', () => {
    const doc = query(Order)
      .group({
        by: { status: (o) => o.status },
        aggregate: { orders: agg.count(), revenue: agg.sum((o) => o.total) },
      })
      .having((g) => g.revenue.gte(param('floor')))
      .params({ floor: 100 })
      .orderBy({ revenue: 'desc' })
      .toJSON()
    expect(run(doc)).toEqual([{ status: 'open', orders: 2, revenue: 320 }])
  })

  it('windows the aggregated rows', () => {
    const doc = query(Order)
      .group({
        by: { status: (o) => o.status },
        aggregate: { revenue: agg.sum((o) => o.total) },
      })
      .window((w) => ({
        running: w.sum('revenue').partitionBy('status').orderBy({ status: 'asc' }).rows(1, 0),
      }))
      .orderBy({ status: 'asc' })
      .toJSON()
    expect(run(doc)).toEqual([
      { status: 'closed', revenue: 50, running: 50 },
      { status: 'open', revenue: 320, running: 320 },
    ])
  })

  it('filters with a named CTE', () => {
    const vip = query(Customer)
      .filter((c) => c.tier.eq('gold'))
      .select((c) => ({ id: c.id }))
    const doc = query(Order)
      .with('vip', vip)
      .filter((o) => o.customer.in(ref('vip')))
      .select((o) => ({ id: o.id }))
      .orderBy((o) => o.id.asc())
      .toJSON()
    expect(run(doc)).toEqual([{ id: 'o1' }, { id: 'o3' }])
  })

  it('reads a JSON array column with anyIn', () => {
    const doc = query(Order)
      .filter((o) => o.tags.anyIn(['vip']))
      .select((o) => ({ id: o.id }))
      .orderBy((o) => o.id.asc())
      .toJSON()
    expect(run(doc)).toEqual([{ id: 'o1' }, { id: 'o3' }])
  })

  it('builds a scalar subquery from another builder', () => {
    const units = query(OrderItem)
      .filter((i) => i.order.eq(param('orderId')))
      .group({ by: { order: (i) => i.order }, aggregate: { units: agg.sum((i) => i.quantity) } })
      .select((g) => ({ units: g.units }))
    const doc = query(Order)
      .params({ orderId: 'o1' })
      .filter((o) => o.id.eq('o1'))
      .select((o) => ({ id: o.id, units: scalarQuery(units) }))
      .toJSON()
    expect(run(doc)).toEqual([{ id: 'o1', units: 3 }])
  })

  it('keeps case expressions as values', () => {
    const doc = query(Order)
      .select((o) => ({
        id: o.id,
        band: case_()
          .when(o.total.lt(100), lit('small'))
          .otherwise(lit('large')),
      }))
      .orderBy((o) => o.id.asc())
      .toJSON()
    expect(run(doc).map((row) => row.band)).toEqual(['small', 'large', 'small'])
  })

  it('builds a recursive CTE with joinCte', () => {
    const Rep = defineCollection(
      'sales_reps',
      { name: field.text(), manager: field.text() },
      {
        id: 5,
        seed: [
          { id: 'r1', name: 'root', manager: null },
          { id: 'r2', name: 'kid', manager: 'r1' },
          { id: 'r3', name: 'grandkid', manager: 'r2' },
        ],
      },
    )
    const tree = recursive({
      base: query(Rep)
        .filter((r) => r.manager.isNull())
        .select((r) => ({ id: r.id, depth: lit(0) })),
      step: query(Rep)
        .joinCte('tree', { 'sales_reps.manager': 'tree.id' })
        .select((r) => ({ id: r.id, depth: add(col('tree.depth'), 1) })),
    })
    const doc = {
      queries: { tree },
      collection: { '@ref': 'tree' },
      select: { id: 'id', depth: 'depth' },
      orderBy: [{ depth: 'asc' }, { id: 'asc' }],
    }
    expect(run(doc, [Rep.toJSON()])).toEqual([
      { id: 'r1', depth: 0 },
      { id: 'r2', depth: 1 },
      { id: 'r3', depth: 2 },
    ])
  })

  it('passes an inline values table through', () => {
    const doc = {
      collection: { '@ref': 'weights' },
      queries: { weights: values(['month', 'weight'], [['2026-01', 1]]) },
      select: { month: 'month', weight: 'weight' },
    }
    expect(run(doc)).toEqual([{ month: '2026-01', weight: 1 }])
  })
})
