import { describe, expect, it } from 'vitest'
import { WorkspaceMemoryDb, executeV2Query, isV2Query } from '@apex/pos-ui/android-runtime'

/**
 * The browser preview evaluates the same ApexQuery v2 documents the device compiles to SQL
 * (`engine/db/query/V2Compiler.kt`). These cases mirror `ApexQueryV2Test`.
 */

const collections = [
  {
    name: 'customers',
    schema: {
      fields: {
        name: { type: 'string' },
        tier: { type: 'string' },
        active: { type: 'boolean' },
        region: { type: 'string' },
        status: { type: 'string' },
      },
    },
    seed: [
      { id: 'c1', name: 'Alice', tier: 'gold', active: true, region: 'EU', status: 'active' },
      { id: 'c2', name: 'Bob', tier: 'silver', active: true, region: 'EU', status: 'active' },
      { id: 'c3', name: 'Cara', tier: 'gold', active: false, region: 'EU', status: 'active' },
    ],
  },
  {
    name: 'orders',
    schema: {
      fields: {
        status: { type: 'string' },
        total: { type: 'number' },
        created_at: { type: 'string' },
        channel: { type: 'string' },
      },
      relations: { customer: { target_collection: 'customers', relation_type: 'one' } },
    },
    seed: [
      { id: 'o1', customer: 'c1', status: 'completed', total: 120, created_at: '1700000000000' },
      { id: 'o2', customer: 'c2', status: 'completed', total: 30, created_at: '1700100000000' },
      { id: 'o3', customer: 'c1', status: 'cancelled', total: 900, created_at: '1700200000000' },
      { id: 'o4', customer: 'c3', status: 'completed', total: 400, created_at: '1700300000000' },
    ],
  },
  {
    name: 'order_items',
    schema: {
      fields: { quantity: { type: 'number' }, unit_price: { type: 'number' } },
      relations: { order: { target_collection: 'orders', relation_type: 'one' } },
    },
    seed: [
      { id: 'i1', order: 'o1', quantity: 2, unit_price: 10 },
      { id: 'i2', order: 'o1', quantity: 1, unit_price: 5 },
      { id: 'i3', order: 'o2', quantity: 3, unit_price: 4 },
    ],
  },
  {
    name: 'reps',
    schema: {
      fields: { name: { type: 'string' } },
      relations: { manager: { target_collection: 'reps', relation_type: 'one' } },
    },
    seed: [
      { id: 'r1', name: 'Root' },
      { id: 'r2', name: 'Mid', manager: 'r1' },
      { id: 'r3', name: 'Leaf', manager: 'r2' },
    ],
  },
]

const db = () => new WorkspaceMemoryDb(collections as never)

const ids = (rows: Array<Record<string, unknown>>) => rows.map((row) => String(row.id))

