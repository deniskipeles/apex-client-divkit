# `@apex/query` — typed collections and queries

`packages/query` ships two entry points:

| Import | Purpose |
| :--- | :--- |
| `@apex/query/schema` | `defineCollection` + `field` — emits the collection document |
| `@apex/query` | `query` + expressions — emits the ApexQuery v2 document |

Both emit JSON. Neither runs a query: the device compiles the document, the preview
interprets it. There is deliberately **no `toSQL()`** — a third SQL emitter would be a third
implementation to keep in sync, and the only SQL that matters is what the device runs. Use
`explain()` to see the stage list, and the dev-server to run the document.

## Collections

```ts
import { defineCollection, field } from '@apex/query/schema'

export const Customer = defineCollection(
  'customers',
  {
    name: field.text().required(),
    tier: field.enum('bronze', 'gold', 'platinum'),
    active: field.boolean().default(true),
    region: field.text().sqlIndexed(),
  },
  { id: 1, seed: [{ id: 'c1', name: 'Ada', tier: 'gold', active: true }] },
)

export const Order = defineCollection(
  'orders',
  {
    customer: field.ref(Customer),
    status: field.enum('open', 'closed'),
    total: field.numeric(12, 2).required(),
    tags: field.array(field.text()),
    metadata: field.json<{ channel?: string }>(),
    created_at: field.timestamptz(),
  },
  {
    id: 2,
    lookup: { field: 'status', secondary: 'total' },
    references: [{ collection: 'order_items', field: 'order', restrictDelete: true }],
    seed: [{ id: 'o1', customer: 'c1', status: 'open', total: 20, tags: ['vip'] }],
  },
)
```

`Order.toJSON()` is the collection document described in [schema.md](schema.md):
`fields` in the engine's own types (`enum` → `select` + `options`, `array` → `json`,
`timestamptz` → `date`), refs and many-relations split into `relations`, plus `policies`,
`lookup`, `references` and `seed`.

### `field` factories

| Factory | Row type | Emits |
| :--- | :--- | :--- |
| `field.text(opts)` | `string` | `{type: "string"}` |
| `field.uuid(opts)` | `string` | `{type: "string"}` |
| `field.number(opts)` | `number` | `{type: "number"}` |
| `field.numeric(p, s, opts)` | `number` | `{type: "number"}` |
| `field.bigint(opts)` | `number` | `{type: "number"}` |
| `field.boolean(opts)` | `boolean` | `{type: "boolean"}` |
| `field.timestamptz(opts)` / `field.date(opts)` | `string` | `{type: "date"}` |
| `field.enum('a', 'b')` | `'a' \| 'b'` | `{type: "select", options: […]}` |
| `field.array(field.text())` | `string[]` | `{type: "json"}` |
| `field.json<T>()` | `T` | `{type: "json"}` |
| `field.ref(Customer)` | `string` (the id) | `{type: "string"}` + a `one` relation |
| `field.many(OrderItem)` | `string[]` (ids) | `{type: "json"}` + a `many` relation |

Modifiers are chainable and return a new field: `.required()`, `.optional()`, `.unique()`,
`.sqlIndexed()`, `.uid(name)`, `.generated()`, `.default(value)`. `field.ref(...)` adds
`.denormalized()`, which also emits a `<name>_id` scalar mirror.

### Engine blocks the builder does not model

`aggregates`, `canonical` and `append` are collection-schema blocks with no typed surface yet.
Pass them through with `schema` and they are merged into the emitted document after the derived
keys:

```ts
export const Orders = defineCollection(
  'orders',
  { total: field.number({ min: 0 }), item_count: field.number({ min: 0 }) },
  {
    schema: {
      aggregates: [
        {
          target: 'order_lines',
          foreign_field: 'order_id',
          outputs: { total: 'round2(sum(unit_price * quantity))' },
          commit_status: 'submitted',
        },
      ],
      canonical: { child: 'order_lines', child_json_key: 'lines_json' },
    },
  },
)
```

`fields`, `relations` and `policies` are derived from the field map, so passing them throws.

`Row<typeof Order>` is the row type the engine returns: the declared fields plus `id`,
`created` and `updated`.

## Queries

```ts
import { agg, case_, col, lit, param, query } from '@apex/query'

const report = query(Order)
  .params({ minOrders: 3, revenueFloor: 10_000 })
  .filter((o) => o.status.eq('completed').and(o.total.between(1, 100_000)))
  .expand('customer', Customer, { required: true, pick: (c) => ({ tier: c.tier }) })
  .group({
    by: { tier: (o) => col('customer.tier') },
    aggregate: { orders: agg.count(), revenue: agg.sum((o) => o.total) },
  })
  .having((g) => g.orders.gte(param('minOrders')).and(g.revenue.gt(param('revenueFloor'))))
  .window((w) => ({
    running: w.sum('revenue').partitionBy('tier').orderBy({ tier: 'asc' }).rows(1, 0),
  }))
  .select((g) => ({
    tier: col('tier'),
    orders: col('orders'),
    revenue: col('revenue'),
    running: col('running'),
    per_order: col('revenue'),
  }))
  .orderBy((g) => g.revenue.desc())
  .limit(100)

report.toJSON()   // the ApexQuery v2 document
report.explain()  // the stage list, for debugging
```

