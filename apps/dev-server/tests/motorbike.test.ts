import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { WorkspaceMemoryDb } from '@apex/pos-ui/android-runtime'
import { dispatchWorkspaceUrl } from '../client/src/workspace/toolRuntime'
import { runActions, toRenderActions } from '@apex/pos-ui/android-runtime'
import { ROUTE_PREVIEW_LIMIT } from '../workspaces/motorbike/src/cards/shared.ts'
import { expenses, routes, trips } from '../workspaces/motorbike/src/collections.ts'
import {
  expenseCategoryTotal,
  routesSearch,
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
        data: {
          route_id: routeId,
          route_label: 'Stage -> Market',
          fare,
          method: 'cash',
          trip_date: '2026-12-28',
          created_at: '28 Dec 2026 09:00',
        },
      })
      expect(inserted.status).toBe('ok')
    }

    const cash = await query(db, tripMethodTotal('cash', '2026-12-28'), {
      total: 'user.cash_today',
      trip_count: 'user.cash_count',
    })
    expect(Number(cash.updates['user.cash_today'])).toBe(250)
    expect(Number(cash.updates['user.cash_count'])).toBe(2)

    const mpesa = await query(db, tripMethodTotal('mpesa', '2026-12-28'), {
      total: 'user.mpesa_today',
      trip_count: 'user.mpesa_count',
    })
    expect(Number(mpesa.updates['user.mpesa_today'])).toBe(0)
    expect(Number(mpesa.updates['user.mpesa_count'])).toBe(0)

    const list = await query(db, tripsListQuery(), { _json: 'user.trips_json', _count: 'user.trips_count' })
    expect(list.updates['user.trips_count']).toBe(2)
  })

  it('counts only the day it is asked for, not every trip ever logged', async () => {
    const db = riderDb()
    const routeId = String(
      (await query(db, topOneRouteQuery(), { id: 'user.trip_route_id' })).updates['user.trip_route_id'],
    )

    for (const [day, fare] of [['2026-12-28', 100], ['2026-12-27', 900]] as const) {
      await run(db, 'local-db://op/db.insert', {
        collection: 'trips',
        data: { route_id: routeId, route_label: 'Stage -> Market', fare, method: 'cash', trip_date: day },
      })
    }

    const cash = await query(db, tripMethodTotal('cash', '2026-12-28'), { total: 'user.cash_today' })
    expect(Number(cash.updates['user.cash_today'])).toBe(100)

    const yesterday = await query(db, tripMethodTotal('cash', '2026-12-27'), { total: 'user.cash_today' })
    expect(Number(yesterday.updates['user.cash_today'])).toBe(900)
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

  it('previews the two most-used routes and leaves the rest to the search', async () => {
    const db = riderDb()
    const preview = await query(db, topRoutesQuery(ROUTE_PREVIEW_LIMIT), {
      _json: 'user.route_preview_json',
      _count: 'user.route_preview_count',
    })
    expect(preview.updates['user.route_preview_count']).toBe(2)
    const previewed = JSON.parse(String(preview.updates['user.route_preview_json'])) as Array<{ label: string }>
    expect(previewed.map((row) => row.label)).toEqual(['Stage -> Market', 'Town -> Estate'])

    const all = await query(db, routesSearch('', 50), { _count: 'user.route_modal_count' })
    expect(all.updates['user.route_modal_count']).toBe(5)

    // Case-insensitive, like SQLite's LIKE and the engine's in-memory CONTAINS.
    const town = await query(db, routesSearch('town', 50), {
      _json: 'user.route_modal_json',
      _count: 'user.route_modal_count',
    })
    expect(town.updates['user.route_modal_count']).toBe(2)
    const matched = JSON.parse(String(town.updates['user.route_modal_json'])) as Array<{ label: string }>
    expect(matched.map((row) => row.label)).toEqual(['Town -> Estate', 'Town -> Airport'])

    const none = await query(db, routesSearch('nowhere', 50), { _count: 'user.route_modal_count' })
    expect(none.updates['user.route_modal_count']).toBe(0)
  })

  it('totals each expense category, zero-filling the untouched ones', async () => {
    const db = riderDb()
    await run(db, 'local-db://op/db.insert', {
      collection: 'expenses',
      data: {
        category: 'fuel',
        category_label: 'Fuel',
        amount: 200,
        note: 'Quick add',
        expense_date: '2026-12-28',
        created_at: '28 Dec 2026 08:10',
      },
    })

    const fuel = await query(db, expenseCategoryTotal('fuel', '2026-12-28'), { total: 'user.exp_fuel' })
    expect(Number(fuel.updates['user.exp_fuel'])).toBe(200)

    const oil = await query(db, expenseCategoryTotal('oil', '2026-12-28'), { total: 'user.exp_oil' })
    expect(Number(oil.updates['user.exp_oil'])).toBe(0)
  })
})

/**
 * The Trip page only draws the preview, so the split lives in the card: two rows read
 * `user.route_preview_json`, and the More button opens a searchable modal over
 * `user.route_modal_json`. Nothing type-checks a bundle, so this reads the built one.
 */
