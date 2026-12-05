# ApexQuery v2 document reference

A v2 query is the same sibling object as v1 with extra keys. It compiles to **one** SQLite
statement (`V2Compiler.kt`) and is interpreted by the preview (`v2Query.ts`).

## Detection

A payload is v2 when it carries any of: `params`, `queries`, `expand`, `aggregate`,
`having`, `window`, `groupBy`, `union`, `unionAll`, `union_all`, `intersect`, `except`,
`@recursive`, `@union`, `@unionAll`, `@intersect`, `@except`, `@values`, `@query`, `@ref`
(`$` spellings are accepted too), **or** when `select` / `collection` is an object instead of
an array/name. Everything else is v1 and takes the old path untouched.

## Stage order

The canonical order the builder emits, and the order a reader should assume:

```
params, queries, collection, filter, expand, select,
groupBy, aggregate, having, window, orderBy, limit, offset, distinct
```

The compiler does not reorder your keys — it compiles the stages it finds — but the
dependencies are enforced:

| Rule | Error |
| :--- | :--- |
| `groupBy` without `aggregate` | `'groupBy' requires 'aggregate'` |
| `aggregate` without `groupBy` | `'aggregate' needs 'groupBy'` |
| `having` without `aggregate` | `'having' requires 'aggregate'` |
| `window` over a non-aggregated source | `'window' needs an aggregated source: group first, then window` |
| `@recursive` outside `queries` | `@recursive belongs in a named query under 'queries'` |

`window` cannot share a statement with `GROUP BY` (SQL forbids it), which is why the compiler
puts the aggregated stage in its own CTE and windows that.

## `collection` / `from`

```jsonc
{ "collection": "orders" }                  // a collection name
{ "collection": { "@ref": "order_enriched" } }  // a named CTE
{ "collection": { "@values": { "columns": ["m", "w"], "rows": [["2026-01", 1]] } } }
```

`from` is an accepted alias for `collection`.

## `params`

Named values for `{"@param": "name"}`. The compiler binds them as SQL parameters in text
order, so a card never interpolates a value into SQL.

```json
{ "params": { "minOrders": 3, "tiers": ["gold", "platinum"], "end": { "@now": true } } }
```

## `queries` and `@ref`

`queries` declares named CTEs, in dependency order. Each entry is a document, or one of the
directives `@recursive` / `@values` / a set operation.

```json
{
  "queries": {
    "vip": { "collection": "customers", "select": { "id": "id" }, "filter": { "tier": "gold" } }
  },
  "collection": "orders",
  "filter": { "customer": { "$in": { "@ref": "vip" } } }
}
```

`@ref` is legal in three positions:

| Position | Emits |
| :--- | :--- |
| `collection` | the CTE as the FROM source |
| right-hand side of `$in` / `$nin` | `IN (SELECT …)` / `NOT EXISTS (…)` |
| an expression | a scalar subquery (`(SELECT <first column> FROM <cte> LIMIT 1)`) |

## `filter`

A predicate tree. A key is a field, `$and`, `$or`, `$not` or `$expr`; a value is a literal or
`{ "$op": … }`. See [operators.md](operators.md).

```json
{
  "filter": {
    "$and": [
      { "status": "completed" },
      { "total": { "$between": [1, 100000] } },
      { "created_at": { "$gte": { "@param": "windowStart" } } },
      { "$or": [{ "channel": "web" }, { "channel": "mobile" }] }
    ]
  }
}
```

The array form from v1 (`[{field, op, value}]`) is still accepted and is ANDed.

## `expand`

Traverse a relation declared in the schema. The row stores the target id (or an id array for
`many`) under the relation name.

```json
{
  "expand": {
    "customer": {
      "required": false,
      "select": { "tier": "tier", "name": "customer_name" },
      "filter": { "active": true }
    }
  }
}
```

- `required: true` emits `JOIN`; otherwise `LEFT JOIN`.
- `select` renames target fields; read them back as `customer.tier` / `customer.customer_name`.
- `filter` is inlined into the join's `ON`, so it narrows the traversal, not the outer rows.
- `expand` needs a schema: `Collection 'x' has no schema; expand needs one`.

## `select`

An object of `{ alias: expression }`, or an array of `{ expr | field, as }`.

```json
{
  "select": {
    "order_id": "id",
    "tier": "customer.tier",
    "value_band": { "@case": { "cases": [{ "when": { "$lt": ["total", 50] }, "then": "small" }], "else": "large" } },
    "total_cents": { "@cast": { "to": "INTEGER", "value": { "$mul": ["total", 100] } } },
    "units": { "@query": { "collection": "item_agg", "field": "units", "filter": { "order_id": { "$ref": "id" } } } }
  }
}
```

