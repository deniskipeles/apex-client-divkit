import { agg, fn, query, type Accessor, type Row } from '@apex/query'
import { Barbers, Expenses, Services, Tickets } from './collections.ts'

export type PaymentMethod = 'M-Pesa' | 'Cash' | 'Card'

// `today` is an expression the card resolves from `date://now`, so "today's sales" follows the
// device clock instead of the demo seed date.
const TODAY_EXPR = '@{kinyozi.today}'

const serviceRow = (s: Accessor<Row<typeof Services>>) => ({
  id: s.id,
  name: s.name,
  category: s.category,
  price: s.price,
  duration_min: s.duration_min,
  active: s.active,
})

export const servicesListQuery = () =>
  query(Services)
    .select(serviceRow)
    .orderBy((s) => s.category.asc(), (s) => s.name.asc())
    .limit(50)
    .toJSON()

export const servicesSearchQuery = (term: string) =>
  query(Services)
    .select(serviceRow)
    .filter((s) => s.name.contains(term).or(s.category.contains(term)))
    .orderBy((s) => s.name.asc())
    .limit(50)
    .toJSON()

/** The walk-in picker only offers what is actually bookable today. */
export const bookableServicesQuery = () =>
  query(Services)
    .select(serviceRow)
    .filter((s) => s.active.eq(true))
    .orderBy((s) => s.category.asc(), (s) => s.name.asc())
    .limit(50)
    .toJSON()

export const onDutyBarbersQuery = () =>
  query(Barbers)
    .select((b) => ({
      id: b.id,
      name: b.name,
      phone: b.phone,
      commission_pct: b.commission_pct,
      chair_no: b.chair_no,
      status: b.status,
    }))
    .filter((b) => b.status.ne('off'))
    .orderBy((b) => b.chair_no.asc())
    .limit(30)
    .toJSON()

export const barbersListQuery = () =>
  query(Barbers)
    .select((b) => ({
      id: b.id,
      name: b.name,
      phone: b.phone,
      commission_pct: b.commission_pct,
      chair_no: b.chair_no,
      status: b.status,
    }))
    .orderBy((b) => b.chair_no.asc())
    .limit(30)
    .toJSON()

const ticketRow = (t: Accessor<Row<typeof Tickets>>) => ({
  id: t.id,
  client_name: t.client_name,
  client_phone: t.client_phone,
  service_id: t.service_id,
  service_name: t.service_name,
  barber_id: t.barber_id,
  barber_name: t.barber_name,
  price: t.price,
  commission_pct: t.commission_pct,
  commission_amount: t.commission_amount,
  payment_method: t.payment_method,
  status: t.status,
  service_date: t.service_date,
  service_date_label: t.service_date_label,
  created_at: t.created_at,
})

/** The chair queue: everybody waiting plus whoever is in the chair right now. */
export const queueListQuery = () =>
  query(Tickets)
    .select(ticketRow)
    .filter((t) => t.status.eq('waiting').or(t.status.eq('in_chair')))
    .orderBy((t) => t.status.desc(), (t) => t.id.asc())
    .limit(50)
    .toJSON()

export const completedSalesQuery = (method?: PaymentMethod) => {
  const q = query(Tickets).select(ticketRow)
  q.filter((t) =>
    method ? t.status.eq('completed').and(t.payment_method.eq(method)) : t.status.eq('completed'),
  )
  return q.orderBy((t) => t.service_date.desc(), (t) => t.id.desc()).limit(100).toJSON()
}

/** Grouped totals per method. The trailing `select` projects the aggregate aliases — a group
 * without it returns the pre-group columns and every total reads blank. */
const paymentTotalsQuery = () =>
  query(Tickets)
    .select((t) => ({ status: t.status, payment_method: t.payment_method, price: t.price }))
    .filter((t) => t.status.eq('completed'))
    .group({
      by: { method: (t) => t.payment_method },
      aggregate: { ticket_count: agg.count((t) => t.id), total: agg.sum((t) => t.price) },
    })
    .select((g) => ({
      method: g.method,
      ticket_count: g.ticket_count,
      total: fn('coalesce', g.total, 0),
    }))
    .toJSON()

/**
 * One settled total for a fixed method tile.
 *
 * A grouped aggregate emits no row for a method that took no money, so the tile reads its value
 * through a one-row `@values` anchor and a correlated `@query` wrapped in `coalesce` — otherwise
 * the tile keeps a stale value (or blank) instead of showing 0.
 */
