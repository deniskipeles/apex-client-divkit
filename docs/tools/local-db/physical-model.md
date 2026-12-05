# Physical model — records and relations

Every collection is a filtered view of two tables. There is no table per collection.

```sql
CREATE TABLE records (
  id            text PRIMARY KEY,
  collection_id integer NOT NULL,
  data          text NOT NULL DEFAULT '{}',   -- JSON
  created       text NOT NULL,
  updated       text NOT NULL
);

CREATE TABLE _relations (                     -- only edges that need storage
  origin_rec_id text NOT NULL,
  target_rec_id text NOT NULL,
  properties    text
);
```

```sql
-- conceptually; the planner inlines this, it never creates a view
orders ≡ SELECT * FROM records WHERE collection_id = <orders id>
```

## What a field is

A collection schema declares three kinds of field, and each compiles differently.

| Kind | Stored as | Compiled access |
| :--- | :--- | :--- |
| scalar | `records.data -> '<field>'` | `json_extract(r.data, '$.<field>')`, cast from the declared type |
| `ref` | the target id in `records.data[<name>]`, plus a `_relations` row when the schema asks for one | join/`EXISTS` on the id, or scalar access when a `<name>_id` mirror is declared |
| `many` | an id array in `records.data[<name>]` | `target.id IN (SELECT value FROM json_each(<field>))` |

`.denormalized()` on a ref adds a `<name>_id` scalar so a filter can skip the edge. The
compiler uses whichever the schema declares; it never guesses.

`many` in this engine is an id array **on the owning row** (a basket holds its item ids), not
a reverse foreign-key edge on the child. `expand` fans the owner out into its members, and
the member rows are matched by id. A reverse-FK edge is not stored, so it cannot be expanded.

## Why the engine exists

A card author writes field names. Without the engine the same report is a few hundred lines
of `json_extract`, `json_each` and relation joins that no one wants to write twice — once for
the device and once for the preview. The engine is that translation, written once per runtime.

The abstraction boundary is the collection schema:

- **scalars** hide `json_extract` and the cast to the declared type;
- **refs** hide the join/`EXISTS` decision;
- **many** hides `json_each`;
- **the document** hides CTE boundaries (`groupBy` opens a new one, `window` opens another).

## Collections are not tables, and schemas are not optional in v2

`expand`, `groupBy`, `window`, `@recursive` and `$in: {@ref}` compile correctly only when the
schema is present: a ref must be declared to become an edge, and a field's type decides the
cast. A v2 document against a collection with no schema is a compile error
(`Collection 'x' has no schema; expand needs one`) rather than a silent `data->>'…'` guess.

v1 keeps working without a schema: scalars fall back to `json_extract` with text comparison,
which is what every shipped card already does.

## Rows the engine adds

Every row carries `id`, `created` and `updated` alongside the declared fields. `id` is text,
so a caller may supply `"customer_abc"` or `"42"`; a missing id is drawn from the
`_record_id_sequence` table. A v2 `select` may read `id`, `created` and `updated` directly.