### Builder surface

| Method | Wire key | Notes |
| :--- | :--- | :--- |
| `params(values)` | `params` | bound by name for `param(...)` |
| `with(name, sub)` | `queries` | named CTE; `ref(name)` / `queryRef(name)` read it |
| `filter(fn)` / `where(fn)` | `filter` | repeated calls AND together |
| `expand(alias, Collection, {required, pick, filter})` | `expand` | `pick` renames target fields |
| `select(fn)` | `select` | `{alias: FieldRef \| Expr \| literal}` |
| `group({by, aggregate})` | `groupBy` + `aggregate` | returns a `GroupedQuery` |
| `.having(fn)` | `having` | grouped only |
| `.window(fn)` | `window` | grouped only; the device refuses a window over a raw source |
| `orderBy(...)` | `orderBy` | `o.total.desc()`, `{total: 'desc'}`, or a callback |
| `limit` / `offset` / `distinct` | same | |

`toJSON()` serialises in the canonical sibling order, so two builders that mean the same
thing produce the same document.

### Typed accessors

The accessor is typed by the collection:

```ts
query(Order).filter((o) => {
  o.status.eq('open')      // 'open' | 'closed'
  o.total.gte(10)          // number
  o.customer.eq('c1')      // the ref's id
  // o.status.eq('complet')  ← type error: not a member of the enum
  // o.missing.eq(1)         ← type error: not a field
  return o.total.gte(0)
})
```

After `.group({by})`, the accessor only carries the group aliases and the aggregates —
referencing a column that was not grouped is a type error, not a runtime one.

A ref is a `string` id in this engine's storage model, so `o.customer` is not a nested row.
Use `expand(..., {pick})` and read the renamed values as `col('customer.tier')`.

### Expressions

| Helper | Emits |
| :--- | :--- |
| `lit(v)` | `{"@literal": v}` |
| `param('name')` | `{"@param": "name"}` |
| `now()` / `interval(unit, amount, anchor?)` / `ago(unit, n)` | `{"@now": true}` / `{"@interval": …}` |
| `col('a.b')` | the column reference `"a.b"` |
| `ref('cte')` | `{"@ref": "cte"}` (use as an `$in` operand) |
| `fn(name, ...args)` | `{"$fn": {"name": …, "args": […]}}` |
| `sum/avg/min/max/count/countDistinct` | the aggregate operator |
| `dateTrunc(unit, v)` / `round(v, n)` | `{"$date_trunc": …}` / `{"$round": …}` |
| `add/sub/mul/div` | arithmetic operators |
| `cast('INTEGER', v)` | `{"@cast": {"to": …, "value": …}}` |
| `case_().when(p, v).otherwise(v)` | `{"@case": {"cases": […], "else": …}}` |
| `scalarQuery(builder)` | `{"@query": …}` |
| `raw(sql)` | `{"@raw": {"sql": …}}` — audited, avoid |

`agg.sum(o => o.total)` is an aggregate *pick*: it is resolved against the group's accessor
when the group is built.

### Set operations, recursion, values

```ts
import { recursive, unionAll, values, queryRef } from '@apex/query'

unionAll(query(Order).filter((o) => o.status.eq('open')), query(Order).filter((o) => o.status.eq('closed')))
  .toJSON()   // { "@unionAll": [ … ] }

const org = recursive({
  base: query(Rep).filter((r) => r.manager.isNull()).select((r) => ({ id: r.id, depth: lit(0) })),
  step: query(Rep)
    .joinCte('org_tree', { 'sales_reps.manager': 'org_tree.id' })
    .select((r) => ({ id: r.id, depth: add(col('org_tree.depth'), 1) })),
})
```

`values(['month', 'weight'], [['2026-01', 1]])` produces an inline `@values` table.

## Where the JSON goes

- A workspace's `collections/*.json` is generated from these `toJSON()` calls, so a schema is
  authored once, in TypeScript.
- A card carries the query document in its `tools://`/`local-db://` action payload.
- The dev-server preview and the handset both read the same document.

## Tests

`apps/dev-server/tests/query/builder.test.ts` pins the emitted documents *and* runs them
through the shared interpreter, so a builder change that would not run on a device fails in
CI. `packages/query/tests/types.test.ts` holds the type-level assertions (`@ts-expect-error`),
checked by `pnpm typecheck`.
