# Compilation — a v2 document to one SQLite statement

`V2Compiler.compile(doc)` walks the document and returns `{ sql, params, columns }`.
`V2Executor` runs it. Nothing else in the pipeline rewrites the SQL.

The generated statement uses short aliases (`r0`, `e1`, `w2`) and binds every value; the
excerpts below are the shape, with readable names.

## Source

```sql
-- { "collection": "orders" }
FROM (SELECT * FROM records WHERE collection_id = ?) AS o
```

The collection id is a bound parameter, resolved from the workspace schema. A `@ref` source is
the CTE name instead; `@values` becomes an inline `VALUES` table.

## Scalars and casts

```sql
-- { "total": { "$gte": 100 } } on a `number` field
CAST(json_extract(o.data, '$.total') AS REAL) >= ?
-- { "status": "completed" } on a `select` field
json_extract(o.data, '$.status') = ?
-- { "active": true } on a `boolean` field
json_extract(o.data, '$.active') = 1
```

The cast comes from the schema. Without one, values compare as text (the v1 behaviour).

## `expand` — an edge traversal

```sql
-- orders.customer is a ref: the id is in records.data['customer']
LEFT JOIN (SELECT * FROM records WHERE collection_id = ?) AS e1
       ON e1.id = json_extract(o.data, '$.customer')
      AND json_extract(e1.data, '$.active') = 1     -- expand.filter, inlined
```

With `select: {tier: "tier"}` the joined subquery also projects
`json_extract(data, '$.tier') AS tier`, which is what `customer.tier` resolves to.

A `many` relation is an id array on the owner:

```sql
LEFT JOIN (SELECT * FROM records WHERE collection_id = ?) AS e1
       ON e1.id IN (SELECT value FROM json_each(json_extract(o.data, '$.items')))
```

## `$in @ref` and `$nin @ref`

```sql
-- { "customer": { "$in": { "@ref": "vip" } } }
json_extract(o.data, '$.customer') IN (SELECT id FROM vip)

-- { "customer": { "$nin": { "@ref": "banned" } } }
NOT EXISTS (SELECT 1 FROM banned b WHERE b.id = json_extract(o.data, '$.customer'))
```

`$nin` is `NOT EXISTS` by construction: `NOT IN` drops every row when the set contains a NULL.

## `groupBy` / `aggregate` / `having` — a boundary

The aggregated stage becomes its own CTE, and the outer document reads it.

```sql
SELECT json_extract(o.data, '$.tier')            AS tier,
       strftime('%Y-%m-01 00:00:00', json_extract(o.data, '$.created_at')) AS month,
       COUNT(DISTINCT json_extract(o.data, '$.id')) AS orders,
       SUM(CAST(json_extract(o.data, '$.total') AS REAL)) AS revenue
FROM (SELECT * FROM records WHERE collection_id = ?) AS o
GROUP BY 1, 2
HAVING COUNT(DISTINCT json_extract(o.data, '$.id')) >= ?
   AND SUM(CAST(json_extract(o.data, '$.total') AS REAL)) > ?
```

`groupBy` entries that are expressions are emitted in the `GROUP BY` list and projected under
their alias; `having` predicates compile against the aggregate expressions, not the aliases.

## `window` — a second boundary

A window cannot share a `SELECT` with `GROUP BY`, so the compiler wraps the aggregated source
and windows it:

```sql
SELECT *,
       SUM(revenue) OVER (PARTITION BY tier ORDER BY month ASC
                          ROWS BETWEEN 2 PRECEDING AND CURRENT ROW) AS rolling_3m,
       LAG(revenue, 1) OVER (PARTITION BY tier ORDER BY month ASC)   AS prev_month,
       DENSE_RANK() OVER (PARTITION BY month ORDER BY revenue DESC)  AS rank_in_month
FROM (SELECT tier, month, revenue FROM … GROUP BY …) AS w
```

A document that windows a non-aggregated source is refused:
`'window' needs an aggregated source: group first, then window`.

## `@recursive`

```sql
WITH RECURSIVE org_tree AS (
  SELECT sr.id AS id, 0 AS depth
  FROM (SELECT * FROM records WHERE collection_id = ?) AS sr
  WHERE NOT EXISTS (SELECT 1 FROM _relations r
                    WHERE r.origin_rec_id = sr.id AND r.target_rec_id IS NOT NULL)  -- base: no edge
  UNION ALL
  SELECT sr.id AS id, org_tree.depth + 1 AS depth
  FROM (SELECT * FROM records WHERE collection_id = ?) AS sr
  JOIN org_tree ON org_tree.id = json_extract(sr.data, '$.manager')
)
```

The base case is edge-absence, the step joins the CTE being defined. The `WITH` prefix is
emitted once, at the top, with `RECURSIVE` when any named query is recursive.

## Set operations

```sql
-- { "@union": [a, b] }
SELECT * FROM (a) UNION SELECT * FROM (b)
-- @unionAll / @intersect / @except
```

## Ordering and paging

`orderBy`, `limit` and `offset` wrap the finished statement so an alias from any stage is
visible:

```sql
SELECT * FROM (<statement>) r ORDER BY month ASC, revenue DESC LIMIT ? OFFSET ?
```

## Parameters

Every value is bound, in SQL text order: the projection first, then `WHERE`, then `HAVING`,
then the trailing `LIMIT`/`OFFSET`. A parameter reused twice is bound twice, which is why the
compiler collects them while emitting rather than up front.