describe('trip card route lists', () => {
  const card = JSON.parse(
    readFileSync(
      join(import.meta.dirname, '..', 'client', 'public', 'workspaces', 'motorbike', 'tools', 'trip.json'),
      'utf8',
    ),
  ) as Record<string, unknown>

  const collect = (node: unknown, out: Record<string, unknown>[] = []): Record<string, unknown>[] => {
    if (Array.isArray(node)) {
      node.forEach((child) => collect(child, out))
    } else if (node && typeof node === 'object') {
      out.push(node as Record<string, unknown>)
      Object.values(node as Record<string, unknown>).forEach((child) => collect(child, out))
    }
    return out
  }

  const nodes = collect(card)

  it('binds the preview and the modal to their own list variables', () => {
    const dataVars = nodes
      .filter((node) => node.custom_type === 'json_list')
      .map((node) => (node.custom_props as Record<string, unknown>).data_var)
    expect(dataVars).toContain('user.route_preview_json')
    expect(dataVars).toContain('user.route_modal_json')
    expect(dataVars).not.toContain('user.top_routes_json')
  })

  it('searches the full list from inside the modal', () => {
    const search = nodes.find((node) => node.custom_type === 'search_input')
    expect(search, 'the routes modal has no search box').toBeTruthy()
    const props = search?.custom_props as Record<string, any>
    expect(props.variable).toBe('user.route_search')
    expect(props.debounce_ms).toBeGreaterThan(0)
    const action = props.on_search.actions[0]
    expect(action.payload.filter.label.$contains).toBe('@{user.route_search}')
    expect(action.payload.output._json).toBe('user.route_modal_json')
  })

  it('offers More only while a route is left behind it', () => {
    const more = nodes.find((node) =>
      ((node.actions as Array<Record<string, any>> | undefined) ?? []).some(
        (action) =>
          action.typed?.variable_name === 'user.show_routes_modal' && action.typed.value?.value === 'open',
      ),
    )
    expect(more, 'no button opens the routes modal').toBeTruthy()
    expect(more?.visibility).toBe(
      `@{toInteger(user.top_routes_count) > ${ROUTE_PREVIEW_LIMIT} ? 'visible' : 'gone'}`,
    )
  })
})

describe('trip card route management', () => {
  const card = JSON.parse(
    readFileSync(
      join(import.meta.dirname, '..', 'client', 'public', 'workspaces', 'motorbike', 'tools', 'trip.json'),
      'utf8',
    ),
  ) as Record<string, unknown>

  const collect = (node: unknown, out: Record<string, unknown>[] = []): Record<string, unknown>[] => {
    if (Array.isArray(node)) {
      node.forEach((child) => collect(child, out))
    } else if (node && typeof node === 'object') {
      out.push(node as Record<string, unknown>)
      Object.values(node as Record<string, unknown>).forEach((child) => collect(child, out))
    }
    return out
  }
  const nodes = collect(card)
  /** A node's actions — `longtap_actions` included, which is how a route arms Delete. */
  const actionsFor = (logId: string, row: Record<string, unknown>) => {
    for (const node of nodes) {
      const long = (node.longtap_actions as Record<string, unknown>[] | undefined) ?? []
      if (long.some((action) => action.log_id === logId)) {
        return toRenderActions({ actions: long }, row as never)
      }
      if (toRenderActions(node, row as never).some(({ node: action }) => action.log_id === logId)) {
        return toRenderActions(node, row as never)
      }
    }
    return undefined
  }

  const cardRun = async (
    db: WorkspaceMemoryDb,
    logId: string,
    variables: Record<string, unknown>,
    row: Record<string, unknown>,
  ) =>
    runActions(actionsFor(logId, row) as never, {
      getVariables: () => variables,
      setVariable(name: string, value: unknown) {
        variables[name] = value
      },
      async dispatchUrl(url: string, payload: unknown) {
        const result = await run(db, url, (payload ?? {}) as Record<string, unknown>)
        Object.assign(variables, result.updates)
      },
    } as never)

  it('orders the two preview rows by last use, not by the lifetime count', async () => {
    const db = riderDb()
    // The least-used route is the one just used, so it has to come first.
    await run(db, 'local-db://op/db.update', {
      collection: 'routes',
      id: '5',
      data: { last_used: '2026-12-28 09:41:00' },
    })
    const preview = await query(db, topRoutesQuery(ROUTE_PREVIEW_LIMIT), { _json: 'user.route_preview_json' })
    const rows = JSON.parse(String(preview.updates['user.route_preview_json'])) as Array<{ label: string }>
    expect(rows[0].label).toBe('Parcel Delivery')
  })

  it('arms a Delete chip on a long press and deletes only when it is tapped', async () => {
    const db = riderDb()
    const variables: Record<string, unknown> = {
      'user.route_arm_delete': '',
      'user.trip_route_id': '2',
      'user.trip_route_label': 'Town -> Estate',
      'user.trip_status': '',
      'user.route_preview_json': '[]',
      'user.route_preview_count': 0,
      'user.top_routes_json': '[]',
      'user.top_routes_count': 0,
    }

    expect(db.query('routes')).toHaveLength(5)
    const row = { id: '2', label: 'Town -> Estate' }
    await cardRun(db, 'arm_route_delete', variables, row)
    expect(variables['user.route_arm_delete']).toBe('2')
    // Arming reports nothing and removes nothing.
    expect(db.query('routes')).toHaveLength(5)

    await cardRun(db, 'delete_route', variables, row)
    expect(db.query('routes').map((r) => String(r.id))).not.toContain('2')
    expect(variables['user.route_arm_delete']).toBe('')
    // The deleted route was the selection, so the form says so instead of keeping a dead id.
    expect(variables['user.trip_route_id']).toBe('')
    expect(variables['user.trip_route_label']).toBe('Select a route')
    expect(variables['user.trip_status']).toBe('Removed Town -> Estate')
  })
})