export const paymentMethodTotal = (method: PaymentMethod) => ({
  queries: {
    methods: { '@values': { columns: ['method'], rows: [[method]] } },
    paid_methods: paymentTotalsQuery(),
  },
  collection: { '@ref': 'methods' },
  select: {
    method: 'method',
    ticket_count: {
      $coalesce: [
        {
          '@query': {
            collection: { '@ref': 'paid_methods' },
            field: 'ticket_count',
            filter: { method: { $eq: method } },
          },
        },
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

export const expensesListQuery = () =>
  query(Expenses)
    .select((e) => ({
      id: e.id,
      category: e.category,
      amount: e.amount,
      note: e.note,
      expense_date: e.expense_date,
      expense_date_label: e.expense_date_label,
      created_at: e.created_at,
    }))
    .orderBy((e) => e.expense_date.desc(), (e) => e.id.desc())
    .limit(50)
    .toJSON()

/** Spend per category. A grouped aggregate is the only aggregate v2 allows, so the card lists
 * the categories instead of inventing a grand total tile. */
export const expensesByCategoryQuery = () =>
  query(Expenses)
    .select((e) => ({ category: e.category, amount: e.amount }))
    .group({
      by: { category: (e) => e.category },
      aggregate: { total: agg.sum((e) => e.amount), cnt: agg.count((e) => e.category) },
    })
    .select((g) => ({ category: g.category, total: fn('coalesce', g.total, 0), cnt: g.cnt }))
    .toJSON()

/** Queue KPIs (waiting, in the chair, settled today) derived from the tickets collection. */
export const queueSummaryQuery = () => ({
  queries: {
    anchor: { '@values': { columns: ['k'], rows: [['queue']] } },
    by_status: query(Tickets)
      .select((t) => ({ status: t.status, id: t.id, price: t.price }))
      .group({
        by: { status: (t) => t.status },
        aggregate: { cnt: agg.count((t) => t.id), total: agg.sum((t) => t.price) },
      })
      .select((g) => ({ status: g.status, cnt: g.cnt, total: fn('coalesce', g.total, 0) }))
      .toJSON(),
    today: query(Tickets)
      .select((t) => ({ status: t.status, id: t.id, price: t.price, service_date: t.service_date }))
      .filter((t) => t.status.eq('completed').and(t.service_date.eq(TODAY_EXPR)))
      .group({
        by: { status: (t) => t.status },
        aggregate: { cnt: agg.count((t) => t.id), total: agg.sum((t) => t.price) },
      })
      .select((g) => ({ status: g.status, cnt: g.cnt, total: fn('coalesce', g.total, 0) }))
      .toJSON(),
    barber_chairs: query(Barbers)
      .select((b) => ({ status: b.status, id: b.id }))
      .group({ by: { status: (b) => b.status }, aggregate: { cnt: agg.count((b) => b.id) } })
      .select((g) => ({ status: g.status, cnt: g.cnt }))
      .toJSON(),
  },
  collection: { '@ref': 'anchor' },
  select: {
    waiting_count: {
      $coalesce: [{ '@query': { collection: { '@ref': 'by_status' }, field: 'cnt', filter: { status: { $eq: 'waiting' } } } }, 0],
    },
    in_chair_count: {
      $coalesce: [
        { '@query': { collection: { '@ref': 'by_status' }, field: 'cnt', filter: { status: { $eq: 'in_chair' } } } },
        0,
      ],
    },
    completed_count: {
      $coalesce: [
        { '@query': { collection: { '@ref': 'by_status' }, field: 'cnt', filter: { status: { $eq: 'completed' } } } },
        0,
      ],
    },
    completed_total: {
      $coalesce: [
        { '@query': { collection: { '@ref': 'by_status' }, field: 'total', filter: { status: { $eq: 'completed' } } } },
        0,
      ],
    },
    today_total: { $coalesce: [{ '@query': { collection: { '@ref': 'today' }, field: 'total' } }, 0] },
    today_count: { $coalesce: [{ '@query': { collection: { '@ref': 'today' }, field: 'cnt' } }, 0] },
    available_barbers: {
      $coalesce: [
        { '@query': { collection: { '@ref': 'barber_chairs' }, field: 'cnt', filter: { status: { $eq: 'available' } } } },
        0,
      ],
    },
  },
  single: true,
})