describe('ApexQuery v2 (preview)', () => {
  it('detects v2 documents and leaves v1 alone', () => {
    expect(isV2Query({ collection: 'orders', filter: { status: 'completed' } })).toBe(false)
    expect(isV2Query({ collection: 'orders', aggregate: { n: { $count: '*' } }, groupBy: [] })).toBe(true)
    expect(isV2Query({ collection: { '@ref': 'agg' } })).toBe(true)
  })

  it('filters with between and sorts', () => {
    const rows = executeV2Query(db(), {
      collection: 'orders',
      select: { id: 'id', total: 'total' },
      filter: { $and: [{ status: 'completed' }, { total: { $between: [1, 500] } }] },
      orderBy: [{ total: 'desc' }],
    })
    expect(ids(rows)).toEqual(['o4', 'o1', 'o2'])
  })

  it('expands a relation and renames the projected fields', () => {
    const rows = executeV2Query(db(), {
      collection: 'orders',
      filter: { status: 'completed' },
      expand: {
        customer: {
          required: true,
          select: { tier: 'tier', customer_name: 'name' },
          filter: { active: true },
        },
      },
      select: { id: 'id', tier: 'customer.tier', customer_name: 'customer.customer_name' },
      orderBy: [{ id: 'asc' }],
    })
    expect(ids(rows)).toEqual(['o1', 'o2'])
    expect(rows.map((row) => row.tier)).toEqual(['gold', 'silver'])
    expect(rows.map((row) => row.customer_name)).toEqual(['Alice', 'Bob'])
  })

  it('projects case and cast per row', () => {
    const rows = executeV2Query(db(), {
      collection: 'orders',
      filter: { status: 'completed' },
      select: {
        id: 'id',
        band: { $case: { cases: [{ when: { $lt: ['total', 50] }, then: 'small' }], else: 'large' } },
        cents: { $cast: { to: 'bigint', value: { $mul: ['total', 100] } } },
      },
      orderBy: [{ id: 'asc' }],
    })
    expect(rows.map((row) => row.band)).toEqual(['large', 'small', 'large'])
    expect(rows.map((row) => row.cents)).toEqual([12000, 3000, 40000])
  })

  it('groups, aggregates and applies having', () => {
    const rows = executeV2Query(db(), {
      collection: 'orders',
      filter: { status: 'completed' },
      groupBy: ['customer'],
      aggregate: { orders: { $count: '*' }, revenue: { $sum: 'total' } },
      having: { revenue: { $gt: 100 } },
      orderBy: [{ revenue: 'desc' }],
    })
    expect(rows.map((row) => row.customer)).toEqual(['c3', 'c1'])
    expect(rows.map((row) => row.revenue)).toEqual([400, 120])
  })

  it('runs a window over the aggregated stage', () => {
    const rows = executeV2Query(db(), {
      queries: {
        agg: {
          collection: 'orders',
          filter: { status: 'completed' },
          groupBy: ['customer'],
          aggregate: { revenue: { $sum: 'total' } },
        },
      },
      collection: { '@ref': 'agg' },
      window: { rank: { fn: 'dense_rank', partitionBy: [], orderBy: [{ revenue: 'desc' }] } },
      select: { customer: 'customer', revenue: 'revenue', rank: 'rank' },
      orderBy: [{ rank: 'asc' }],
    })
    expect(rows.map((row) => row.customer)).toEqual(['c3', 'c1', 'c2'])
    expect(rows.map((row) => row.rank)).toEqual([1, 2, 3])
  })

  it('resolves in and nin against a referenced query', () => {
    const rows = executeV2Query(db(), {
      queries: {
        vip: { collection: 'customers', select: { id: 'id' }, filter: { tier: 'gold' } },
        banned: { collection: 'customers', select: { id: 'id' }, filter: { name: 'Cara' } },
      },
      collection: 'orders',
      filter: {
        $and: [
          { customer: { $in: { '@ref': 'vip' } } },
          { customer: { $nin: { '@ref': 'banned' } } },
        ],
      },
      select: { id: 'id' },
      orderBy: [{ id: 'asc' }],
    })
    expect(ids(rows)).toEqual(['o1', 'o3'])
  })

  it('walks the manager relation with a recursive cte', () => {
    const rows = executeV2Query(db(), {
      queries: {
        org: {
          '@recursive': {
            unionAll: true,
            base: {
              collection: 'reps',
              filter: { manager: { $null: true } },
              select: { id: 'id', depth: { $cast: { to: 'int', value: 0 } } },
            },
            step: {
              collection: 'reps',
              join: { collection: 'org', on: { 'reps.manager': { $ref: 'org.id' } } },
              select: { id: 'id', depth: { $add: ['org.depth', 1] } },
            },
          },
        },
      },
      collection: { '@ref': 'org' },
      select: { id: 'id', depth: 'depth' },
      orderBy: [{ depth: 'asc' }],
    })
    expect(ids(rows)).toEqual(['r1', 'r2', 'r3'])
    expect(rows.map((row) => row.depth)).toEqual([0, 1, 2])
  })

  it('unions two collections', () => {
    const rows = executeV2Query(db(), {
      unionAll: [
        { collection: 'orders', filter: { status: 'completed' }, select: { id: 'id' } },
        { collection: 'order_items', select: { id: 'id' } },
      ],
    })
    expect(rows).toHaveLength(6)
  })

  it('projects a derived bound from a values table', () => {
    const rows = executeV2Query(db(), {
      queries: {
        bands: { '@values': { columns: ['band', 'floor'], rows: [['small', 0], ['large', 50]] } },
      },
      collection: 'orders',
      filter: {
        total: {
          $gte: {
            '@query': { collection: { '@ref': 'bands' }, field: 'floor', filter: { band: 'large' } },
          },
        },
      },
      select: { id: 'id' },
      orderBy: [{ id: 'asc' }],
    })
    expect(ids(rows)).toEqual(['o1', 'o3', 'o4'])
  })

  it('refuses a window over a raw collection', () => {
    expect(() =>
      executeV2Query(db(), { collection: 'orders', window: { r: { fn: 'rank' } } }),
    ).toThrow(/window/)
  })
})
