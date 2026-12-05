# Filter operators and expression functions

Two positions, two grammars:

- **Predicate position** — a `filter`, `having`, `expand.filter`, `@case.when`: a key is a
  field or `$and` / `$or` / `$not` / `$expr`.
- **Expression position** — `select`, `groupBy.expr`, an operator's arguments: a bare string
  is a **column**; use `@literal` for text.

A filter's right-hand side is a **value** position: a bare string there is a literal.
That distinction is the one that bites most often.

## Filter operators

Both forms are accepted: the v1 array `[{field, op, value}]` and the v2 object
`{field: {$op: value}}`. Entries in an array are ANDed.

| Op | Aliases | SQL | In memory |
| :--- | :--- | :--- | :--- |
| `$eq` | `=`, `eq` | `=` | loose equality (numbers compare numerically) |
| `$ne` | `!=`, `<>`, `neq` | `!=` | negation |
| `$gt` / `$gte` / `$lt` / `$lte` | `>`, `>=`, `<`, `<=` | same | same |
| `$in` / `$nin` | `in`, `nin` | `IN (…)` / `NOT IN (…)`, or `NOT EXISTS` for `@ref` | membership |
| `$like` | `like` | `LIKE` | anchored regex, case-insensitive |
| `$contains` | `contains` | `LIKE '%' || ? || '%'` | substring, case-insensitive |
| `$between` | `between` | `BETWEEN ? AND ?` (inclusive) | inclusive range |
| `$null` | `null` | `IS NULL` / `IS NOT NULL` (`false` negates) | same |
| `$notNull` | `notnull` | `IS NOT NULL` | same |
| `$anyIn` | `anyIn` | `EXISTS (SELECT 1 FROM json_each(col) WHERE value IN (…))` | array intersection |
| `$allIn` | `allIn` | `(SELECT COUNT(DISTINCT value) FROM json_each(col) WHERE value IN (…)) = n` | superset |
| `$noneIn` | `noneIn` | `NOT EXISTS (…)` | disjoint |
| `$ref` | `ref` | compares to another column of the same row | same |

Empty operands are decided at plan time: `$anyIn []` is `1=0`; `$allIn []` and `$noneIn []`
are `1=1` (vacuously true). `$between` with fewer than two bounds throws.

An unknown `$`/`_` operator throws (`Unknown filter operator '$regex'`); it is never treated
as equality, because "matches nothing" reads like "no rows" rather than "bad card".

## `$in` / `$nin` with a reference

```json
{ "customer_id": { "$in":  { "@ref": "vip_customers" } } }
{ "customer_id": { "$nin": { "@ref": "banned_ids" } } }
```

- `$in` compiles to `IN (SELECT …)`.
- `$nin` compiles to `NOT EXISTS (…)`, never `NOT IN`: a NULL in the referenced set would
  otherwise silently drop every row. This is a planner invariant, not a card choice.

`$in` also accepts `{ "@param": "tiers" }` (a bound array) and `{ "@query": {…} }`.

## Expression operators

One grammar: `{"$name": [args]}`. `{"$fn": {"name": …, "args": […]}}` is the same thing with
a spelled-out name.

| Group | Operators |
| :--- | :--- |
| arithmetic | `$add`, `$sub`, `$mul`, `$div`, `$mod`, `$neg`, `$round`, `$abs` |
| comparison | `$eq`, `$ne`, `$gt`, `$gte`, `$lt`, `$lte` |
| logic | `$and`, `$or`, `$not` |
| text | `$lower`, `$upper`, `$length`, `$trim`, `$coalesce`, `$concat` |
| date | `$date_trunc`, `$year`, `$month`, `$day` |
| aggregate | `$count`, `$sum`, `$avg`, `$min`, `$max`, `$countDistinct` |

`$date_trunc` takes `[unit, value]` with `year`, `month`, `day`, `hour` or `minute`.

## Type casts

The compiler casts from the schema, not from the value: a `number` field becomes
`CAST(json_extract(…) AS REAL)` in arithmetic and comparison, a `boolean` becomes
`… = 1`, a `date` compares as text. Without a schema (v1) everything compares as text.

`@cast` is the explicit escape when a card wants a different type:

```json
{ "@cast": { "to": "INTEGER", "value": { "$mul": ["total", 100] } } }
```

## Preview parity

The browser interpreter implements the same table (`evalPredicate` / `evalOperator` in
`packages/pos-ui/src/android-runtime/v2Query.ts`). Two deliberate differences:

- `@raw` has no browser equivalent and throws rather than guessing.
- A JSON array column arrives in the preview as its stored JSON text, so array membership
  parses the text first (`asList`); the device uses `json_each` directly.
