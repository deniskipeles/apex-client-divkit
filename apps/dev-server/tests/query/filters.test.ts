import { describe, expect, it } from 'vitest'
import { WorkspaceMemoryDb, parseWhere } from '@apex/pos-ui/android-runtime'

/**
 * Slice 1 of the ApexQuery v2 extensions: the `[{field, op, value}]` wire form plus the
 * `$between` / `$null` / `$anyIn` / `$allIn` / `$noneIn` operators, mirroring
 * `engine.db.query.FilterNode`.
 */
const items = {
  id: 1,
  name: 'items',
  schema: {
    fields: {
      name: { type: 'string' },
      total: { type: 'number' },
      status: { type: 'string' },
      tags: { type: 'json' },
      customer_id: { type: 'string' },
    },
    policies: { read: 'public', create: 'public', update: 'public', delete: 'public' },
  },
  seed: [
    { name: 'a', total: 10, status: 'OPEN', tags: ['premium', 'featured'], customer_id: 'c1' },
    { name: 'b', total: 250, status: 'OPEN', tags: ['premium'], customer_id: 'c2' },
    { name: 'c', total: 5000, status: 'CLOSED', tags: ['discontinued'], customer_id: null },
  ],
}

const db = () => new WorkspaceMemoryDb([items as never])
// `query` defaults to id DESC, so compare as sets unless a test asserts order.
const names = (rows: Array<Record<string, unknown>>) => rows.map((row) => row.name).sort()

describe('db.query filters', () => {
  it('applies the documented [{field, op, value}] form', () => {
    const rows = db().query('items', {
      where: [{ field: 'status', op: '=', value: 'OPEN' }],
    })
    expect(names(rows)).toEqual(['a', 'b'])
  })

  it('accepts `column` and defaults the op to equality', () => {
    const rows = db().query('items', { where: [{ column: 'name', value: 'b' }] })
    expect(names(rows)).toEqual(['b'])
  })

  it('ands several flat conditions', () => {
    const rows = db().query('items', {
      where: [
        { field: 'status', op: '=', value: 'OPEN' },
        { field: 'total', op: '>', value: 100 },
      ],
    })
    expect(names(rows)).toEqual(['b'])
  })

  it('treats the array and object forms the same', () => {
    const flat = db().query('items', {
      where: [
        { field: 'status', op: '=', value: 'OPEN' },
        { field: 'total', op: 'between', value: [1, 100] },
      ],
    })
    const object = db().query('items', {
      where: { $and: [{ status: 'OPEN' }, { total: { $between: [1, 100] } }] },
    })
    expect(names(flat)).toEqual(names(object))
    expect(names(flat)).toEqual(['a'])
  })
})

describe('v2 operators', () => {
  it('$between is inclusive', () => {
    expect(names(db().query('items', { where: { total: { $between: [10, 250] } } }))).toEqual(['a', 'b'])
    expect(names(db().query('items', { where: { total: { $between: [11, 249] } } }))).toEqual([])
  })

  it('$null and its negation select missing scalars', () => {
    expect(names(db().query('items', { where: { customer_id: { $null: true } } }))).toEqual(['c'])
    expect(names(db().query('items', { where: { customer_id: { $null: false } } }))).toEqual(['a', 'b'])
    expect(names(db().query('items', { where: { customer_id: { $notNull: true } } }))).toEqual(['a', 'b'])
  })

  it('$anyIn / $allIn / $noneIn read a JSON array column', () => {
    expect(names(db().query('items', { where: { tags: { $anyIn: ['featured', 'discontinued'] } } }))).toEqual([
      'a',
      'c',
    ])
    expect(names(db().query('items', { where: { tags: { $allIn: ['premium', 'featured'] } } }))).toEqual(['a'])
    expect(names(db().query('items', { where: { tags: { $noneIn: ['discontinued'] } } }))).toEqual(['a', 'b'])
  })

  it('an empty array operand is decided without a row scan', () => {
    expect(names(db().query('items', { where: { tags: { $anyIn: [] } } }))).toEqual([])
    expect(names(db().query('items', { where: { tags: { $noneIn: [] } } }))).toEqual(['a', 'b', 'c'])
  })
})

describe('unknown operators fail closed', () => {
  it('rejects an unknown $-operator instead of comparing the operator object', () => {
    expect(() => db().query('items', { where: { tags: { $regex: '^a' } } })).toThrow(/\$regex/)
  })

  it('rejects an unknown flat operator', () => {
    expect(() => db().query('items', { where: [{ field: 'tags', op: 'regex', value: '^a' }] })).toThrow(/regex/)
  })

  it('keeps plain object values as equality', () => {
    const predicate = parseWhere({ metadata: { a: 1 } })
    expect(predicate({ id: 'x', metadata: { a: 1 } })).toBe(true)
    expect(predicate({ id: 'y', metadata: { a: 2 } })).toBe(false)
  })
})
