import { agg, fn, query, type Accessor, type Row } from '@apex/query'
import { Expenses, Routes, Trips } from './collections.ts'

/**
 * The rider's read queries, as ApexQuery v2 documents.
 *
 * A card action spreads one of these into `payload` and adds its own `output` map. Every
 * document carries an explicit `select`, which is also what marks the payload as v2: the
 * engine dispatches on presence, so a document without a `select` object would take the v1
 * path and ignore `orderBy`.
 */

export type PaymentMethod = 'cash' | 'mpesa'
export type ExpenseCategory = 'fuel' | 'oil' | 'repair' | 'other'

/**
 * The card's own "today" (`date://now`, `yyyy-MM-dd`), not `@now` in SQL.
 *
 * The payload is evaluated by the app before the engine compiles it, and every runtime can
 * compare a stored `yyyy-MM-dd` string; a `dateTrunc(…, now())` filter would need the same
 * function on the handset, the preview and iOS. The tiles are a rider's *daily* takings, so a
 * total over every trip ever logged is a wrong number, not a stale one.
 */
const TODAY = '@{user.today}'

/** The columns a route row renders: its id, label, usage rank and usual fare. */
const routeRow = (r: Accessor<Row<typeof Routes>>) => ({
  id: r.id,
  label: r.label,
  use_count: r.use_count,
  last_fare: r.last_fare,
  last_used: r.last_used,
})

/**
 * Top N saved routes, most recently used first.
 *
 * `use_count` is the lifetime tally; the two preview rows are what the rider is doing *now*, so
 * the order is the last-used stamp and the count only breaks ties (and ranks the seeded routes,
 * which carry no stamp).
 */
export const topRoutesQuery = (limit = 5) =>
  query(Routes)
    .select(routeRow)
    .orderBy((r) => r.last_used.desc(), (r) => r.use_count.desc(), (r) => r.label.asc())
    .limit(limit)
    .toJSON()

/**
 * Saved routes whose label contains `term`, ranked like the full list.
 * `term` is a card expression (`@{user.route_search}`); an empty one matches every route.
 */
export const routesSearch = (term: string, limit = 50) =>
  query(Routes)
    .select(routeRow)
    .filter((r) => r.label.contains(term))
    .orderBy((r) => r.last_used.desc(), (r) => r.use_count.desc(), (r) => r.label.asc())
    .limit(limit)
    .toJSON()

/** Pre-selects the #1 most-used route on startup. */
export const topOneRouteQuery = () => ({
  ...topRoutesQuery(1),
  single: true,
})

/** Logged trips, newest first, optionally filtered by payment method. */
export const tripsListQuery = (method?: PaymentMethod) => {
  const q = query(Trips).select((t) => ({
    id: t.id,
    route_id: t.route_id,
    route_label: t.route_label,
    fare: t.fare,
    method: t.method,
    trip_date: t.trip_date,
    created_at: t.created_at,
    created: t.created,
  }))
  if (method) q.filter((t) => t.method.eq(method))
  return q
    .orderBy((t) => t.created.desc(), (t) => t.id.desc())
    .limit(50)
    .toJSON()
}

/** Per-method trip count and fare total for one day; the source of both footer tiles. */
export const tripMethodTotals = (today = TODAY) =>
  query(Trips)
    .select((t) => ({ id: t.id, method: t.method, fare: t.fare }))
    .filter((t) => t.trip_date.eq(today))
    .group({
      by: { method: (t) => t.method },
      aggregate: { trip_count: agg.count((t) => t.id), total: agg.sum((t) => t.fare) },
    })
    .select((g) => ({
      method: g.method,
      trip_count: g.trip_count,
      total: fn('coalesce', g.total, 0),
    }))
    .toJSON()

/**
 * One payment method's totals, always exactly one row.
 *
 * v2 cannot aggregate without a `groupBy` and a grouped aggregate yields no row for a method
 * that took no money, so the method name comes from a one-row `@values` table and each total is
 * a correlated `@query` into `tripMethodTotals` (`coalesce` → 0). The card binds `total` and
 * `trip_count` as scalars, which is what a fixed tile needs.
 */
export const tripMethodTotal = (method: PaymentMethod, today = TODAY) => ({
  queries: {
    methods: { '@values': { columns: ['method'], rows: [[method]] } },
    totals: tripMethodTotals(today),
  },
  collection: { '@ref': 'methods' },
  select: {
    method: 'method',
    trip_count: {
      $coalesce: [
        { '@query': { collection: { '@ref': 'totals' }, field: 'trip_count', filter: { method: { $eq: method } } } },
        0,
      ],
    },
    total: {
      $coalesce: [
        { '@query': { collection: { '@ref': 'totals' }, field: 'total', filter: { method: { $eq: method } } } },
        0,
      ],
    },
  },
  single: true,
})

/** Logged expenses, newest first. */
export const expensesListQuery = () =>
  query(Expenses)
    .select((e) => ({
      id: e.id,
      category: e.category,
      category_label: e.category_label,
      amount: e.amount,
      note: e.note,
      expense_date: e.expense_date,
      created_at: e.created_at,
      created: e.created,
    }))
    .orderBy((e) => e.created.desc(), (e) => e.id.desc())
    .limit(50)
    .toJSON()

/** Per-category expense count and total for one day. */
export const expenseCategoryTotals = (today = TODAY) =>
  query(Expenses)
    .select((e) => ({ id: e.id, category: e.category, amount: e.amount }))
    .filter((e) => e.expense_date.eq(today))
    .group({
      by: { category: (e) => e.category },
      aggregate: { entry_count: agg.count((e) => e.id), total: agg.sum((e) => e.amount) },
    })
    .select((g) => ({
      category: g.category,
      entry_count: g.entry_count,
      total: fn('coalesce', g.total, 0),
    }))
    .toJSON()

/** Always returns 1 zero-filled row for the requested expense category. */
export const expenseCategoryTotal = (category: ExpenseCategory, today = TODAY) => ({
  queries: {
    cats: { '@values': { columns: ['category'], rows: [[category]] } },
    totals: expenseCategoryTotals(today),
  },
  collection: { '@ref': 'cats' },
  select: {
    category: 'category',
    entry_count: {
      $coalesce: [
        { '@query': { collection: { '@ref': 'totals' }, field: 'entry_count', filter: { category: { $eq: category } } } },
        0,
      ],
    },
    total: {
      $coalesce: [
        { '@query': { collection: { '@ref': 'totals' }, field: 'total', filter: { category: { $eq: category } } } },
        0,
      ],
    },
  },
  single: true,
})
