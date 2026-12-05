/**
 * Type-level assertions, checked by `pnpm typecheck` (the file emits nothing at runtime).
 * A `@ts-expect-error` that stops erroring fails the build, which is what keeps the typed
 * accessor honest as the builder evolves.
 */
import { agg, defineCollection, field, query } from '../src/index.ts'

const Customer = defineCollection('customers', {
  tier: field.enum('gold', 'silver'),
  name: field.text(),
})

const Order = defineCollection('orders', {
  status: field.enum('open', 'closed'),
  total: field.number(),
  customer: field.ref(Customer),
  tags: field.array(field.text()),
})

query(Order).filter((o) => {
  o.status.eq('open')
  o.total.gte(10)
  o.customer.eq('c1')
  o.tags.anyIn(['vip'])

  // @ts-expect-error 'complet' is not a member of the status enum
  o.status.eq('complet')
  // @ts-expect-error 'missing' is not a declared field
  o.missing.eq(1)
  // @ts-expect-error total is a number, not a string
  o.total.eq('10')
  // @ts-expect-error a ref is its target id, not a number
  o.customer.eq(1)

  return o.total.gte(0)
})

query(Order)
  .group({
    by: { status: (o) => o.status },
    aggregate: { orders: agg.count(), revenue: agg.sum((o) => o.total) },
  })
  .having((g) => {
    g.orders.gte(1)
    g.revenue.gte(0)
    // @ts-expect-error `total` was not grouped and is not an aggregate
    g.total.gte(1)
    return g.orders.gte(1)
  })

export {}
