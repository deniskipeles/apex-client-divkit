import { describe, expect, it } from 'vitest'
import { WorkspaceMemoryDb } from '@apex/pos-ui/android-runtime'
import { dispatchWorkspaceUrl } from '../client/src/workspace/toolRuntime'
import { barbers, expenses, services, tickets } from '../workspaces/kinyozi-management/src/collections.ts'
import {
  bookableServicesQuery,
  expensesByCategoryQuery,
  paymentMethodTotal,
  queueListQuery,
  onDutyBarbersQuery,
  queueSummaryQuery,
  servicesListQuery,
  servicesSearchQuery,
} from '../workspaces/kinyozi-management/src/queries.ts'

const TODAY = '2026-12-23'

const shopDb = () => new WorkspaceMemoryDb([services, barbers, tickets, expenses] as never)

const run = (
  db: WorkspaceMemoryDb,
  url: string,
  payload: Record<string, unknown>,
  variables: Record<string, string> = { 'kinyozi.today': TODAY },
) => dispatchWorkspaceUrl(url, payload, variables, { db })

const query = (
  db: WorkspaceMemoryDb,
  payload: Record<string, unknown>,
  output: Record<string, string>,
  variables?: Record<string, string>,
) => run(db, 'local-db://op/db.query', { ...payload, output }, variables)

const rowsOf = (report: { updates: Record<string, unknown> }, variable: string) =>
  JSON.parse(String(report.updates[variable])) as Array<Record<string, unknown>>

