import { defineCollection, field } from '@apex/query/schema'

/**
 * The rider's three collections, authored once with `@apex/query/schema`.
 *
 * `toJSON()` emits the document the engine stores, so the builders are the source and the
 * exported JSON is derived. `Routes` / `Trips` / `Expenses` also type the v2 queries in
 * `queries.ts`, which is why both forms are exported.
 */

export const Routes = defineCollection(
  'routes',
  {
    // `minLength: 1` makes an empty label fail validation so `db.upsert` returns an error
    // and the Add Route modal stays open instead of silently accepting a blank name.
    label: field.text({ required: true, unique: true, minLength: 1, maxLength: 80 }),
    use_count: field.number({ min: 0 }),
    // Sortable `yyyy-MM-dd HH:mm:ss` stamp, so "recently used" is real ordering rather than
    // the lifetime count. Empty on the seeded routes, which fall back to `use_count`.
    last_used: field.text(),
    last_fare: field.number({ min: 0 }),
    created_at: field.text(),
  },
  {
    id: 1,
    // Starter routes seeded on first workspace open; re-ranked automatically as trips are logged.
    seed: [
      { label: 'Stage -> Market', use_count: 14, last_fare: 100, created_at: 'Saved' },
      { label: 'Town -> Estate', use_count: 11, last_fare: 150, created_at: 'Saved' },
      { label: 'Town -> Airport', use_count: 8, last_fare: 300, created_at: 'Saved' },
      { label: 'School Run', use_count: 6, last_fare: 100, created_at: 'Saved' },
      { label: 'Parcel Delivery', use_count: 4, last_fare: 200, created_at: 'Saved' },
    ],
  },
)

export const Trips = defineCollection(
  'trips',
  {
    route_id: field.text(),
    route_label: field.text({ required: true }),
    fare: field.number({ min: 0, required: true }),
    method: field.enum('cash', 'mpesa'),
    // The calendar day the trip was logged (`yyyy-MM-dd`), so "today" is an equality filter.
    // `created` is the engine's epoch stamp and `created_at` is what the rider reads.
    trip_date: field.text(),
    created_at: field.text(),
  },
  { id: 2, seed: [] },
)

export const Expenses = defineCollection(
  'expenses',
  {
    category: field.enum('fuel', 'oil', 'repair', 'other'),
    category_label: field.text(),
    amount: field.number({ min: 0, required: true }),
    note: field.text(),
    // See `Trips.trip_date`: the day an expense belongs to, not just when it was typed.
    expense_date: field.text(),
    created_at: field.text(),
  },
  { id: 3, seed: [] },
)

export const routes = Routes.toJSON()
export const trips = Trips.toJSON()
export const expenses = Expenses.toJSON()