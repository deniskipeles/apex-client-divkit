# Cookbook

Recipes that show the whole document, not fragments. Each one runs on the device and in the
preview unchanged.

## Filtered list with a relation

```json
{
  "collection": "orders",
  "filter": { "$and": [
    { "status": "open" },
    { "total": { "$gte": 100 } }
  ] },
  "expand": { "customer": { "required": true, "select": { "tier": "tier" } } },
  "select": { "id": "id", "total": "total", "tier": "customer.tier" },
  "orderBy": [{ "total": "desc" }],
  "limit": 25
}
```

## Membership without a join

```json
{
  "queries": {
    "vip": {
      "collection": "customers",
      "select": { "id": "id" },
      "filter": { "tier": { "$in": ["gold", "platinum"] } }
    }
  },
  "collection": "orders",
  "filter": { "customer": { "$in": { "@ref": "vip" } } }
}
```

`$nin` against the same shape compiles to `NOT EXISTS`, so a NULL id in `vip` cannot drop the
whole result.

## Group, filter the groups, then window

```json
{
  "queries": {
    "agg": {
      "collection": "orders",
      "filter": { "status": "completed" },
      "groupBy": ["tier", { "expr": { "$date_trunc": ["month", "created_at"] }, "as": "month" }],
      "aggregate": { "orders": { "$count": "*" }, "revenue": { "$sum": "total" } }
    },
    "win": {
      "collection": { "@ref": "agg" },
      "window": {
        "running": { "fn": "sum", "field": "revenue", "partitionBy": ["tier"], "orderBy": [{ "month": "asc" }], "frame": { "preceding": 11, "following": 0 } },
        "prev":    { "fn": "lag", "field": "revenue", "partitionBy": ["tier"], "orderBy": [{ "month": "asc" }] }
      }
    }
  },
  "collection": { "@ref": "win" },
  "select": {
    "tier": "tier", "month": "month", "revenue": "revenue",
    "running": "running", "prev": "prev",
    "growth": { "$div": [{ "$sub": ["revenue", "prev"] }, "prev"] }
  },
  "orderBy": [{ "tier": "asc" }, { "month": "asc" }]
}
```

Three stages, three CTEs. `growth` is a plain expression over the window's output; it is not
a window over a window.

## Top N per group

SQL has no portable window-free form for this; the engine gives you the window:

```json
{
  "queries": {
    "ranked": {
      "collection": "products",
      "select": { "id": "id", "name": "name", "category": "category", "stock": "stock" },
      "window": { "rk": { "fn": "row_number", "partitionBy": ["category"], "orderBy": [{ "stock": "desc" }] } }
    }
  },
  "collection": { "@ref": "ranked" },
  "filter": { "rk": { "$lte": 3 } },
  "select": { "category": "category", "name": "name", "stock": "stock", "rank": "rk" }
}
```

A window over a raw collection is refused by the compiler — the `queries` stage exists so the
rank is computed before the filter.

## Recursive tree

```json
{
  "queries": {
    "tree": {
      "@recursive": {
        "unionAll": true,
        "base": {
          "collection": "sales_reps",
          "filter": { "manager": { "$null": true } },
          "select": { "id": "id", "depth": 0 }
        },
        "step": {
          "collection": "sales_reps",
          "join": { "collection": "tree", "on": { "sales_reps.manager": { "$ref": "tree.id" } } },
          "select": { "id": "id", "depth": { "$add": ["tree.depth", 1] } }
        }
      }
    }
  },
  "collection": { "@ref": "tree" },
  "select": { "id": "id", "depth": "depth" },
  "orderBy": [{ "depth": "asc" }]
}
```

## Pagination

```json
{ "collection": "orders", "orderBy": [{ "created": "desc" }], "limit": 25, "offset": 50 }
```

`limit`/`offset` wrap the finished statement, so they page any stage's output.

## Time window

```json
{
  "params": {
    "from": { "@interval": { "unit": "month", "amount": -6, "anchor": { "@now": true } } },
    "to": { "@now": true }
  },
  "collection": "orders",
  "filter": { "created_at": { "$gte": { "@param": "from" }, "$lt": { "@param": "to" } } }
}
```

## Inline lookup table

```json
{
  "queries": { "weights": { "@values": { "columns": ["region", "weight"], "rows": [["EU", 1], ["US", 2]] } } },
  "collection": "orders",
  "expand": { "region": { "select": { "code": "code" } } },
  "select": { "id": "id", "code": "region.code" }
}
```

## With the builder

The same recipes, typed:

```ts
const doc = query(Order)
  .filter((o) => o.status.eq('open'))
  .expand('customer', Customer, { pick: (c) => ({ tier: c.tier }) })
  .select((o) => ({ id: o.id, tier: col('customer.tier') }))
  .orderBy((o) => o.total.desc())
  .limit(25)
  .toJSON()
```