A bare string in expression position is a column (`"tier"`, `"customer.tier"`), not a
literal. Use `@literal` for a literal string.

## `groupBy` / `aggregate` / `having`

```json
{
  "collection": { "@ref": "order_enriched" },
  "groupBy": ["tier", { "expr": { "$date_trunc": ["month", "created_at"] }, "as": "month" }],
  "aggregate": {
    "orders": { "$countDistinct": "order_id" },
    "revenue": { "$sum": "total" }
  },
  "having": {
    "$and": [
      { "orders": { "$gte": { "@param": "minOrders" } } },
      { "revenue": { "$gt": { "@param": "revenueFloor" } } }
    ]
  }
}
```

- `groupBy` entries are field names or `{ expr, as }`; the alias is what `select` reads.
- Aggregates: `$sum`, `$avg`, `$min`, `$max`, `$count`, `$countDistinct`.
- `having` is a predicate over the group and aggregate aliases.
- The compiler emits a new CTE for this stage; `select` on the same document projects its
  output.

## `window`

Runs over the aggregated rows, in its own CTE.

```json
{
  "collection": { "@ref": "order_aggregated" },
  "window": {
    "rolling_3m": { "fn": "sum", "field": "revenue", "partitionBy": ["tier"], "orderBy": [{ "month": "asc" }], "frame": { "preceding": 2, "following": 0 } },
    "prev_month": { "fn": "lag", "field": "revenue", "partitionBy": ["tier"], "orderBy": [{ "month": "asc" }] },
    "rank_in_month": { "fn": "dense_rank", "partitionBy": ["month"], "orderBy": [{ "revenue": "desc" }] }
  }
}
```

Functions: `sum`, `avg`, `min`, `max`, `count` (need `field` and honour `frame`),
`row_number`, `rank`, `dense_rank`, `ntile` (`buckets`), `lag` / `lead` (`field`, `offset`),
`first_value` / `last_value` (`field`).

`frame` is `{preceding, following}` in rows; `{preceding: 2, following: 0}` is
`ROWS BETWEEN 2 PRECEDING AND CURRENT ROW`.

A derived column (`mom_growth`) is a plain expression in the **final** `select` over the
window aliases — not a window over a window.

## Set operations

```json
{ "queries": { "both": { "@union": [ {"collection": "a"}, {"collection": "b"} ] } } }
```

`@union`, `@unionAll` (also `unionAll` / `union_all`), `@intersect`, `@except`. Each entry is
a full document.

## `@recursive`

```json
{
  "queries": {
    "org_tree": {
      "@recursive": {
        "unionAll": true,
        "base": {
          "collection": "sales_reps",
          "filter": { "manager": { "$null": true } },
          "select": { "id": "id", "depth": 0 }
        },
        "step": {
          "collection": "sales_reps",
          "join": { "collection": "org_tree", "on": { "sales_reps.manager": { "$ref": "org_tree.id" } } },
          "select": { "id": "id", "depth": { "$add": ["org_tree.depth", 1] } }
        }
      }
    }
  }
}
```

The base case is edge-absence (`manager` is null / has no edge); the step joins the CTE being
defined. The preview caps the frontier at 200 iterations so a cyclic graph terminates.

## `@values`

```json
{ "weights": { "@values": { "columns": ["month", "weight"], "rows": [["2026-01", 1], ["2026-02", 2]] } } }
```

## `@case` / `@cast` / `@query` / `@literal` / `@raw`

| Directive | Shape | Notes |
| :--- | :--- | :--- |
| `@case` | `{cases: [{when, then}], else}` | `then`/`else` are values; a bare string is a literal here |
| `@cast` | `{to, value}` | `INTEGER`, `REAL`, `TEXT` |
| `@query` | a document | arity follows position: scalar, `$in` set, `EXISTS` |
| `@literal` | a value | forces a literal where a string would be read as a column |
| `@raw` | `{sql}` | last resort; audit-flagged, avoid |
| `@now` / `@interval` | `true` / `{unit, amount, anchor}` | epoch milliseconds |

## Errors worth knowing

| Message | Cause |
| :--- | :--- |
| `Missing 'collection' (a name or {"@ref": …})` | no source |
| `Unknown collection 'x'` | the collection is not in the workspace |
| `Unknown query '@ref x'` | `@ref` to a CTE that is not declared (or declared later) |
| `'x' is not a relation on 'y'` | `expand` on a field the schema does not declare as a relation |
| `window entry needs 'fn'` | malformed window |
| `this window function needs 'field'` | `sum`/`avg`/`lag`/… without `field` |
| `Unknown operator '$x'` | typo in an expression operator |
| `@values is a named query, not an expression` | `@values` used inline |