describe('kinyozi management cards', () => {
  it('lists the menu and narrows it from the search field', async () => {
    const db = shopDb()
    const list = await query(db, servicesListQuery(), {
      _json: 'kinyozi.services_json',
      _count: 'kinyozi.services_count',
    })

    expect(list.status).toBe('ok')
    expect(list.updates['kinyozi.services_count']).toBe(5)
    const names = rowsOf(list, 'kinyozi.services_json').map((row) => row.name)
    expect(names).toContain('Fade Cut')
    expect(names).toContain('Kids Cut')

    const search = await query(db, servicesSearchQuery('Shave'), {
      _json: 'kinyozi.services_json',
      _count: 'kinyozi.services_count',
    })
    expect(search.updates['kinyozi.services_count']).toBe(1)
    expect(rowsOf(search, 'kinyozi.services_json')[0].name).toBe('Clean Shave')
  })

  it('keeps the queue to the shop floor, not the settled backlog', async () => {
    const db = shopDb()
    const queue = await query(db, queueListQuery(), {
      _json: 'kinyozi.queue_json',
      _count: 'kinyozi.queue_count',
    })

    expect(queue.updates['kinyozi.queue_count']).toBe(2)
    const statuses = rowsOf(queue, 'kinyozi.queue_json').map((row) => row.status).sort()
    expect(statuses).toEqual(['in_chair', 'waiting'])
  })

  it("derives the queue KPIs and zero-fills a method that took no money", async () => {
    const db = shopDb()
    const summary = await query(db, queueSummaryQuery(), {
      waiting_count: 'kinyozi.waiting_count',
      in_chair_count: 'kinyozi.in_chair_count',
      completed_count: 'kinyozi.completed_count',
      completed_total: 'kinyozi.completed_total',
      today_total: 'kinyozi.today_total',
      today_count: 'kinyozi.today_count',
      available_barbers: 'kinyozi.available_barbers',
    })

    expect(summary.status).toBe('ok')
    expect(Number(summary.updates['kinyozi.waiting_count'])).toBe(1)
    expect(Number(summary.updates['kinyozi.in_chair_count'])).toBe(1)
    expect(Number(summary.updates['kinyozi.today_count'])).toBe(1)
    expect(Number(summary.updates['kinyozi.today_total'])).toBe(300)
    expect(Number(summary.updates['kinyozi.available_barbers'])).toBe(2)

    const mpesa = await query(db, paymentMethodTotal('M-Pesa'), {
      total: 'kinyozi.total_mpesa',
      ticket_count: 'kinyozi.count_mpesa',
    })
    expect(Number(mpesa.updates['kinyozi.total_mpesa'])).toBe(300)
    expect(Number(mpesa.updates['kinyozi.count_mpesa'])).toBe(1)

    // The seeded shop has taken no card money: the tile must read 0, not stay blank.
    const card = await query(db, paymentMethodTotal('Card'), {
      total: 'kinyozi.total_card',
      ticket_count: 'kinyozi.count_card',
    })
    expect(card.status).toBe('ok')
    expect(Number(card.updates['kinyozi.total_card'])).toBe(0)
    expect(Number(card.updates['kinyozi.count_card'])).toBe(0)
  })

  it('moves a settled cut from the queue into its payment tile', async () => {
    const db = shopDb()
    const settled = await run(db, 'local-db://op/db.update', {
      collection: 'tickets',
      id: 'tkt_3',
      data: { status: 'completed', payment_method: 'Cash', commission_amount: 80 },
    })
    expect(settled.status).toBe('ok')

    const queue = await query(db, queueListQuery(), { _count: 'kinyozi.queue_count' })
    expect(Number(queue.updates['kinyozi.queue_count'])).toBe(1)

    const cash = await query(db, paymentMethodTotal('Cash'), { total: 'kinyozi.total_cash' })
    expect(Number(cash.updates['kinyozi.total_cash'])).toBe(200)

    const summary = await query(db, queueSummaryQuery(), { today_total: 'kinyozi.today_total' })
    expect(Number(summary.updates['kinyozi.today_total'])).toBe(500)
  })

  it('writes a walk-in as waiting and leaves the settled totals alone', async () => {
    const db = shopDb()
    const added = await run(db, 'local-db://op/db.upsert', {
      collection: 'tickets',
      id: '',
      data: {
        client_name: 'Peter Kamau',
        client_phone: '',
        service_id: 'svc_kids',
        service_name: 'Kids Cut',
        barber_id: 'brb_2',
        barber_name: 'Kevin Mwangi',
        price: 200,
        commission_pct: 40,
        commission_amount: 0,
        payment_method: 'M-Pesa',
        status: 'waiting',
        service_date: TODAY,
      },
      output: { errors_json: 'kinyozi.queue_errors' },
    })
    expect(added.status).toBe('ok')

    const queue = await query(db, queueListQuery(), {
      _json: 'kinyozi.queue_json',
      _count: 'kinyozi.queue_count',
    })
    expect(queue.updates['kinyozi.queue_count']).toBe(3)
    expect(rowsOf(queue, 'kinyozi.queue_json').map((row) => row.client_name)).toContain('Peter Kamau')

    const summary = await query(db, queueSummaryQuery(), { today_total: 'kinyozi.today_total' })
    expect(Number(summary.updates['kinyozi.today_total'])).toBe(300)
  })

  it('offers only bookable services and barbers who are on duty', async () => {
    const db = shopDb()
    const hidden = await run(db, 'local-db://op/db.update', {
      collection: 'services',
      id: 'svc_kids',
      data: { active: false },
    })
    expect(hidden.status).toBe('ok')

    const bookable = await query(db, bookableServicesQuery(), { _json: 'kinyozi.bookable_services_json' })
    expect(rowsOf(bookable, 'kinyozi.bookable_services_json').map((row) => row.name)).not.toContain('Kids Cut')

    // `brb_3` is seeded off duty, so the walk-in picker must not offer chair 3.
    const onDuty = await query(db, onDutyBarbersQuery(), { _json: 'kinyozi.on_duty_barbers_json' })
    expect(rowsOf(onDuty, 'kinyozi.on_duty_barbers_json').map((row) => row.name)).toEqual([
      'Brian Otieno',
      'Kevin Mwangi',
    ])
  })

  it('groups shop spend by category', async () => {
    const db = shopDb()
    await run(db, 'local-db://op/db.upsert', {
      collection: 'expenses',
      id: '',
      data: { category: 'Blades', amount: 150, note: 'Second pack', expense_date: TODAY },
    })

    const grouped = await query(db, expensesByCategoryQuery(), {
      _json: 'kinyozi.expense_categories_json',
    })
    expect(grouped.status).toBe('ok')
    const rows = rowsOf(grouped, 'kinyozi.expense_categories_json')
    expect(rows).toHaveLength(1)
    expect(rows[0].category).toBe('Blades')
    expect(Number(rows[0].total)).toBe(350)
  })

  it('refuses to delete a service a ticket still points at', async () => {
    const db = shopDb()
    const refused = await run(db, 'local-db://op/db.delete', { collection: 'services', id: 'svc_fade' })
    expect(refused.status).toBe('failed')
    expect(String(refused.updates['user.engine_error'])).toContain('deactivate')

    const unused = await run(db, 'local-db://op/db.delete', { collection: 'services', id: 'svc_dye' })
    expect(unused.status).toBe('ok')

    const list = await query(db, servicesListQuery(), { _count: 'kinyozi.services_count' })
    expect(list.updates['kinyozi.services_count']).toBe(4)
  })
})
