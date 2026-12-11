import { describe, expect, it } from 'vitest'
import { WorkspaceMemoryDb } from '@apex/pos-ui/android-runtime'
import { dispatchWorkspaceUrl } from '../client/src/workspace/toolRuntime'
import { expenses, routes, trips } from '../workspaces/motorbike/src/collections.ts'
import {
  expenseCategoryTotal,
  topOneRouteQuery,
  topRoutesQuery,
  tripMethodTotal,
  tripsListQuery,
} from '../workspaces/motorbike/src/queries.ts'

const riderDb = () => new WorkspaceMemoryDb([routes, trips, expenses] as never)

const run = (db: WorkspaceMemoryDb, url: string, payload: Record<string, unknown>) =>
  dispatchWorkspaceUrl(url, payload, {}, { db })

const query = (db: WorkspaceMemoryDb, payload: Record<string, unknown>, output: Record<string, string>) =>
  run(db, 'local-db://op/db.query', { ...payload, output })

describe('motorbike rider card', () => {
  it('ranks the five seeded routes by usage', async () => {
    const db = riderDb()
    const result = await query(db, topRoutesQuery(5), {
      _json: 'user.top_routes_json',
      _count: 'user.top_routes_count',
    })

    expect(result.status).toBe('ok')
    expect(result.updates['user.top_routes_count']).toBe(5)
    const rows = JSON.parse(String(result.updates['user.top_routes_json'])) as Array<{ label: string }>
    expect(rows.map((row) => row.label)).toEqual([
      'Stage -> Market',
      'Town -> Estate',
      'Town -> Airport',
      'School Run',
      'Parcel Delivery',
    ])
  })

  it('pre-selects the most-used route on startup', async () => {
    const db = riderDb()
    const result = await query(db, topOneRouteQuery(), {
      id: 'user.trip_route_id',
      label: 'user.trip_route_label',
      use_count: 'user.trip_route_uses',
      last_fare: 'user.trip_fare',
    })

    expect(result.status).toBe('ok')
    expect(result.updates['user.trip_route_label']).toBe('Stage -> Market')
    expect(Number(result.updates['user.trip_fare'])).toBe(100)
  })

  it('splits logged fares by payment method and zero-fills the empty one', async () => {
    const db = riderDb()
    const routeId = String(
      (await query(db, topOneRouteQuery(), { id: 'user.trip_route_id' })).updates['user.trip_route_id'],
    )

    for (const fare of [100, 150]) {
      const inserted = await run(db, 'local-db://op/db.insert', {
        collection: 'trips',
        data: { route_id: routeId, route_label: 'Stage -> Market', fare, method: 'cash', created_at: '09:00' },
      })
      expect(inserted.status).toBe('ok')
    }

    const cash = await query(db, tripMethodTotal('cash'), {
      total: 'user.cash_today',
      trip_count: 'user.cash_count',
    })
    expect(Number(cash.updates['user.cash_today'])).toBe(250)
    expect(Number(cash.updates['user.cash_count'])).toBe(2)

    const mpesa = await query(db, tripMethodTotal('mpesa'), {
      total: 'user.mpesa_today',
      trip_count: 'user.mpesa_count',
    })
    expect(Number(mpesa.updates['user.mpesa_today'])).toBe(0)
    expect(Number(mpesa.updates['user.mpesa_count'])).toBe(0)

    const list = await query(db, tripsListQuery(), { _json: 'user.trips_json', _count: 'user.trips_count' })
    expect(list.updates['user.trips_count']).toBe(2)
  })

  it('adds a route once and rejects a duplicate label', async () => {
    const db = riderDb()
    const added = await run(db, 'local-db://op/db.upsert', {
      collection: 'routes',
      data: { label: 'Westlands -> CBD', use_count: 1, last_fare: 150, created_at: 'Saved' },
      output: { id: 'user.trip_route_id', errors_json: 'user.route_error' },
    })
    expect(added.status).toBe('ok')
    expect(String(added.updates['user.trip_route_id'])).not.toBe('')

    const duplicate = await run(db, 'local-db://op/db.upsert', {
      collection: 'routes',
      data: { label: 'Westlands -> CBD', use_count: 1, last_fare: 150, created_at: 'Saved' },
      output: { errors_json: 'user.route_error' },
    })
    expect(String(duplicate.updates['user.route_error'])).not.toBe('{}')

    const ranked = await query(db, topRoutesQuery(5), { _count: 'user.top_routes_count' })
    expect(ranked.updates['user.top_routes_count']).toBe(5)
  })

  it('totals each expense category, zero-filling the untouched ones', async () => {
    const db = riderDb()
    await run(db, 'local-db://op/db.insert', {
      collection: 'expenses',
      data: { category: 'fuel', category_label: 'Fuel', amount: 200, note: 'Quick add', created_at: '08:10' },
    })

    const fuel = await query(db, expenseCategoryTotal('fuel'), { total: 'user.exp_fuel' })
    expect(Number(fuel.updates['user.exp_fuel'])).toBe(200)

    const oil = await query(db, expenseCategoryTotal('oil'), { total: 'user.exp_oil' })
    expect(Number(oil.updates['user.exp_oil'])).toBe(0)
  })
})
